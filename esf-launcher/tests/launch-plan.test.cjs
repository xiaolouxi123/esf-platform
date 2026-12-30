'use strict';

/**
 * 启动计划 / 参数投递 / 脱敏 / 引擎日志判定的纯单测（方案 §3.1 / §5 V1）。
 *
 * 这些函数是纯逻辑：不碰进程、不碰网络、不碰磁盘，可以把每个分支都断言到。
 */

const assert = require('assert');
const test = require('node:test');
const core = require('../launcher-core.cjs');

const TOKEN = 'abcdef0123456789abcdef0123456789';
const ADDRESS = '114.132.84.150:27016';

test('buildLaunchPlan：join 带凭证 + 连接地址，mustHave 描述关键参数', () => {
  const plan = core.buildLaunchPlan({
    kind: 'join', modName: 'esf', address: ADDRESS, cfgName: 'launcher.cfg', token: TOKEN, username: '玩家',
  });
  assert.equal(plan.kind, 'join');
  assert.deepEqual(plan.args, [
    '-game', 'esf',
    '+setinfo', '_platform_token', TOKEN,
    '+setinfo', '_platform_user', '玩家',
    '+exec', 'launcher.cfg',
    '+connect', ADDRESS,
  ]);
  assert.deepEqual(plan.mustHave, [
    ['-game', 'esf'],
    ['+connect', ADDRESS],
    ['+setinfo', '_platform_token'],
  ]);
  assert.equal(plan.token, TOKEN);
  assert.equal(plan.address, ADDRESS);
});

test('buildLaunchPlan：spectate 同样要凭证与连接；custom 不带凭证', () => {
  const spectate = core.buildLaunchPlan({
    kind: 'spectate', modName: 'esf', address: ADDRESS, token: TOKEN, username: '玩家',
  });
  assert.ok(spectate.args.includes('+connect'));
  assert.ok(spectate.args.includes('_platform_token'));

  const custom = core.buildLaunchPlan({ kind: 'custom', modName: 'esf', address: ADDRESS });
  assert.deepEqual(custom.args, ['-game', 'esf', '+connect', ADDRESS]);
  assert.deepEqual(custom.mustHave, [['-game', 'esf'], ['+connect', ADDRESS]]);
});

test('buildLaunchPlan：local / guest 只要求 -game', () => {
  const local = core.buildLaunchPlan({ kind: 'local', modName: 'esf', map: 'esf_cell', mode: 'team', token: TOKEN });
  assert.ok(local.args.includes('+map'));
  assert.deepEqual(local.mustHave, [['-game', 'esf']]);

  const guest = core.buildLaunchPlan({ kind: 'guest', modName: 'esf' });
  assert.deepEqual(guest.args, ['-game', 'esf']);
  assert.deepEqual(guest.mustHave, [['-game', 'esf']]);
});

test('buildLaunchPlan：非法输入直接抛错（调用方记 PLAN_INVALID）', () => {
  assert.throws(() => core.buildLaunchPlan({ kind: 'unknown', modName: 'esf' }), /未知的启动类型/);
  assert.throws(() => core.buildLaunchPlan({ kind: 'join', modName: '' }), /缺少模组名/);
  assert.throws(() => core.buildLaunchPlan({ kind: 'join', modName: 'esf' }), /必须带目标地址/);
  assert.throws(() => core.buildLaunchPlan({ kind: 'local', modName: 'esf', map: 'a b' }), /地图名不合法/);
});

test('splitCommandLine：处理引号与空格', () => {
  assert.deepEqual(core.splitCommandLine('hl.exe -game esf +connect 1.2.3.4:27015'), [
    'hl.exe', '-game', 'esf', '+connect', '1.2.3.4:27015',
  ]);
  assert.deepEqual(core.splitCommandLine('"C:\\Program Files\\hl.exe" -game esf'), [
    'C:\\Program Files\\hl.exe', '-game', 'esf',
  ]);
  assert.deepEqual(core.splitCommandLine(''), []);
});

test('argsDelivered：全部命中才算送达', () => {
  const mustHave = [['-game', 'esf'], ['+connect', ADDRESS], ['+setinfo', '_platform_token']];
  const ok = core.argsDelivered(
    'no_hl.exe -game esf +setinfo _platform_token ' + TOKEN + ' +connect ' + ADDRESS,
    mustHave,
  );
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.missing, []);
});

test('argsDelivered：缺 +connect / 缺 +setinfo 都能点名，地址不写进 missing', () => {
  const mustHave = [['-game', 'esf'], ['+connect', ADDRESS], ['+setinfo', '_platform_token']];
  const dropped = core.argsDelivered('no_hl.exe -game esf', mustHave);
  assert.equal(dropped.ok, false);
  assert.ok(dropped.missing.includes('+connect'));
  // +setinfo 只点名键名，不带凭证值
  assert.ok(dropped.missing.some((item) => item.startsWith('+setinfo')));
  assert.ok(!dropped.missing.join('|').includes(TOKEN));
  // 地址形态的值不进 missing（它会随日志/上报流出去）
  assert.ok(!dropped.missing.join('|').includes(ADDRESS));
});

