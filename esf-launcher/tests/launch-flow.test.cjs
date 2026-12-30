'use strict';

/**
 * V2 桩进程端到端（方案 §5 V2）。
 *
 * 用**真 exe 桩**跑完整的启动链路：
 *   - hl.exe    壳：可选择丢参或透传参数
 *   - no_hl.exe 真进程：把自己收到的命令行记下来；带 +connect 时写一份引擎日志
 *
 * 全程不开真实游戏窗口、不碰用户目录、不连任何真实服务器，桩 exe 放在临时目录里。
 *
 * 四个情形：
 *   A 壳丢参 → 判定 ARGS_DROPPED → 直连真进程重发（完整参数 + 重新签票）
 *   B 参数送达 + 引擎日志出现 Connection accepted → 状态机走到 connected
 *   C 参数送达但不连上 → CONNECT_TIMEOUT 并产生 launch-report
 *   D 直连后没有窗口 → 回退壳启动，且不重复重试
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const { spawnSync } = require('child_process');

const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const STUB_SOURCE = path.join(__dirname, 'fixtures', 'esf-stub.cs');
const SCENARIO = path.join(__dirname, 'launch-flow-scenario.cjs');

const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'esf-stubbin-'));
const stubDir = path.join(workRoot, 'stubs');
fs.mkdirSync(stubDir, { recursive: true });

/** %TEMP% 里本次跑之前已有的 esf-v2-* 残留（跑完要一模一样） */
const TEMP_ROOT = os.tmpdir();
function stubTempDirs() {
  return fs.readdirSync(TEMP_ROOT).filter((name) => name.startsWith('esf-v2-')).sort();
}
const TEMP_BEFORE = stubTempDirs();

function compileStubs() {
  if (!fs.existsSync(CSC)) return { ok: false, reason: '找不到 .NET Framework 编译器：' + CSC };
  if (!fs.existsSync(STUB_SOURCE)) return { ok: false, reason: '找不到桩源码：' + STUB_SOURCE };
  for (const name of ['hl.exe', 'no_hl.exe']) {
    const result = spawnSync(CSC, [
      '/nologo',
      '/target:winexe',
      '/reference:System.Windows.Forms.dll',
      '/reference:System.Drawing.dll',
      '/out:' + path.join(stubDir, name),
      STUB_SOURCE,
    ], { encoding: 'utf8', windowsHide: true, timeout: 180000 });
    if (result.status !== 0) {
      return { ok: false, reason: '编译 ' + name + ' 失败：' + (result.stdout || '') + (result.stderr || '') };
    }
  }
  return { ok: true };
}

const compiled = compileStubs();

/** 桩进程记的命令行带引号，断言时统一去掉引号再比 */
function flat(value) {
  return String(value || '').replace(/"/g, '');
}

/** 情形跑完后：桩进程必须已退出、工作目录必须已被删掉 */
function assertCleaned(r) {
  assert.ok(r.cleanup, '场景结果里必须带清理结果');
  assert.equal(r.cleanup.ok, true, '临时目录没清掉：' + r.cleanup.path + '（' + (r.cleanup.error || '') + '）');
  assert.equal(fs.existsSync(r.cleanup.path), false, '临时目录仍然存在：' + r.cleanup.path);
  assert.deepEqual(r.stillAlive || [], [], '还有桩进程没退出：' + (r.stillAlive || []).join(','));
}

function runScenario(scenario) {
  const result = spawnSync(process.execPath, [SCENARIO, scenario, stubDir], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 180000,
  });
  const text = String(result.stdout || '');
  const marker = text.indexOf('##RESULT##');
  if (marker < 0) {
    return { error: '场景没有输出结果（exit=' + result.status + '）\n' + text.slice(-2000) };
  }
  const line = text.slice(marker + '##RESULT##'.length).split('\n')[0];
  try {
    return JSON.parse(line);
  } catch (err) {
    return { error: '结果解析失败：' + err.message + ' / ' + line.slice(0, 500) };
  }
}

test.after(() => {
  try { fs.rmSync(workRoot, { recursive: true, force: true }); } catch { /* ignore */ }
});

test('V2 桩进程：先编出两个真 exe 桩', (t) => {
  if (!compiled.ok) { t.skip('桩 exe 编译失败：' + compiled.reason); return; }
  assert.ok(fs.existsSync(path.join(stubDir, 'hl.exe')), '应有壳桩 hl.exe');
  assert.ok(fs.existsSync(path.join(stubDir, 'no_hl.exe')), '应有真进程桩 no_hl.exe');
});

