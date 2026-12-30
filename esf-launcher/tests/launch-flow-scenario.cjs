'use strict';

/**
 * V2 桩进程端到端的**单个场景执行器**（由 launch-flow.test.cjs 以子进程方式调用）。
 *
 * 每个场景一个独立进程，保证启动器的模块级状态（activeLaunch 等）互不污染。
 * 跑完在 stdout 打一行 `##RESULT##{json}`，由测试文件断言。
 *
 * 这里**不桩 child_process**：游戏是真 exe、真 spawn、真进程探针，
 * 只有 electron 与 fetch 是桩。绝不碰用户的真实游戏目录。
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { spawnSync } = require('child_process');

const scenario = String(process.argv[2] || 'A');
const stubDir = path.resolve(String(process.argv[3] || ''));

// 观察窗口整体缩时：90 秒连接观察 → 4.5 秒，8 秒直连窗口 → 0.4 秒
process.env.ESF_LAUNCH_SCALE = process.env.ESF_LAUNCH_SCALE || '0.05';

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esf-v2-' + scenario + '-'));
const gameRoot = path.join(workDir, 'game');
const modDir = path.join(gameRoot, 'esf');
const userData = path.join(workDir, 'userdata');

fs.mkdirSync(path.join(modDir, 'maps'), { recursive: true });
fs.mkdirSync(userData, { recursive: true });
fs.writeFileSync(path.join(modDir, 'maps', 'esf_cell.bsp'), '');
fs.writeFileSync(path.join(modDir, 'liblist.gam'), '');
for (const name of ['hl.exe', 'no_hl.exe']) {
  fs.copyFileSync(path.join(stubDir, name), path.join(gameRoot, name));
}

const cmdlineFile = path.join(workDir, 'cmdlines.txt');
const engineLog = path.join(gameRoot, 'qconsole.log');

process.env.STUB_CMDLINE_FILE = cmdlineFile;
process.env.STUB_ENGINE_LOG = engineLog;
// 默认：壳丢参 + 不写连接 + 没有窗口（B/C/D 用）
process.env.STUB_SHELL = 'drop';
process.env.STUB_CONNECT = '0';
process.env.STUB_WINDOW = '0';
if (scenario === 'B' || scenario === 'C') process.env.STUB_SHELL = 'pass';
if (scenario === 'B') process.env.STUB_CONNECT = '1';
if (scenario === 'A') {
  // A：壳丢参，但直连真进程能出窗口 → 只自愈、不回退
  process.env.STUB_WINDOW = '1';
}

fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({
  hlPath: path.join(gameRoot, 'hl.exe'),
  esfModDir: modDir,
  apiBaseUrl: 'http://127.0.0.1:3000',
  localServerKey: 'fcx-1v1-1',
  launchStrategy: 'auto',
  launchDebugLog: true,
}, null, 2), 'utf8');
fs.writeFileSync(path.join(userData, 'session.bin'), JSON.stringify({
  token: 'test-jwt',
  user: { id: 2, username: 'demo', gameName: '测试玩家', role: 'owner' },
}, null, 2), 'utf8');

const handlers = new Map();
const electronStub = {
  app: {
    isPackaged: false,
    getVersion: () => '0.1.0',
    getPath: () => userData,
    requestSingleInstanceLock: () => true,
    on: () => {},
    whenReady: () => new Promise(() => {}),
    quit: () => {},
  },
  BrowserWindow: class {},
  dialog: {
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showMessageBox: async () => ({ response: 2 }),
    showErrorBox: () => {},
  },
  ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
  Menu: { setApplicationMenu: () => {} },
  shell: { openPath: async () => '' },
  Tray: class {},
  nativeImage: { createFromPath: () => ({}) },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value) => Buffer.from(value, 'utf8'),
    decryptString: (buffer) => buffer.toString('utf8'),
  },
};

const originalLoad = Module._load;
Module._load = function patched(request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};

const TOKEN_FIRST = 'aaaa1111aaaa1111aaaa1111aaaa1111';
const TOKEN_SECOND = 'bbbb2222bbbb2222bbbb2222bbbb2222';
let tokenSeq = 0;
const reports = [];
const presencePosts = [];

global.fetch = async (url, options = {}) => {
  const { pathname } = new URL(url);
  const method = (options.method || 'GET').toUpperCase();
  const body = options.body ? JSON.parse(options.body) : null;
  const ok = (data) => ({ ok: true, status: 200, json: async () => ({ ok: true, data }) });
  if (pathname === '/api/launch-token') {
    tokenSeq += 1;
    return ok({
      token: tokenSeq === 1 ? TOKEN_FIRST : TOKEN_SECOND,
      serverKey: body.serverKey,
      expiresAt: '2026-01-01T00:00:00.000Z',
      reused: false,
      // 权威地址：故意和前端传来的 ip/port 不一样，用来验证「连的是票绑定的房间」
      address: '114.132.84.150:27016',
    });
  }
  if (pathname === '/api/config') return ok({ version: '0.1.0', apiVersion: 2 });
  if (pathname === '/api/launch-report' && method === 'POST') {
    reports.push(body);
    return ok({ id: reports.length });
  }
  if (pathname === '/api/presence' && method === 'POST') {
    presencePosts.push(body);
    return ok({ state: body.state });
  }
  return { ok: false, status: 404, json: async () => ({ ok: false, code: 'NOT_FOUND', message: '没有桩: ' + pathname }) };
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const readLines = (file) => readText(file).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

async function ipc(channel, payload) {
  const handler = handlers.get(channel);
  if (!handler) throw new Error('IPC 未注册: ' + channel);
  return handler({}, payload || {});
}

/**
 * 收集本次拉起的桩进程 pid。
 *
 * 只按 pid 杀，**绝不按进程名杀**（用户本机可能有真的 hl.exe / no_hl.exe 在跑）。
 * 壳拉起来的真进程（no_hl.exe）pid 不在 launcher.log 里，按父进程查出来。
 */
