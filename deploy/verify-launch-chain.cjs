#!/usr/bin/env node
'use strict';

/**
 * 进服链路验收（V3 真机）的执行体。
 *
 * 跑的是**真游戏**：本机先起一个 listen server（由 .ps1 负责），
 * 这里用**启动器同一套 plan** 拉起客户端连过去，然后核对四件事：
 *
 *   ① 真进程命令行里有没有 +connect（参数有没有真的送到真正的游戏进程）
 *   ② 引擎控制台日志里有没有出现 Connection accepted（到底连上没有）
 *   ③ 本地库里这张票有没有被消费（服务端认不认这个凭证）
 *   ④ presence 上报的状态（平台侧看到的玩家状态对不对）
 *
 * 结果以 JSON 打到 stdout（最后一行 ##RESULT##{...}），由 验收-进服链路.ps1 排版显示。
 *
 * 用法：
 *   node verify-launch-chain.cjs --hl <hl.exe> --mod <模组目录> --address 127.0.0.1:27016 \
 *        --server-key fcx-1v1-1 --user demo --pass demo12345 [--map esf_cell] [--timeout 90]
 *
 * 注意：这里刻意**不接管**启动器的 Electron 主进程，只复用 launcher-core.cjs 的纯逻辑
 * （buildLaunchPlan / pickRealGameProcess / argsDelivered / classifyEngineLog），
 * 保证验收的就是线上要跑的那套判定。
 */

const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

function arg(name, fallback) {
  const index = process.argv.indexOf('--' + name);
  if (index < 0) return fallback;
  const value = process.argv[index + 1];
  return value && !value.startsWith('--') ? value : fallback;
}

const ROOT = path.resolve(arg('root', path.join(__dirname, '..')));
const core = require(path.join(ROOT, 'esf-launcher', 'launcher-core.cjs'));

const options = {
  hlPath: arg('hl', ''),
  modDir: arg('mod', ''),
  address: arg('address', '127.0.0.1:27016'),
  serverKey: arg('server-key', 'fcx-1v1-1'),
  username: arg('user', 'demo'),
  password: arg('pass', 'demo12345'),
  map: arg('map', ''),
  timeout: Number(arg('timeout', '90')) * 1000,
  apiBase: arg('api', process.env.API_BASE || 'http://127.0.0.1:3000'),
};

function fail(message) {
  console.error('[验收] ' + message);
  process.exit(2);
}

if (!options.hlPath || !fs.existsSync(options.hlPath)) fail('找不到游戏主程序：' + options.hlPath);
if (!options.modDir || !fs.existsSync(options.modDir)) fail('找不到模组目录：' + options.modDir);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function api(pathname, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = 'Bearer ' + token;
  const res = await fetch(options.apiBase + pathname, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await res.json().catch(() => null);
  if (!res.ok || !payload || payload.ok !== true) {
    throw new Error((payload && payload.message) || ('HTTP ' + res.status));
  }
  return payload.data;
}

/** 引擎日志可能落在游戏根目录或模组目录，两个文件名都覆盖 */
function engineLogPaths() {
  const root = path.dirname(options.hlPath);
  const out = [];
  for (const dir of [root, options.modDir]) {
    for (const name of ['qconsole.log', 'console.log']) {
      const file = path.join(dir, name);
      if (!out.includes(file)) out.push(file);
    }
  }
  return out;
}

function engineLogOffsets() {
  const offsets = {};
  for (const file of engineLogPaths()) {
    try { offsets[file] = fs.statSync(file).size; } catch { offsets[file] = 0; }
  }
  return offsets;
}

function readEngineLogDelta(offsets) {
  const chunks = [];
  for (const file of engineLogPaths()) {
    try {
      const stat = fs.statSync(file);
      const start = Number(offsets[file] || 0);
      if (stat.size <= start) continue;
      const length = Math.min(stat.size - start, 256 * 1024);
      const buffer = Buffer.alloc(length);
      const fd = fs.openSync(file, 'r');
      try { fs.readSync(fd, buffer, 0, length, start); } finally { fs.closeSync(fd); }
      chunks.push(buffer.toString('latin1'));
    } catch { /* ignore */ }
  }
  return chunks.join('\n');
}

/** 读进程命令行（与启动器同一套探针脚本） */
function probeProcesses(pids) {
  const list = (pids || []).filter((pid) => Number.isInteger(pid) && pid > 0);
  if (!list.length) return { procs: [], error: '没有可探测的进程' };
  const script = core.buildProcessProbeScript(list);
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', windowsHide: true, timeout: 8000,
  });
  if (result.error || result.status === null) {
    return { procs: [], error: result.error ? result.error.message : 'probe timeout' };
  }
  return core.parseProcessProbe(result.stdout);
}