test('V2 情形 A：壳丢参 → ARGS_DROPPED → 直连真进程重发（完整参数 + 重新签票）', (t) => {
  if (!compiled.ok) { t.skip('桩 exe 编译失败：' + compiled.reason); return; }
  const r = runScenario('A');
  assert.ok(!r.error, r.error);

  // 地址以服务端签票返回的权威地址为准，不是前端传进来的 ip/port
  assert.equal(r.join.address, '114.132.84.150:27016');

  // 第一次是壳丢参：真进程一个参数都没拿到
  assert.ok(r.cmdlines.length >= 2, '至少要有壳拉起与直连两次命令行');
  assert.ok(!flat(r.cmdlines[0]).includes('+connect'), '壳丢参时真进程拿不到连接参数');

  // 直连重发：完整参数 + 重新签发的凭证
  const direct = flat(r.cmdlines[r.cmdlines.length - 1]);
  assert.ok(direct.includes('+connect 114.132.84.150:27016'), '直连必须带 +connect：' + direct);
  assert.ok(direct.includes('+setinfo _platform_token'), '直连必须带 +setinfo：' + direct);
  assert.ok(direct.includes(r.tokens.second), '直连必须用重新签发的凭证：' + direct);
  assert.ok(!direct.includes(r.tokens.first), '直连不能继续用旧凭证');

  assert.ok(r.launcherLog.includes('ARGS_DROPPED'), '日志要记 ARGS_DROPPED');
  assert.ok(r.launcherLog.includes('直连重发'), '日志要记直连重发');
  assert.ok(!r.launcherLog.includes('回退壳启动'), '直连出了窗口就不该回退壳启动');
  assertCleaned(r);
});

test('V2 情形 B：参数送达 + 引擎日志出现 Connection accepted → connected', (t) => {
  if (!compiled.ok) { t.skip('桩 exe 编译失败：' + compiled.reason); return; }
  const r = runScenario('B');
  assert.ok(!r.error, r.error);

  assert.equal(r.join.address, '114.132.84.150:27016');
  assert.ok(flat(r.cmdlines[0]).includes('+connect 114.132.84.150:27016'), '壳透传时真进程要拿到连接参数');
  assert.ok(r.engineLog.includes('Connection accepted by 114.132.84.150:27016'), '引擎日志要有连接成功记录');
  assert.ok(r.launcherLog.includes('connect: result state=connected'), '日志要记连接成功');

  const last = r.presencePosts[r.presencePosts.length - 1];
  assert.ok(last, '要有 presence 上报');
  assert.equal(last.state, 'connected', 'presence 要报 connected');
  assert.equal(last.serverKey, 'fcx-1v1-1', 'connected 要带 serverKey');
  assertCleaned(r);
});

test('V2 情形 C：参数送达但不连上 → CONNECT_TIMEOUT 并产生 launch-report', (t) => {
  if (!compiled.ok) { t.skip('桩 exe 编译失败：' + compiled.reason); return; }
  const r = runScenario('C');
  assert.ok(!r.error, r.error);

  const report = r.reports.find((item) => item.reasonCode === 'CONNECT_TIMEOUT');
  assert.ok(report, '要产生 CONNECT_TIMEOUT 上报：' + JSON.stringify(r.reports));
  assert.equal(report.stage, 'connect');
  assert.equal(report.argsDelivered, true, '参数已经送达，失败原因不是丢参');
  assert.ok(r.launcherLog.includes('CONNECT_TIMEOUT'), '日志要记 CONNECT_TIMEOUT');

  // 脱敏：上报体不能有凭证明文，detail 里不能有 IP
  const body = JSON.stringify(report);
  assert.ok(!body.includes(r.tokens.first), '上报体不能带凭证明文');
  assert.ok(!body.includes(r.tokens.second), '上报体不能带凭证明文');
  assert.ok(!/\d{1,3}(\.\d{1,3}){3}/.test(String(report.detail || '')), 'detail 里不能有 IP');
  assertCleaned(r);
});

test('V2 情形 D：直连后没有窗口 → 回退壳启动，且不重复重试', (t) => {
  if (!compiled.ok) { t.skip('桩 exe 编译失败：' + compiled.reason); return; }
  const r = runScenario('D');
  assert.ok(!r.error, r.error);

  const directCount = (r.launcherLog.match(/direct spawned pid=/g) || []).length;
  const shellCount = (r.launcherLog.match(/(?<!direct )spawned pid=/g) || []).length;
  assert.equal(directCount, 1, '直连只允许一次');
  assert.equal(shellCount, 2, '壳启动两次（首发 + 回退）');

  assert.ok(r.launcherLog.includes('DIRECT_LAUNCH_FAILED'), '日志要记 DIRECT_LAUNCH_FAILED');
  assert.ok(r.launcherLog.includes('回退壳启动'), '日志要记回退壳启动');

  const report = r.reports.find((item) => item.reasonCode === 'DIRECT_LAUNCH_FAILED');
  assert.ok(report, '要上报 DIRECT_LAUNCH_FAILED：' + JSON.stringify(r.reports));

  const after = r.reports.find((item) => item.reasonCode === 'ARGS_DROPPED_AFTER_DIRECT');
  assert.ok(after, '回退后仍缺参要记 ARGS_DROPPED_AFTER_DIRECT');
  assertCleaned(r);
});

// 注意：这条必须注册在四个情形之后（node:test 按注册顺序执行），
// 否则比较的是「还没开跑」的目录快照，断言恒真。
test('V2 清理：跑完全部情形后，%TEMP% 里没有新增 esf-v2-* 残留', () => {
  const after = stubTempDirs();
  const added = after.filter((name) => !TEMP_BEFORE.includes(name));
  assert.deepEqual(added, [], '临时目录新增残留：' + added.join(', '));
  assert.deepEqual(after, TEMP_BEFORE, '跑前跑后的 esf-v2-* 列表必须完全一致');
});