function collectStubPids() {
  const text = readText(path.join(userData, 'launcher.log'));
  const roots = new Set();
  for (const matched of text.matchAll(/(?:spawned|direct spawned) pid=(\d+)/g)) roots.add(Number(matched[1]));
  const all = new Set(roots);
  for (const pid of roots) {
    const script = `Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid}" | ForEach-Object { $_.ProcessId }`;
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8', windowsHide: true, timeout: 8000,
    });
    for (const line of String(result.stdout || '').split(/\r?\n/)) {
      const child = Number(line.trim());
      if (Number.isInteger(child) && child > 0) all.add(child);
    }
  }
  return [...all];
}

/** 还在跑的 pid（按 pid 查，不会误伤同名进程） */
function alivePids(pids) {
  if (!pids.length) return [];
  const script = `$ids = @(${pids.join(', ')}); Get-Process -Id $ids -ErrorAction SilentlyContinue | ForEach-Object { $_.Id }`;
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', windowsHide: true, timeout: 8000,
  });
  return String(result.stdout || '')
    .split(/\r?\n/)
    .map((line) => Number(line.trim()))
    .filter((pid) => Number.isInteger(pid) && pid > 0);
}

/**
 * 结束桩进程并**等它们真的退出**。
 *
 * 不等就会踩坑：taskkill 返回后进程还在收尾，no_hl.exe 仍占着 exe 文件，
 * 紧接着删目录会因为文件被占用而失败（rmSync 只删掉一半，hl.exe 没了、no_hl.exe 还在）。
 */
async function stopStubs() {
  const pids = collectStubPids();
  for (const pid of pids) {
    try {
      spawnSync('taskkill', ['/PID', String(pid), '/F', '/T'], { windowsHide: true, timeout: 5000 });
    } catch {
      /* 进程可能已经没了 */
    }
  }
  for (let i = 0; i < 40; i += 1) {
    if (alivePids(pids).length === 0) break;
    await sleep(250);
  }
  return { pids, alive: alivePids(pids) };
}

/**
 * 删掉本次的工作目录：重试若干次。
 *
 * 删不掉就**如实报出来**（不静默吞掉）：由测试断言失败并指出残留路径，
 * 否则临时目录会一轮轮地堆在 %TEMP% 里。
 */
function removeWorkDir() {
  let lastError = '';
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      fs.rmSync(workDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
      if (!fs.existsSync(workDir)) return { ok: true, attempts: attempt, path: workDir, error: '' };
      lastError = '目录仍然存在';
    } catch (err) {
      lastError = err.message;
    }
  }
  return { ok: false, attempts: 5, path: workDir, error: lastError };
}

(async () => {
  require(path.join(__dirname, '..', 'main.cjs'));

  // 前端故意传一个假的 ip/port：平台必须连服务端签票返回的权威地址
  const join = await ipc('launch:join', { serverKey: 'fcx-1v1-1', ip: '1.2.3.4', port: 27015 });

  if (scenario === 'B') {
    await sleep(6000);
    await ipc('presence:ping', {});
  } else if (scenario === 'C') {
    await sleep(14000);
  } else {
    await sleep(20000);
  }

  // 先把桩进程彻底停掉（并等它们退出、释放文件句柄），再读现场、再清目录
  const stopped = await stopStubs();
  const result = {
    scenario,
    join: join && join.ok ? join.data : { error: join && join.message },
    cmdlines: readLines(cmdlineFile),
    reports,
    presencePosts,
    engineLog: readText(engineLog),
    launcherLog: readText(path.join(userData, 'launcher.log')),
    launcherCfg: readText(path.join(modDir, 'launcher.cfg')),
    tokens: { first: TOKEN_FIRST, second: TOKEN_SECOND },
    killed: stopped.pids,
    stillAlive: stopped.alive,
    workDir,
    cleanup: null,
  };
  // 现场已读完（结果都在内存里），现在清工作目录
  result.cleanup = removeWorkDir();
  console.log('##RESULT##' + JSON.stringify(result));
  // 目录没清掉就以非 0 退出，让测试失败并报出残留路径
  process.exit(result.cleanup.ok ? 0 : 3);
})().catch((err) => {
  console.log('##RESULT##' + JSON.stringify({ scenario, error: err.message, stack: err.stack }));
  process.exit(1);
});
