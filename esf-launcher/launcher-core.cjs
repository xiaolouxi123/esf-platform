'use strict';

/**
 * ESF 启动器 —— 纯 Node 逻辑层
 *
 * 这里刻意不 require('electron')，所有函数都是可单测的纯逻辑，
 * main.cjs 只负责 IPC 和窗口，方便排查「连服失败」这类问题。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ================= 常量 =================
const CFG_NAME = 'launcher.cfg';
const LOG_NAME = 'esf_launcher.log';
const MAX_LOG_BYTES = 256 * 1024;

const PLATFORM_TOKEN_KEY = '_platform_token';
const PLATFORM_USER_KEY = '_platform_user';

/**
 * 匹配残留在 config.cfg / autoexec.cfg 里的平台字段。
 * 关键点：GoldSrc 退出时会把自定义 setinfo 写回 config.cfg，
 * 下次启动又会在 `exec config.cfg` 时把它们塞回 userinfo，
 * 从而把启动器刚写进去的新 Token 覆盖成上一次的旧值。
 *
 * _platform_spectator、_platform_boss、_platform_map 同理：这些字段可能来自旧的
 * 本地开房/验收配置，残留会挤占 GoldSrc 256 字节 userinfo，导致新 token 被丢弃，
 * 所以下次平台启动必须一起清掉。
 */
const STALE_PLATFORM_RE = /^[ \t]*setinfo[ \t]+"?_platform_(?:token|user|spectator|boss|map)"?(?=[ \t\r\n]|$)[^\r\n]*(?:\r\n?|\n|$)/gim;

// 会覆盖 userinfo 的配置文件的检查顺序
const STALE_SCAN_FILES = ['config.cfg', 'autoexec.cfg', 'userconfig.cfg'];

// 整合包根目录下不当作模组的特殊文件夹
const NON_MOD_DIRS = new Set([
  'valve', 'platform', 'bin', 'steamapps', 'common', 'config',
  'captionmod', 'resource', 'sound', 'media', 'maps', 'addons',
]);

// ================= Token / 字段清洗 =================

/** 生成 22 位 URL 安全的随机 Token（不含引号、反斜杠等会破坏 info 串的字符） */
function createToken() {
  return crypto.randomBytes(16).toString('base64url');
}

/**
 * 清洗要写进 userinfo 的字符串。
 *
 * GoldSrc 的 userinfo 是 "key\\value\\key\\value" 结构：
 *  - 双引号会把 setinfo 指令截断
 *  - 反斜杠本身就是分隔符，必须去掉
 *  - 分号 / 换行可以在 cfg 里注入新指令
 */