test('argsDelivered：连到别的地址算缺参；大小写与引号不影响判定', () => {
  const mustHave = [['-game', 'esf'], ['+connect', ADDRESS]];
  assert.equal(core.argsDelivered('no_hl.exe -GAME esf +connect 1.2.3.4:27016', mustHave).ok, false);
  assert.equal(core.argsDelivered('"no_hl.exe" -game "esf" +connect "' + ADDRESS + '"', mustHave).ok, true);
});

test('redactCommandLine：遮掉凭证与孤立 32 位 hex', () => {
  const cmd = 'no_hl.exe +setinfo _platform_token ' + TOKEN + ' +connect 1.2.3.4:27015';
  const redacted = core.redactCommandLine(cmd);
  assert.ok(!redacted.includes(TOKEN));
  assert.ok(redacted.includes('<redacted>'));
  assert.ok(redacted.includes('+connect'));

  assert.ok(!core.redactCommandLine('amxx ' + TOKEN).includes(TOKEN));
  assert.ok(core.redactCommandLine('+setinfo "_platform_token" "' + TOKEN + '"').includes('<redacted>'));
});

test('classifyEngineLog：连接成功 / 连到别处 / 失败行 / 无日志', () => {
  const accepted = core.classifyEngineLog('Connecting to 1.2.3.4:27015...\nConnection accepted by 1.2.3.4:27015', { address: '1.2.3.4:27015' });
  assert.equal(accepted.attempted, true);
  assert.equal(accepted.accepted, true);
  assert.equal(accepted.target, '1.2.3.4:27015');

  const other = core.classifyEngineLog('Connecting to 5.6.7.8:27016...', { address: '1.2.3.4:27015' });
  assert.equal(other.accepted, false);
  assert.equal(other.attempted, true);

  const failed = core.classifyEngineLog('Connecting to 1.2.3.4:27015...\nCouldn\'t connect to server', { address: '1.2.3.4:27015' });
  assert.equal(failed.accepted, false);
  assert.ok(failed.failureLine);

  const none = core.classifyEngineLog('', { address: '1.2.3.4:27015' });
  assert.equal(none.attempted, false);
  assert.equal(none.accepted, false);
  assert.equal(none.failureLine, '');
});

test('pickRealGameProcess：挑游戏根目录里最像游戏主程序的那个', () => {
  const procs = [
    { pid: 10, ppid: 1, name: 'hl.exe', exePath: 'G:\\game\\hl.exe', cmdline: 'hl.exe -game esf +connect 1.2.3.4:27015' },
    { pid: 11, ppid: 10, name: 'no_hl.exe', exePath: 'G:\\game\\no_hl.exe', cmdline: 'no_hl.exe -game esf' },
    { pid: 12, ppid: 1, name: 'other.exe', exePath: 'C:\\tools\\other.exe', cmdline: 'other.exe -game esf' },
  ];
  const picked = core.pickRealGameProcess(procs, { gameRoot: 'G:\\game', modName: 'esf' });
  assert.ok(picked);
  assert.equal(picked.pid, 11);
  assert.equal(picked.exePath, 'G:\\game\\no_hl.exe');
});

test('pickRealGameProcess：壳丢参时不能把壳当成真进程', () => {
  const procs = [
    { pid: 10, ppid: 1, name: 'hl.exe', exePath: 'G:\\game\\hl.exe', cmdline: 'hl.exe -game esf +connect 1.2.3.4:27015' },
    { pid: 11, ppid: 10, name: 'no_hl.exe', exePath: 'G:\\game\\no_hl.exe', cmdline: 'no_hl.exe' },
  ];
  const picked = core.pickRealGameProcess(procs, { gameRoot: 'G:\\game', modName: 'esf' });
  assert.equal(picked.pid, 11);
  assert.equal(picked.cmdline, 'no_hl.exe');
});

test('pickRealGameProcess：游戏根目录之外 / 空列表 → null', () => {
  assert.equal(core.pickRealGameProcess([], { gameRoot: 'G:\\game' }), null);
  const outside = [{ pid: 1, ppid: 0, name: 'hl.exe', exePath: 'C:\\other\\hl.exe', cmdline: 'hl.exe -game esf' }];
  assert.equal(core.pickRealGameProcess(outside, { gameRoot: 'G:\\game' }), null);
});

test('mapPresenceState：apiVersion<2 时降级，绝不谎报已进服', () => {
  assert.equal(core.mapPresenceState('starting', 2), 'starting');
  assert.equal(core.mapPresenceState('connected', 2), 'connected');
  assert.equal(core.mapPresenceState('starting', 1), 'lobby');
  assert.equal(core.mapPresenceState('connected', 1), 'ingame');
  assert.equal(core.mapPresenceState('ingame', 1), 'ingame');
  assert.equal(core.mapPresenceState('lobby', 0), 'lobby');
});

test('isAddressLike：地址形态的值不进日志/上报', () => {
  assert.equal(core.isAddressLike('1.2.3.4:27015'), true);
  assert.equal(core.isAddressLike('1.2.3.4'), true);
  assert.equal(core.isAddressLike('example.com:27015'), true);
  assert.equal(core.isAddressLike('esf'), false);
});