(async () => {
  // ---- 1. 走平台接口签票（和启动器完全一样的流程）----
  const login = await api('/api/auth/login', {
    method: 'POST',
    body: { username: options.username, password: options.password },
  }).catch((err) => fail('平台登录失败（' + options.apiBase + '）：' + err.message));

  const issued = await api('/api/launch-token', {
    method: 'POST',
    token: login.accessToken,
    body: { serverKey: options.serverKey },
  }).catch((err) => fail('签发进房凭证失败：' + err.message));

  const gameName = (login.user && (login.user.gameName || login.user.username)) || '测试玩家';
  const modName = path.basename(options.modDir);

  // 本地验收用回环地址连本机 listen server；
  // 线上启动器用的是票返回的权威地址（两者在验收输出里都写清楚）。
  const plan = core.buildLaunchPlan({
    kind: 'join',
    modName,
    address: options.address,
    cfgName: 'launcher.cfg',
    token: issued.token,
    username: gameName,
    serverKey: options.serverKey,
  });

  // ---- 2. 写 cfg + 清残留（与启动器 prepareLaunch 一致）----
  core.stripStalePlatformInfo(options.modDir);
  core.writeLauncherCfg(options.modDir, issued.token, core.sanitizeInfoValue(gameName, 'Player'), 'launcher.cfg');

  // ---- 3. 起客户端（完整 plan 参数 + 引擎日志开关）----
  const offsets = engineLogOffsets();
  const args = [...plan.args, '-condebug'];
  console.log('[验收] 启动：' + core.formatCommand(options.hlPath, core.redactLaunchArgs(args)));
  const child = spawn(options.hlPath, args, {
    cwd: path.dirname(options.hlPath),
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.unref();
  console.log('[验收] 客户端 pid=' + child.pid);

  // ---- 4. ①参数是否真的送到真进程 ----
  let delivered = false;
  let missing = [];
  let realExe = '';
  const checkDelays = [3000, 6000, 10000];
  for (const delay of checkDelays) {
    await sleep(delay);
    const probe = probeProcesses([child.pid]);
    if (probe.error) continue;
    const real = core.pickRealGameProcess(probe.procs, {
      gameRoot: path.dirname(options.hlPath),
      modName,
    });
    if (!real) continue;
    realExe = real.exePath;
    const check = core.argsDelivered(real.cmdline, plan.mustHave);
    missing = check.missing;
    console.log('[验收] 真进程 pid=' + real.pid + ' 参数送达=' + check.ok + ' 缺失=' + JSON.stringify(check.missing));
    if (check.ok) { delivered = true; break; }
  }

  // ---- 5. ②引擎日志有没有连接成功 ----
  const started = Date.now();
  let engineState = 'timeout';
  let engineDetail = '';
  while (Date.now() - started < options.timeout) {
    await sleep(2000);
    const delta = readEngineLogDelta(offsets);
    const verdict = core.classifyEngineLog(delta, { address: options.address });
    if (verdict.accepted) { engineState = 'connected'; engineDetail = verdict.target; break; }
    if (verdict.failureLine) { engineState = 'failed'; engineDetail = verdict.failureLine; break; }
  }

  // ---- 6. ③凭证有没有被消费 ----
  let tokenUsed = null;
  let presenceState = '';
  try {
    const { one, close } = require(path.join(ROOT, 'server', 'src', 'db.js'));
    const row = await one(
      'SELECT used_at, expires_at FROM launch_tokens WHERE token = ? AND user_id = ? LIMIT 1',
      [issued.token, login.user.id],
    );
    tokenUsed = row ? (row.used_at ? new Date(row.used_at).toISOString() : 'not-used') : 'not-found';
    const presence = await one(
      'SELECT state FROM presence WHERE user_id = ? LIMIT 1',
      [login.user.id],
    );
    presenceState = presence ? String(presence.state || '') : '';
    await close();
  } catch (err) {
    tokenUsed = 'query-failed: ' + err.message;
  }

  const result = {
    argsDelivered: delivered,
    missingArgs: missing,
    realExe: path.basename(realExe),
    engineState,
    engineDetail,
    tokenUsed,
    presenceState,
    address: options.address,
    serverKey: options.serverKey,
    ticketAddress: issued.address || '',
  };
  console.log('##RESULT##' + JSON.stringify(result));
  process.exit(0);
})().catch((err) => {
  console.log('##RESULT##' + JSON.stringify({ error: err.message }));
  process.exit(1);
});