function sanitizeInfoValue(value, fallback = '') {
  const cleaned = String(value === null || value === undefined ? '' : value)
    .replace(/["\\;]/g, '')
    .replace(/\/\//g, '')
    .replace(/[\r\n\t]/g, ' ')
    .trim()
    .slice(0, 32);
  return cleaned || fallback;
}

/** 地图名只做防注入处理：地图文件名允许中文、下划线、短横线等 */
function sanitizeMapName(map) {
  const cleaned = String(map === null || map === undefined ? '' : map)
    .replace(/["\\;\r\n\t]/g, '')
    .replace(/\/\//g, '')
    .trim();
  // 带空格的名字无法作为命令行参数安全传递
  return /\s/.test(cleaned) ? '' : cleaned;
}

// ================= launcher.cfg =================

/**
 * 生成 launcher.cfg 内容：**只放 setinfo**。
 *
 * 原来的实现把 `connect` 写在 cfg 里再 `+exec`，连接指令在客户端
 * 还没初始化完时就被执行，容易被丢掉；改为命令行 `+connect` 更可靠。
 */
function buildLauncherCfg(token, username) {
  return [
    '// 本文件由 ESF 启动器自动生成，每次启动都会覆盖',
    `setinfo "${PLATFORM_TOKEN_KEY}" "${token}"`,
    `setinfo "${PLATFORM_USER_KEY}" "${username}"`,
    '',
  ].join('\r\n');
}

function writeLauncherCfg(modDir, token, username, cfgName = CFG_NAME) {
  const cfgPath = path.join(modDir, cfgName);
  fs.writeFileSync(cfgPath, buildLauncherCfg(token, username), 'utf8');
  return cfgPath;
}

/**
 * 以 latin1 逐字节处理 GBK / UTF-8 配置，只删旧平台字段所在行。
 * 原有 BOM 和各行的换行符保持不变。
 */
function stripStalePlatformInfo(modDir) {
  const cleaned = [];
  const failed = [];

  for (const name of STALE_SCAN_FILES) {
    const file = path.join(modDir, name);

    let raw;
    try {
      if (!fs.existsSync(file)) continue;
      raw = fs.readFileSync(file, 'latin1');
    } catch (err) {
      failed.push({ name, error: err.message });
      continue;
    }

    const bom = raw.startsWith('\xef\xbb\xbf') ? '\xef\xbb\xbf' : '';
    const kept = bom + raw.slice(bom.length).replace(STALE_PLATFORM_RE, '');
    if (kept === raw) continue;

    try {
      fs.writeFileSync(file, kept, 'latin1');
      cleaned.push(name);
    } catch (err) {
      failed.push({ name, error: err.message });
    }
  }

  return { cleaned, failed };
}

// ================= 启动参数 =================

/** 启动本地地图：先 exec 应用 Token，再开图；mp_gamemode 2=组队，0=混战 */
function buildLocalArgs(modName, map, mode = 'team', cfgName = CFG_NAME, token = '', username = '') {
  const gameMode = mode === 'deathmatch' ? '0' : '2';
  return [
    '-game',
    modName,
    ...platformInfoArgs(token, username),
    '+exec',
    cfgName,
    '+map',
    map,
    '+maxplayers',
    '10',
    '+sv_lan',
    '1',
    '+mp_gamemode',
    gameMode,
  ];
}

/**
 * 启动前写入 game.cfg / listenserver.cfg。
 * GoldSrc 退出时会把 mp_gamemode 写回 game.cfg，启动参数会被它覆盖；
 * 只改命令行无法稳定切换模式，必须在拉起 hl.exe 前改文件。
 */
function applyLocalGameMode(modDir, mode = 'team') {
  const value = mode === 'deathmatch' ? '0' : '2';
  const changed = [];
  const files = ['game.cfg', 'listenserver.cfg', 'server.cfg'];

  const setCvar = (text) => {
    let next = text;
    let found = false;
    next = next.replace(/^(\s*"?mp_gamemode"?\s+).*$/im, (line, prefix) => {
      found = true;
      return `${prefix}"${value}"`;
    });
    if (!found) {
      next = `${next.replace(/\s*$/, '')}\r\nmp_gamemode "${value}"\r\n`;
    }
    // AMXX 模式守卫读取这个 cvar；没有插件也不影响游戏
    next = next.replace(/^(\s*"?esf_force_gamemode"?\s+).*$/im, (line, prefix) => {
      return `${prefix}"${value}"`;
    });
    if (!/^\s*"?esf_force_gamemode"?\s+/im.test(next)) {
      next = `${next.replace(/\s*$/, '')}\r\nesf_force_gamemode "${value}"\r\n`;
    }
    return next;
  };

  for (const name of files) {
    const file = path.join(modDir, name);
    if (!fs.existsSync(file)) {
      if (name !== 'game.cfg') continue;
      try {
        fs.writeFileSync(file, `mp_gamemode "${value}"\r\nesf_force_gamemode "${value}"\r\n`, 'latin1');
        changed.push(name);
      } catch {
        /* ignore */
      }
      continue;
    }
    try {
      const text = fs.readFileSync(file, 'latin1');
      const next = setCvar(text);
      if (next !== text) {
        fs.writeFileSync(file, next, 'latin1');
        changed.push(name);
      }
    } catch {
      /* 权限/占用时仍保留命令行参数，不阻塞启动 */
    }
  }

  return { mode: Number(value), changed };
}

function assertLaunchToken(token) {
  if (typeof token !== 'string' || !/^[0-9a-f]{32}$/.test(token)) {
    throw new Error('平台启动凭证格式无效');
  }
}

/** 命令行携带本次签发的身份，旧引擎仍可从实例对应的 cfg 读取。 */
function platformInfoArgs(token, username) {
  if (token === '') return [];
  assertLaunchToken(token);
  const safeUser = sanitizeInfoValue(username, `Player_${token.slice(0, 4)}`);
  return ['+setinfo', PLATFORM_TOKEN_KEY, token, '+setinfo', PLATFORM_USER_KEY, safeUser];
}

/** 一键连服：当前 token 直接随本实例启动参数传入，cfg 仍作为旧引擎兜底。 */
function buildJoinArgs(modName, address, cfgName = CFG_NAME, token = '', username = '') {
  return [
    '-game', modName,
    ...platformInfoArgs(token, username),
    '+exec', cfgName,
    '+connect', address,
  ];
}

function formatArgs(args) {
  return args.map((a) => (/[\s"]/.test(a) ? `"${a}"` : a)).join(' ');
}

/** 拼成方便看日志的一行命令 */
function formatCommand(exePath, args) {
  return `"${exePath}" ${formatArgs(args)}`;
}

function redactLaunchArgs(args) {
  const out = [...(args || [])];
  for (let i = 0; i < out.length - 2; i += 1) {
    if (out[i] === '+setinfo' && out[i + 1] === PLATFORM_TOKEN_KEY) out[i + 2] = '<redacted>';
  }
  return out;
}

// ================= 目录识别 =================

/** 部分 FCX 引擎改过主程序名（没有 hl.exe，只有 esf.exe / fcx.exe） */
const GAME_EXE_CANDIDATES = ['hl.exe', 'esf.exe', 'fcx.exe'];

/** 在目录里找游戏主程序（Windows 不区分大小写） */
function findHlExe(root) {
  try {
    const files = fs.readdirSync(root);
    for (const name of GAME_EXE_CANDIDATES) {
      const hit = files.find((f) => f.toLowerCase() === name);
      if (hit) return path.join(root, hit);
    }
    return '';
  } catch {
    return '';
  }
}

/**
 * 找模组文件夹：优先 `esf`，否则找带 liblist.gam / maps 里含 .bsp 的目录。
 * 这样整合包把文件夹改名（fcx / esf_fcx ...）也能用，`-game` 不再写死 esf。
 */
function findModDir(root) {
  const esfDir = path.join(root, 'esf');
  if (fs.existsSync(esfDir)) return esfDir;

  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return '';
  }

  const candidates = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (NON_MOD_DIRS.has(entry.name.toLowerCase())) continue;

    const dir = path.join(root, entry.name);
    const hasLiblist = fs.existsSync(path.join(dir, 'liblist.gam'));

    let hasMaps = false;
    try {
      const mapsDir = path.join(dir, 'maps');
      hasMaps = fs.existsSync(mapsDir)
        && fs.readdirSync(mapsDir).some((f) => f.toLowerCase().endsWith('.bsp'));
    } catch {
      hasMaps = false;
    }

    if (hasLiblist || hasMaps) {
      candidates.push({ dir, score: (hasLiblist ? 2 : 0) + (hasMaps ? 1 : 0) });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates.length > 0 ? candidates[0].dir : '';
}

// ================= 新引擎（ESF Engine 1.0）=================
// 这类整合包没有 hl.exe，只有 ESF.exe + engine\engine.cfg。
// ESF.exe 是 Steam 启动壳：读 engine.cfg 的 Launcher= 行再 CreateProcess，
// 命令行参数会被它忽略——所以参数必须写进 engine.cfg。

const ENGINE_CFG_REL = path.join('engine', 'engine.cfg');
const ENGINE_CFG_BASE_SUFFIX = '.esf-base';

/** 命中新引擎布局时返回 engine.cfg 的绝对路径，否则空串 */
function detectEngineCfg(exePath) {
  if (!exePath) return '';
  const root = path.dirname(exePath);
  const cfg = path.join(root, ENGINE_CFG_REL);
  if (!fs.existsSync(cfg)) return '';
  if (!fs.existsSync(path.join(root, 'ESF_mp.exe'))) return '';
  return cfg;
}

/**
 * 把启动参数并进 engine.cfg 的 Launcher 行。
 * 首次调用先把原始配置备份成 engine.cfg.esf-base，之后每次都从备份重建，避免参数叠加。
 */
function applyEngineArgs(cfgPath, args) {
  const basePath = cfgPath + ENGINE_CFG_BASE_SUFFIX;
  if (!fs.existsSync(basePath)) {
    fs.copyFileSync(cfgPath, basePath);
  }

  const base = fs.readFileSync(basePath, 'latin1');
  const matched = base.match(/^([ \t]*Launcher[ \t]*=[ \t]*)(.*)$/im);
  if (!matched) throw new Error('engine.cfg 缺少 Launcher= 行');

  let rest = (args || []).slice();
  // Launcher 里已经带 -game <mod>，避免重复
  if (/^-game$/i.test(rest[0] || '')) rest = rest.slice(2);

  // 原文件按字节保留，新增参数与 launcher.cfg 一样用 UTF-8，避免中文名被截成低字节。
  const original = matched[2].trim();
  const extra = (original && rest.length ? ' ' : '') + formatArgs(rest);
  const bytes = original + Buffer.from(extra, 'utf8').toString('latin1');
  const next = base.replace(/^([ \t]*Launcher[ \t]*=[ \t]*)(.*)$/im, (line, prefix) => `${prefix}${bytes}`);

  fs.writeFileSync(cfgPath, next, 'latin1');
  return { cfgPath, launcher: original + extra };
}

/** 退出时把 engine.cfg 还原成备份内容（备份保留，下次启动仍从它重建） */
function restoreEngineCfg(cfgPath) {
  const basePath = cfgPath + ENGINE_CFG_BASE_SUFFIX;
  if (!cfgPath || !fs.existsSync(basePath)) return false;
  try {
    fs.copyFileSync(basePath, cfgPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * 根据用户选中的目录推断 hl.exe 与模组目录。
 * 兼容两种情况：选中整合包根目录、或直接选中了模组文件夹。
 */
function resolveGameFiles(selectedDir) {
  const root = path.resolve(selectedDir);

  const hlPath = findHlExe(root);
  if (hlPath) {
    return { hlPath, modDir: findModDir(root), root };
  }

  // 用户可能选到了 esf 模组文件夹，往上一级找 hl.exe
  const parent = path.resolve(root, '..');
  const parentHl = findHlExe(parent);
  if (parentHl) {
    return { hlPath: parentHl, modDir: root, root: parent };
  }

  return { hlPath: '', modDir: '', root };
}

// ================= 自动寻找游戏目录 =================

/**
 * 社区分发的整合包形态：启动器和游戏主程序（hl.exe / esf.exe / fcx.exe）在同一个文件夹，
 * 或者文件夹名里带 FCX。Steam 正版库在本平台没有使用场景，所以不把 Steam 当线索。
 *
 * 搜索顺序（命中即返回）：
 *   1. 启动器自己所在目录 / 上一级 / 附近的子目录 —— 整包最常见的形态
 *   2. 外部线索（注册表卸载记录里登记的安装位置）
 *   3. 各盘目录名带关键字的文件夹（FCX），深度不超过 3
 *   4. 各盘根目录下常见的整合包名字（Half-Life / 半条命 / CS1.6\Half-Life ...）
 *   5. 各盘一、二级目录兜底（只看有没有游戏主程序）
 * 全程有预算（验证目录数 / 读取目录数 / 时间），最坏几秒内返回，绝不卡住启动器。
 */
const DIR_KEYWORDS = ['fcx'];

/** 各盘根目录下常见的整合包放置位置（老玩家手动整理过的目录） */
const DRIVE_SUBDIR_HINTS = [
  'Half-Life',
  'hl',
  '半条命',
  'CS1.6',
  'cs1.6',
  'CS1.6\\Half-Life',
  'Half-Life\\Half-Life',
  'Games\\Half-Life',
  'Games\\CS1.6',
  '游戏\\Half-Life',
  '游戏\\半条命',
  'ESF\\Half-Life',
  'Program Files\\Half-Life',
  'Program Files (x86)\\Half-Life',
];

/** 扫描时永远不进入的系统目录 */
const SKIP_SCAN_DIRS = new Set([
  'windows', '$recycle.bin', 'system volume information', 'programdata', 'users',
  'perflogs', 'recovery', 'intel', 'amd', 'nvidia', 'msocache', 'node_modules',
  'appdata', 'onedrive', 'temp',
]);

/** 列出子目录名（读不到就当空目录，自动寻找不能因为权限问题炸掉） */
function subDirNames(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

function matchDirKeyword(name, keywords) {
  const low = String(name || '').toLowerCase();
  return keywords.some((keyword) => low.includes(keyword));
}

/** 启动器周围最可能的几个目录：自己、上一级、自己和上一级的直接子目录 */
function launcherNearbyDirs(launcherDir) {
  if (!launcherDir) return [];
  const self = path.resolve(launcherDir);
  const parent = path.resolve(self, '..');
  const out = [self, parent];
  for (const name of subDirNames(self)) out.push(path.join(self, name));
  for (const name of subDirNames(parent)) {
    if (SKIP_SCAN_DIRS.has(name.toLowerCase())) continue;
    out.push(path.join(parent, name));
  }
  return out;
}

/** 各盘常见整合包名字（不含 Steam） */
function commonGameDirs({ env = {}, drives = [] } = {}) {
  const out = [];
  for (const drive of drives) {
    for (const sub of DRIVE_SUBDIR_HINTS) out.push(path.join(drive + '\\', sub));
  }
  const programFiles = [env['ProgramFiles(x86)'], env.ProgramFiles, env.ProgramW6432].filter(Boolean);
  for (const base of programFiles) {
    out.push(path.join(base, 'Half-Life'));
    out.push(path.join(base, 'CS1.6', 'Half-Life'));
  }
  return out;
}

/**
 * 平铺后的候选顺序（调试与单测用）。关键字目录需要现场扫描，不在这里展开。
 */
function gameDirCandidates({ env = {}, extraDirs = [], drives = [], launcherDir = '' } = {}) {
  const list = [];
  const seen = new Set();
  const push = (dir) => {
    if (!dir || typeof dir !== 'string') return;
    const trimmed = dir.trim().replace(/^"|"$/g, '');
    if (!trimmed) return;
    const key = path.resolve(trimmed).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    list.push(path.resolve(trimmed));
  };

  launcherNearbyDirs(launcherDir).forEach(push);
  extraDirs.forEach(push);
  commonGameDirs({ env, drives }).forEach(push);
  return list;
}

function detectGameDir({
  env = {},
  extraDirs = [],
  drives = [],
  launcherDir = '',
  budgetMs = 6000,
  maxScans = 800,
  maxDirReads = 2500,
} = {}) {
  const deadline = Date.now() + budgetMs;
  let scans = 0;
  let dirReads = 0;
  let searched = 0;
  let hlOnly = null;

  const overBudget = () => scans >= maxScans || dirReads >= maxDirReads || Date.now() > deadline;

  const scan = (dir) => {
    if (dirReads >= maxDirReads || Date.now() > deadline) return [];
    dirReads += 1;
    return subDirNames(dir);
  };

  const tryDir = (dir) => {
    if (!dir || overBudget()) return null;
    scans += 1;
    searched += 1;
    const found = resolveGameFiles(dir);
    if (found.hlPath && found.modDir) return { ...found, searched, scans };
    if (found.hlPath && !hlOnly) hlOnly = { ...found, searched, scans };
    return null;
  };

  // 1. 启动器周围：整包解压后启动器就在 hl.exe 旁边，这一步通常直接命中
  const nearby = launcherNearbyDirs(launcherDir);
  for (const dir of nearby) {
    const hit = tryDir(dir);
    if (hit) return hit;
  }

  // 2. 外部线索（注册表登记的安装位置）
  for (const dir of extraDirs) {
    const hit = tryDir(dir);
    if (hit) return hit;
  }

  // 3. 目录名带 FCX 的文件夹：逐盘广度优先，深度 3
  if (drives.length > 0) {
    for (const drive of drives) {
      if (overBudget()) break;
      const root = drive.endsWith('\\') ? drive : drive + '\\';
      const queue = scan(root)
        .filter((name) => !SKIP_SCAN_DIRS.has(name.toLowerCase()))
        .filter((name) => !name.toLowerCase().startsWith('program files'))
        .map((name) => ({ dir: path.join(root, name), depth: 1 }));

      while (queue.length > 0 && !overBudget()) {
        const item = queue.shift();
        if (matchDirKeyword(path.basename(item.dir), DIR_KEYWORDS)) {
          const hit = tryDir(item.dir);
          if (hit) return hit;
        }
        if (item.depth >= 3) continue;
        for (const name of scan(item.dir)) {
          if (SKIP_SCAN_DIRS.has(name.toLowerCase())) continue;
          queue.push({ dir: path.join(item.dir, name), depth: item.depth + 1 });
        }
      }
    }
  }

  // 4. 常见整合包名字
  for (const dir of commonGameDirs({ env, drives })) {
    const hit = tryDir(dir);
    if (hit) return hit;
  }

  // 5. 各盘一、二级目录兜底
  for (const drive of drives) {
    if (overBudget()) break;
    const root = drive.endsWith('\\') ? drive : drive + '\\';
    for (const top of scan(root)) {
      if (overBudget()) break;
      const low = top.toLowerCase();
      if (SKIP_SCAN_DIRS.has(low) || low.startsWith('program files')) continue;
      const topDir = path.join(root, top);
      const topHit = tryDir(topDir);
      if (topHit) return topHit;
      for (const sub of scan(topDir)) {
        const hit = tryDir(path.join(topDir, sub));
        if (hit) return hit;
      }
    }
  }

  return hlOnly;
}

// ================= 资源落地 =================

/**
 * 把资源库里的 targetPath 解析成模组目录内的绝对路径。
 *
 * 这是防止"模型作者把文件写到 C:\ 或 ..\..\" 的最后一道闸：
 * 后端已经校验过一次，但客户端写入磁盘前必须再校验一次（纵深防御）。
 */
function resolveInstallPath(modDir, targetPath) {
  const normalized = String(targetPath || '')
    .replace(/\\/g, '/')
    .trim();

  if (!normalized) throw new Error('资源落地路径为空');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error('资源落地路径必须是相对模组目录的路径');
  }
  if (normalized.split('/').some((part) => part === '..')) {
    throw new Error('资源落地路径不能包含 ..');
  }

  const root = path.resolve(modDir);
  const absolute = path.resolve(root, normalized);
  if (absolute !== root && !absolute.startsWith(root + path.sep)) {
    throw new Error('资源落地路径越界');
  }

  return { relative: normalized, absolute };
}

// ================= 日志 =================

/** 追加一行日志到模组目录（超过 256KB 自动清空），写失败静默忽略 */
function appendLog(modDir, line) {
  if (!modDir) return;
  try {
    const logPath = path.join(modDir, LOG_NAME);
    if (fs.existsSync(logPath) && fs.statSync(logPath).size > MAX_LOG_BYTES) {
      fs.writeFileSync(logPath, '');
    }
    fs.appendFileSync(logPath, line + '\r\n', 'utf8');
  } catch {
    /* 日志失败不影响主流程 */
  }
}

// ================= 就地更新 =================

/**
 * 生成「等启动器退出 → 备份→静默覆盖安装到当前目录 → 校验版本 →（失败则还原）→ 重新打开」的 PowerShell 脚本。
 *
 * 为什么不直接用 electron-updater 的 quitAndInstall：绿色整合包没有安装记录，
 * NSIS 会装到 %LOCALAPPDATA%\Programs，启动器所在目录永远不更新。
 * 为什么不把 /D 交给 Node spawn：NSIS 规定 /D= 必须是最后一个参数且不能带引号，
 * 而 Node 会给含空格的参数自动加引号，安装器就忽略 /D 装回默认目录。脚本里改用
 * ProcessStartInfo.Arguments 原样拼命令行，路径里的空格不会被加引号。
 *
 * 安装失败（杀软拦截、包损坏、NSIS 静默失败）时 exe 可能被换掉却没更新成功，
 * 所以装前把 exe / app.asar / app-update.yml 备份出来，装后用 exe 的版本号核对，
 * 对不上就还原备份并留失败标记，下次启动弹窗告知玩家，不至于留下半坏的安装。
 */
function buildApplyUpdateScript({
  installer,
  appDir,
  exeName,
  pid,
  readyFile,
  targetVersion,
  backupDir,
  failureMarker,
} = {}) {
  const psString = (value) => `'${String(value == null ? '' : value).replace(/'/g, "''")}'`;
  const lines = [
    "$ErrorActionPreference = 'Stop'",
    `$targetPid = ${Number(pid) || 0}`,
    `$appDir = ${psString(appDir)}`,
    `$exeName = ${psString(exeName)}`,
    `$installer = ${psString(installer)}`,
    `$readyFile = ${psString(readyFile)}`,
    `$targetVersion = ${psString(targetVersion)}`,
    `$backupDir = ${psString(backupDir)}`,
    `$failureMarker = ${psString(failureMarker)}`,
    // 先落「脚本已跑起来」标记，启动器等到它才退出；否则子进程可能没起来就丢更新
    "if ($readyFile) { try { Set-Content -LiteralPath $readyFile -Value 'ready' -Encoding ASCII } catch {} }",
    "$log = Join-Path $env:TEMP 'esf-update-apply.log'",
    'function Write-EsfLog($msg) { Add-Content -LiteralPath $log -Value ("[{0}] {1}" -f (Get-Date -Format \'s\'), $msg) -Encoding UTF8 }',
    // 只取前三段数字，"0.6.62.0" 与 "0.6.62" 视为同一版本
    'function Get-EsfVersion($value) {',
    "  if (-not $value) { return '' }",
    '  $parts = @()',
    "  foreach ($piece in ($value -split '\\.')) {",
    "    if ($piece -match '^\\d+$') { $parts += [int]$piece } else { break }",
    '  }',
    '  if ($parts.Count -eq 0) { return \'\' }',
    '  while ($parts.Count -lt 3) { $parts += 0 }',
    "  return ($parts[0..2] -join '.')",
    '}',
    // 备份 exe 与两个会被覆盖的关键文件；备份失败不算致命，但回滚能力就没了
    'function Backup-EsfApp {',
    '  if (-not $backupDir) { return $false }',
    '  try {',
    '    New-Item -ItemType Directory -Force -Path $backupDir | Out-Null',
    '    Copy-Item -LiteralPath (Join-Path $appDir $exeName) -Destination (Join-Path $backupDir $exeName) -Force -ErrorAction Stop',
    '  } catch { Write-EsfLog ("backup exe failed: " + $_.Exception.Message); return $false }',
    "  foreach ($rel in @('resources\\app.asar', 'resources\\app-update.yml')) {",
    '    $src = Join-Path $appDir $rel',
    '    if (Test-Path -LiteralPath $src) {',
    '      try { Copy-Item -LiteralPath $src -Destination (Join-Path $backupDir (Split-Path $rel -Leaf)) -Force -ErrorAction Stop }',
    '      catch { Write-EsfLog ("backup " + $rel + " failed: " + $_.Exception.Message) }',
    '    }',
    '  }',
    '  Write-EsfLog "backup done -> $backupDir"',
    '  return $true',
    '}',
    'function Restore-EsfApp {',
    '  try {',
    '    Copy-Item -LiteralPath (Join-Path $backupDir $exeName) -Destination (Join-Path $appDir $exeName) -Force -ErrorAction Stop',
    '  } catch { Write-EsfLog ("restore exe failed: " + $_.Exception.Message); return $false }',
    "  foreach ($pair in @(@('app.asar', 'resources\\app.asar'), @('app-update.yml', 'resources\\app-update.yml'))) {",
    '    $src = Join-Path $backupDir $pair[0]',
    '    if (Test-Path -LiteralPath $src) {',
    '      try { Copy-Item -LiteralPath $src -Destination (Join-Path $appDir $pair[1]) -Force -ErrorAction Stop }',
    '      catch { Write-EsfLog ("restore " + $pair[0] + " failed: " + $_.Exception.Message) }',
    '    }',
    '  }',
    '  Write-EsfLog "restore done"',
    '  return $true',
    '}',
    'Write-EsfLog "wait launcher exit pid=$targetPid"',
    'while ($targetPid -gt 0 -and (Get-Process -Id $targetPid -ErrorAction SilentlyContinue)) { Start-Sleep -Milliseconds 700 }',
    '$backupOk = Backup-EsfApp',
    'Write-EsfLog "install $installer -> $appDir"',
    '$psi = New-Object System.Diagnostics.ProcessStartInfo',
    '$psi.FileName = $installer',
    '$psi.Arguments = "/S /D=" + $appDir',
    '$psi.UseShellExecute = $false',
    '$psi.WorkingDirectory = $env:TEMP',
    'try {',
    '  $proc = [System.Diagnostics.Process]::Start($psi)',
    '  $proc.WaitForExit()',
    '  Write-EsfLog "installer exit $($proc.ExitCode)"',
    '} catch { Write-EsfLog ("install failed: " + $_.Exception.Message) }',
    'Start-Sleep -Seconds 1',
    // 校验：exe 在、版本号与目标一致；没给目标版本时退化成「exe 还在」
    '$exePath = Join-Path $appDir $exeName',
    '$installedVersion = \'\'',
    'if (Test-Path -LiteralPath $exePath) {',
    '  try {',
    '    $info = (Get-Item -LiteralPath $exePath).VersionInfo',
    '    $installedVersion = $info.ProductVersion',
    '    if (-not $installedVersion) { $installedVersion = $info.FileVersion }',
    '  } catch { Write-EsfLog ("read version failed: " + $_.Exception.Message) }',
    '}',
    '$wantVersion = Get-EsfVersion $targetVersion',
    '$gotVersion = Get-EsfVersion $installedVersion',
    '$verifyOk = $true',
    'if ($wantVersion) { $verifyOk = ($gotVersion -eq $wantVersion) }',
    'elseif (-not (Test-Path -LiteralPath $exePath)) { $verifyOk = $false }',
    'Write-EsfLog ("verify ok=$verifyOk installed=" + $installedVersion + " want=" + $targetVersion)',
    'if (-not $verifyOk) {',
    '  if ($backupOk) { Restore-EsfApp | Out-Null } else { Write-EsfLog "no backup, skip rollback" }',
    '  if ($failureMarker) {',
    '    try {',
    '      $payload = @{ targetVersion = $targetVersion; installedVersion = $installedVersion; reason = \'version-mismatch\'; at = (Get-Date -Format \'s\') }',
    '      $payload | ConvertTo-Json -Compress | Set-Content -LiteralPath $failureMarker -Encoding UTF8',
    '      Write-EsfLog "failure marker -> $failureMarker"',
    '    } catch { Write-EsfLog ("write marker failed: " + $_.Exception.Message) }',
    '  }',
    '}',
    // 版本对上了也不代表能启动：asar 损坏、依赖缺失都会让新版本一开就退。
    // 所以备份先留着，启动后观察 20 秒；进程立刻退出就把备份还原、留标记、重开旧版。
    'try {',
    '  if ($verifyOk -and (Test-Path -LiteralPath $exePath)) {',
    '    $exeProcessName = [System.IO.Path]::GetFileNameWithoutExtension($exeName)',
    '    $running = Get-Process -Name $exeProcessName -ErrorAction SilentlyContinue',
    '    if (-not $running) {',
    '      Write-EsfLog "relaunch $exePath"',
    '      $newProc = Start-Process -FilePath $exePath -PassThru',
    '      Start-Sleep -Seconds 20',
    '      $alive = $false',
    '      try { $alive = -not $newProc.HasExited } catch { $alive = $false }',
    '      Write-EsfLog ("watchdog alive=" + $alive)',
    '      if (-not $alive) {',
    '        if ($backupOk) { Restore-EsfApp | Out-Null } else { Write-EsfLog "no backup, skip rollback" }',
    '        if ($failureMarker) {',
    '          try {',
    "            $payload = @{ targetVersion = $targetVersion; installedVersion = ''; reason = 'start-crash'; at = (Get-Date -Format 's') }",
    '            $payload | ConvertTo-Json -Compress | Set-Content -LiteralPath $failureMarker -Encoding UTF8',
    '            Write-EsfLog "failure marker -> $failureMarker"',
    '          } catch { Write-EsfLog ("write marker failed: " + $_.Exception.Message) }',
    '        }',
    '        Write-EsfLog "new version crashed on start, relaunch old"',
    '        if (Test-Path -LiteralPath $exePath) { Start-Process -FilePath $exePath }',
    '      } elseif ($backupDir) {',
    '        Remove-Item -LiteralPath $backupDir -Recurse -Force -ErrorAction SilentlyContinue',
    '      }',
    '    } else { Write-EsfLog "process already running, skip relaunch" }',
    '  }',
    '} catch { Write-EsfLog ("relaunch failed: " + $_.Exception.Message) }',
    'Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue',
  ];
  return lines.join('\r\n') + '\r\n';
}

// ================= 启动计划（LaunchPlan）=================
//
// 2026-12-30（P0）：把「本次启动要达成什么」显式化。
// 过去 5 个 handle 各自拼各自的参数，出问题只能靠猜；现在每种启动都产出一份
// plan：参数（args）+ 必须到达真进程的关键参数（mustHave）。
//
// mustHave 只写「键名」和「+connect 的目标地址」，**不写 token 值**：
// 参数校验失败时只报「少了哪个参数」，凭证绝不进日志。

const LAUNCH_KINDS = ['join', 'spectate', 'custom', 'local', 'guest'];

/** 值里含 IP 或 host:port 时不进日志/上报（目标地址由 server_key 反查） */
function isAddressLike(value) {
  const text = String(value || '');
  if (/^\d{1,3}(\.\d{1,3}){3}(:\d+)?$/.test(text)) return true;
  if (/^[^:\s]+:\d+$/.test(text)) return true;
  return false;
}

/** mustHave 条目转成可读标签：地址只留键名，其余带值 */
function mustHaveLabel(seq) {
  const key = String((seq && seq[0]) || '');
  const value = seq && seq.length > 1 ? String(seq[1]) : '';
  if (!value) return key;
  if (isAddressLike(value)) return key;
  return key + ' ' + value;
}

/**
 * 生成一次启动的计划。
 *
 * @param {string} input.kind          join | spectate | custom | local | guest
 * @param {string} input.modName       模组目录名（-game 的值）
 * @param {string} [input.address]     目标地址 ip:port
 * @param {string} [input.map]         本地开图的地图名
 * @param {string} [input.mode]        本地开图模式 team | deathmatch
 * @param {string} [input.cfgName]     cfg 文件名（三开时每个实例一份）
 * @param {string} [input.token]       本次签发的平台凭证
 * @param {string} [input.username]    平台昵称（写进 userinfo）
 * @param {string} [input.serverKey]   票绑定的服务器
 * @returns {{kind:string, args:string[], mustHave:string[][], token:string, serverKey:string, address:string}}
 */
function buildLaunchPlan(input = {}) {
  const kind = String(input.kind || '').trim().toLowerCase();
  if (!LAUNCH_KINDS.includes(kind)) throw new Error('未知的启动类型：' + kind);
  const modName = String(input.modName || '').trim();
  if (!modName) throw new Error('缺少模组名');
  const address = String(input.address || '').trim();
  const cfgName = String(input.cfgName || CFG_NAME);
  const token = String(input.token || '');
  const username = String(input.username || '');

  let args;
  if (kind === 'join' || kind === 'spectate') {
    if (!address) throw new Error('连服必须带目标地址');
    args = buildJoinArgs(modName, address, cfgName, token, username);
  } else if (kind === 'custom') {
    if (!address) throw new Error('直连必须带目标地址');
    args = ['-game', modName, '+connect', address];
  } else if (kind === 'local') {
    const map = sanitizeMapName(input.map);
    if (!map) throw new Error('地图名不合法');
    args = buildLocalArgs(modName, map, input.mode || 'team', cfgName, token, username);
  } else {
    args = ['-game', modName];
  }

  // 必须出现在**真进程**命令行里的关键参数。
  // '+setinfo _platform_token' 只比键名：凭证值永远不参与比较，也不落日志。
  const mustHave = [['-game', modName]];
  if (kind === 'join' || kind === 'spectate' || kind === 'custom') mustHave.push(['+connect', address]);
  if (kind === 'join' || kind === 'spectate') mustHave.push(['+setinfo', PLATFORM_TOKEN_KEY]);

  return {
    kind,
    args,
    mustHave,
    token,
    serverKey: String(input.serverKey || ''),
    address,
  };
}

/** 把 Windows 命令行拆成参数数组（处理双引号与 \" 转义） */
function splitCommandLine(cmdline) {
  const text = String(cmdline || '');
  const out = [];
  let cur = '';
  let quoted = false;
  let has = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '\\' && i + 1 < text.length && text[i + 1] === '"') { cur += '"'; has = true; i += 1; continue; }
      if (ch === '"') { quoted = false; continue; }
      cur += ch;
      has = true;
      continue;
    }
    if (ch === '"') { quoted = true; has = true; continue; }
    if (/\s/.test(ch)) {
      if (has) { out.push(cur); cur = ''; has = false; }
      continue;
    }
    cur += ch;
    has = true;
  }
  if (has) out.push(cur);
  return out;
}

/**
 * 判断关键参数是否真的送到了真进程。
 *
 * @param {string} cmdline  真进程命令行原文
 * @param {string[][]} mustHave  buildLaunchPlan 产出的关键参数
 * @returns {{ok:boolean, missing:string[]}}
 */
function argsDelivered(cmdline, mustHave) {
  const tokens = splitCommandLine(cmdline).map((item) => item.toLowerCase());
  const missing = [];
  for (const seq of Array.isArray(mustHave) ? mustHave : []) {
    const want = (Array.isArray(seq) ? seq : []).map((item) => String(item).toLowerCase());
    if (!want.length) continue;
    let hit = false;
    for (let i = 0; i + want.length <= tokens.length; i += 1) {
      let ok = true;
      for (let j = 0; j < want.length; j += 1) {
        if (tokens[i + j] !== want[j]) { ok = false; break; }
      }
      if (ok) { hit = true; break; }
    }
    if (!hit) missing.push(mustHaveLabel(seq));
  }
  return { ok: missing.length === 0, missing };
}

/**
 * 从进程列表里挑出「真正的游戏进程」。
 *
 * 挑法（按优先级）：
 *  1. exe 必须位于游戏根目录内（游戏根之外的进程不算）
 *  2. 优先挑看起来像游戏主程序的进程（hl / no_hl / esf / fcx / game …）
 *  3. 同类里挑**最深**的（壳在浅层，真进程在壳下面）
 *  4. 再同深时挑命令行里带 -game 的
 *
 * 为什么不能只看「命令行含 -game」：壳丢参时（ARGV_DROPPED），壳自己带着
 * 完整参数、真进程反而一个参数都没有——按「含 -game」挑会挑中壳，
 * 于是永远判定「参数已送达」，这正是要消灭的盲区。
 */
function pickRealGameProcess(procs, options = {}) {
  const list = Array.isArray(procs) ? procs : [];
  const gameRoot = String(options.gameRoot || '').trim();
  const modName = String(options.modName || '').trim().toLowerCase();
  const root = gameRoot ? path.resolve(gameRoot).toLowerCase() : '';
  const byPid = new Map();
  for (const proc of list) byPid.set(Number(proc.pid), proc);

  const depthOf = (proc) => {
    let depth = 0;
    let cur = proc;
    const seen = new Set();
    while (cur && cur.ppid && !seen.has(Number(cur.ppid))) {
      seen.add(Number(cur.ppid));
      const parent = byPid.get(Number(cur.ppid));
      if (!parent) break;
      depth += 1;
      cur = parent;
    }
    return depth;
  };

  const looksLikeGame = (exePath) => {
    const base = path.basename(String(exePath || '')).toLowerCase().replace(/\.exe$/, '');
    if (!base) return false;
    if (/(^|[_-])(hl|game|esf|fcx|halflife|counter)([_-]|$)/.test(base)) return true;
    return false;
  };

  let best = null;
  for (const proc of list) {
    const exePath = String(proc.exePath || '');
    if (root) {
      if (!exePath) continue;
      const resolved = path.resolve(exePath).toLowerCase();
      if (resolved !== root && !resolved.startsWith(root + path.sep)) continue;
    }
    const cmdline = String(proc.cmdline || '');
    const hasGame = /(^|\s)-game(\s|$)/i.test(cmdline);
    const gameish = looksLikeGame(exePath);
    const depth = depthOf(proc);
    const better = !best
      || (gameish && !best.gameish)
      || (gameish === best.gameish && depth > best.depth)
      || (gameish === best.gameish && depth === best.depth && hasGame && !best.hasGame);
    if (better) best = { proc, gameish, depth, hasGame };
  }

  if (!best) return null;
  return {
    pid: Number(best.proc.pid),
    exePath: String(best.proc.exePath || ''),
    cmdline: String(best.proc.cmdline || ''),
    name: String(best.proc.name || ''),
    depth: best.depth,
  };
}

/**
 * 生成进程命令行探针脚本（PowerShell + Get-CimInstance Win32_Process）。
 *
 * 只取给定 pid 及其后代；每个进程输出一行紧凑 JSON，解析端逐行 JSON.parse。
 */
function buildProcessProbeScript(pids = []) {
  const list = (Array.isArray(pids) ? pids : [])
    .map((item) => Number(item))
    .filter((item) => Number.isInteger(item) && item > 0);
  const lines = [
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "$ErrorActionPreference = 'SilentlyContinue'",
    '$roots = @(' + list.join(', ') + ')',
    '$all = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)',
    '$keep = @{}',
    'foreach ($r in $roots) { $keep[[int]$r] = $true }',
    '$changed = $true',
    'while ($changed) {',
    '  $changed = $false',
    '  foreach ($p in $all) {',
    '    $pidValue = [int]$p.ProcessId',
    '    if ($keep.ContainsKey($pidValue)) { continue }',
    '    if ($keep.ContainsKey([int]$p.ParentProcessId)) { $keep[$pidValue] = $true; $changed = $true }',
    '  }',
    '}',
    'foreach ($p in $all) {',
    '  if (-not $keep.ContainsKey([int]$p.ProcessId)) { continue }',
    '  $cmd = [string]$p.CommandLine',
    '  if ($cmd -eq "") { continue }',
    '  $obj = [pscustomobject]@{ pid = [int]$p.ProcessId; ppid = [int]$p.ParentProcessId; name = [string]$p.Name; exePath = [string]$p.ExecutablePath; cmdline = $cmd }',
    '  Write-Output ($obj | ConvertTo-Json -Compress -Depth 2)',
    '}',
    'exit 0',
  ];
  return lines.join('\r\n');
}

/**
 * 解析进程探针输出。
 *
 * @returns {{procs:Array, error:string}} 解析失败返回空数组 + error（调用方记 PROBE_FAILED）
 */
function parseProcessProbe(stdout) {
  const text = String(stdout || '').trim();
  if (!text) return { procs: [], error: '探针无输出' };
  const procs = [];
  for (const line of text.split(/\r?\n/)) {
    const item = line.trim();
    if (!item.startsWith('{')) continue;
    let parsed = null;
    try {
      parsed = JSON.parse(item);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== 'object') continue;
    const pid = Number(parsed.pid) || 0;
    if (!pid) continue;
    procs.push({
      pid,
      ppid: Number(parsed.ppid) || 0,
      name: String(parsed.name || ''),
      exePath: String(parsed.exePath || ''),
      cmdline: String(parsed.cmdline || ''),
    });
  }
  if (!procs.length) return { procs: [], error: '探针输出无法解析' };
  return { procs, error: '' };
}

/**
 * 命令行脱敏：凭证值一律换成 <redacted>。
 *
 * 覆盖三种写法（客户端、cfg、引擎控制台都可能出现）：
 *   +setinfo _platform_token <值>
 *   +setinfo "_platform_token" "<值>"
 *   setinfo _platform_token <值>
 */
function redactCommandLine(cmdline) {
  const text = String(cmdline || '');
  let out = text.replace(
    /(_platform_token)(["']?\s+)("[^"]*"|'[^']*'|[^\s"']+)/gi,
    (match, key, gap) => key + gap + '<redacted>',
  );
  // 兜底：任何孤立的 32 位 hex（平台凭证与 AMXX 凭证的形态）都抹掉
  out = out.replace(/\b[0-9a-f]{32}\b/gi, '<redacted>');
  return out;
}

/** 引擎控制台日志里的失败行（GoldSrc 原生措辞） */
const ENGINE_FAILURE_PATTERNS = [
  /couldn'?t connect/i,
  /server is full/i,
  /bad challenge/i,
  /you have been kicked/i,
  /connection rejected/i,
  /timed out/i,
  /no response from server/i,
];

/**
 * 读取引擎控制台日志，判定「到底连上没有、连到哪」。
 *
 * @param {string} text       引擎日志增量（latin1 读出来的原文）
 * @param {object} [options]  { address } 票指定的地址
 * @returns {{attempted:boolean, accepted:boolean, target:string, failureLine:string}}
 */
function classifyEngineLog(text, options = {}) {
  const content = String(text || '');
  const expected = String(options.address || '').trim().toLowerCase();
  const attempted = /connecting to\s+([0-9a-z.:_-]+)/i.exec(content);
  const accepted = /connection accepted by\s+([0-9a-z.:_-]+)/i.exec(content);
  let failureLine = '';
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (ENGINE_FAILURE_PATTERNS.some((pattern) => pattern.test(line))) {
      failureLine = line.slice(0, 200);
      break;
    }
  }
  return {
    attempted: Boolean(attempted),
    accepted: Boolean(accepted),
    target: accepted ? accepted[1] : (attempted ? attempted[1] : ''),
    failureLine,
  };
}

/**
 * presence 状态按服务端能力降级。
 *
 * apiVersion < 2 的旧服务端只认 lobby / ingame：
 *   starting → lobby（没进房别说在启动）
 *   connected → ingame（旧服务端存不下 connected，宁可少报也不谎报「已进服」）
 */
function mapPresenceState(state, apiVersion) {
  const value = String(state || 'lobby');
  const version = Number(apiVersion) || 1;
  if (version >= 2) return value;
  if (value === 'starting') return 'lobby';
  if (value === 'connected') return 'ingame';
  return value;
}



module.exports = {
  CFG_NAME,
  LOG_NAME,
  createToken,
  sanitizeInfoValue,
  sanitizeMapName,
  buildLauncherCfg,
  writeLauncherCfg,
  stripStalePlatformInfo,
  assertLaunchToken,
  redactLaunchArgs,
  buildLocalArgs,
  applyLocalGameMode,
  buildJoinArgs,
  formatCommand,
  resolveInstallPath,
  findHlExe,
  findModDir,
  resolveGameFiles,
  gameDirCandidates,
  detectGameDir,
  detectEngineCfg,
  applyEngineArgs,
  restoreEngineCfg,
  appendLog,
  buildApplyUpdateScript,
  // ---- 2026-12-30（P0）：启动计划 / 参数投递 / 连接判定 ----
  LAUNCH_KINDS,
  isAddressLike,
  mustHaveLabel,
  buildLaunchPlan,
  splitCommandLine,
  argsDelivered,
  pickRealGameProcess,
  buildProcessProbeScript,
  parseProcessProbe,
  redactCommandLine,
  classifyEngineLog,
  mapPresenceState,
};
