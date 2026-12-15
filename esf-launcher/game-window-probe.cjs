'use strict';

/**
 * 游戏窗口可见性探针（Windows 原生，不依赖第三方模块）。
 *
 * Get-Process 的 MainWindowHandle 对隐藏窗口返回 0；SDL2 游戏被 STARTUPINFO 的
 * SW_HIDE 隐藏后仍活着，只看 MainWindowHandle 会把它误判成‘没有窗口’。
 * 这里用 EnumWindows + GetWindowThreadProcessId + IsWindowVisible 分清两者。
 */

function normalizeNames(names) {
  const out = [];
  for (const raw of Array.isArray(names) ? names : []) {
    const name = String(raw || '').trim().replace(/\.exe$/i, '');
    if (!name || !/^[\w .-]+$/i.test(name)) continue;
    if (!out.some((item) => item.toLowerCase() === name.toLowerCase())) out.push(name);
  }
  return out;
}

function normalizePids(pids) {
  return (Array.isArray(pids) ? pids : [])
    .map((n) => Number(n))
    .filter((n) => Number.isInteger(n) && n > 0);
}

function psStringArray(list) { return '@(' + list.join(', ') + ')'; }
function psQuotedNames(names) { return psStringArray(normalizeNames(names).map((name) => "'" + name.replace(/'/g, "''") + "'")); }

function buildGameWindowProbeScript(processNames = [], candidatePids = []) {
  const names = normalizeNames(processNames);
  const pids = normalizePids(candidatePids);
  const lines = [
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "$ErrorActionPreference = 'SilentlyContinue'",
    "Add-Type @'",
    'using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;',
    'public static class EsfWindowProbe {',
    '  public delegate bool EnumProc(IntPtr h, IntPtr l);',
    '  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);',
    '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);',
    '  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);',
    '  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);',
    '  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);',
    '  public static List<string> Get(uint[] pids) {',
    '    var list = new List<string>();',
    '    EnumWindows((h, l) => {',
    '      uint p; GetWindowThreadProcessId(h, out p);',
    '      if (Array.IndexOf(pids, p) >= 0) {',
    '        var title = new StringBuilder(512); var cls = new StringBuilder(128);',
    '        GetWindowText(h, title, title.Capacity); GetClassName(h, cls, cls.Capacity);',
    '        list.Add(p + "|" + h.ToInt64() + "|" + (IsWindowVisible(h) ? "1" : "0") + "|" + cls.ToString() + "|" + title.ToString());',
    '      }',
    '      return true;',
    '    }, IntPtr.Zero);',
    '    return list;',
    '  }',
    '}',
    "'@",
    `$names = ${psQuotedNames(names)}`,
    `$candidates = ${psStringArray(pids)}`,
    "$procs = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { ($names -contains $_.ProcessName) -or ($candidates -contains $_.Id) })",
    "foreach ($p in $procs) { Write-Output ('PROC|' + $p.Id + '|' + $p.ProcessName + '|' + $p.Responding) }",
    "$ids = [uint32[]]@($procs | ForEach-Object { $_.Id })",
    "if ($ids.Length -gt 0) { foreach ($w in [EsfWindowProbe]::Get($ids)) { Write-Output ('WIN|' + $w) } }",
    'exit 0',
  ];
  return lines.join('\r\n');
}

function parseGameWindowProbe(stdout) {
  const result = { processes: [], windows: [] };
  for (const raw of String(stdout || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('PROC|')) {
      const p = line.split('|');
      result.processes.push({ pid: Number(p[1]) || 0, name: p[2] || '', responding: p[3] !== 'False' });
    } else if (line.startsWith('WIN|')) {
      const p = line.split('|');
      result.windows.push({
        pid: Number(p[1]) || 0,
        hwnd: Number(p[2]) || 0,
        visible: p[3] === '1',
        className: p[4] || '',
        title: p.slice(5).join('|'),
      });
    }
  }
  return result;
}

/** 不把输入法（IME）等辅助窗口当成游戏主窗口。 */
function isGameWindow(win) {
  if (!win) return false;
  const title = String(win.title || '').trim();
  const cls = String(win.className || '').trim();
  if (!title) return false;
  if (cls === 'IME' || cls === 'MSCTFIME UI') return false;
  if (title === 'Default IME' || title === 'MSCTFIME UI') return false;
  return true;
}

function summarizeGameWindowProbe(parsed) {
  const windows = (parsed && parsed.windows ? parsed.windows : []).filter(isGameWindow);
  return {
    processes: parsed && parsed.processes ? parsed.processes : [],
    windows,
    visible: windows.filter((w) => w.visible),
    hidden: windows.filter((w) => !w.visible),
  };
}

function buildGameWindowRevealScript(handles = []) {
  const hs = normalizePids(handles);
  const lines = [
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "$ErrorActionPreference = 'SilentlyContinue'",
    "Add-Type @'",
    'using System; using System.Runtime.InteropServices;',
    'public static class EsfWindowReveal {',
    '  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);',
    '  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);',
    '  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);',
    '  public static bool Show(IntPtr h) { ShowWindow(h, 5); SetForegroundWindow(h); return IsWindowVisible(h); }',
    '}',
    "'@",
    `foreach ($h in ${psStringArray(hs)}) { $ok = [EsfWindowReveal]::Show([IntPtr]$h); Write-Output ('REVEAL|' + $h + '|' + $ok) }`,
    'exit 0',
  ];
  return lines.join('\r\n');
}

module.exports = {
  normalizeNames, normalizePids, buildGameWindowProbeScript, parseGameWindowProbe, isGameWindow,
  summarizeGameWindowProbe, buildGameWindowRevealScript,
};
