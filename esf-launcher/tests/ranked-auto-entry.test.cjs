'use strict';

// 2026-12-17 · 排位自动进入：匹配 ID 是唯一键，倒数只发生一次；跨组件切换不能重启或重复 launch。
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let mod;
let hookSource;
let lobbySource;
let rankedSource;

before(async () => {
  mod = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'lib', 'rankedAutoEntry.js')).href);
  hookSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'lib', 'useRankedAutoEntry.js'), 'utf8');
  lobbySource = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'Lobby.jsx'), 'utf8');
  rankedSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'RankedPage.jsx'), 'utf8');
});

const liveMatch = (id = 77) => ({
  id, status: 'live', allReady: true, isParticipant: true,
  server: { serverKey: 'fcx-1v1-1', ip: '127.0.0.1', port: 27016, name: 'FCX 1v1' },
});
const flush = () => new Promise((resolve) => setImmediate(resolve));

function timer(now, seconds = 3) {
  const state = { now: now.value, clearCalls: 0, setCalls: 0, fn: null };
  const controller = new mod.RankedAutoEntryController({
    now: () => now.value,
    seconds,
    setTimer: (fn) => { state.fn = fn; state.setCalls += 1; return { fake: state.setCalls }; },
    clearTimer: () => { state.clearCalls += 1; state.fn = null; },
  });
  return { controller, state };
}

test('资格：只有本人、live、全员就绪且带服务器的匹配才能自动进入', () => {
  const m = liveMatch();
  assert.equal(mod.rankedAutoEntryEligible(m), true);
  assert.equal(mod.rankedAutoEntryEligible(null), false);
  assert.equal(mod.rankedAutoEntryEligible({ ...m, id: null }), false);
  assert.equal(mod.rankedAutoEntryEligible({ ...m, status: 'waiting' }), false);
  assert.equal(mod.rankedAutoEntryEligible({ ...m, allReady: false }), false);
  assert.equal(mod.rankedAutoEntryEligible({ ...m, isParticipant: false }), false);
  assert.equal(mod.rankedAutoEntryEligible({ ...m, server: {} }), false);
});

test('同一 match id：3→2→1→entering→entered，重复 arm 不重起也不重复 launch', async () => {
  const now = { value: 1000 };
  const { controller, state } = timer(now);
  let calls = 0;
  const launch = async () => { calls += 1; };

  const first = controller.arm(liveMatch(), launch);
  assert.equal(first.phase, 'counting');
  assert.equal(first.remaining, 3);
  assert.equal(state.setCalls, 1);

  now.value = 2000; controller.tick();
  assert.equal(controller.get(77).remaining, 2);
  // 轮询/重渲染换成新闭包，但同一场匹配已有 record：不重置、不新起计时器。
  controller.arm(liveMatch(), async () => { calls += 100; });
  assert.equal(controller.get(77).remaining, 2);
  assert.equal(state.setCalls, 1);

  now.value = 4000; controller.tick();
  await flush();
  assert.equal(calls, 1);
  assert.equal(controller.get(77).phase, 'entered');
  assert.equal(state.clearCalls >= 1, true);

  // 入场成功后再次因轮询/切页挂载：不会回来再倒数。
  controller.arm(liveMatch(), () => { calls += 100; });
  await flush();
  assert.equal(calls, 1);
  assert.equal(controller.get(77).phase, 'entered');
  assert.equal(state.setCalls, 1);
});

test('自动进入失败后只报一次 failed 的错误，不自动重试；手动 claim 可接管并清错', async () => {
  const now = { value: 5000 };
  const { controller, state } = timer(now);
  let calls = 0;
  controller.arm(liveMatch(), async () => { calls += 1; throw new Error('游戏没启动起来'); });
  now.value += 3000; controller.tick();
  await flush();
  await flush();
  assert.equal(calls, 1);
  assert.equal(controller.get(77).phase, 'failed');
  assert.equal(controller.get(77).error, '游戏没启动起来');

  // 下一次轮询继续 arm 同一场，不能自动重新倒数、不能二次 launch。
  const again = controller.arm(liveMatch(), async () => { calls += 1; });
  assert.equal(again.phase, 'failed');
  now.value += 5000; controller.tick(); await flush();
  assert.equal(calls, 1);
  assert.equal(state.setCalls, 1);
  assert.equal(state.fn, null);

  controller.claimManual(77);
  assert.equal(controller.get(77).phase, 'entered');
  assert.equal(controller.get(77).error, '');
  assert.equal(controller.get(77).manual, true);
  controller.arm(liveMatch(), async () => { calls += 1; });
  assert.equal(controller.get(77).phase, 'entered');
  assert.equal(calls, 1);
});

test('countdown 中 cancel 可停止；entering/entered 的场次不能 cancel，独立匹配互不影响', async () => {
  const now = { value: 0 };
  const { controller, state } = timer(now, 3);
  let calls = [];
  controller.arm(liveMatch(1), async () => calls.push(1));
  controller.arm(liveMatch(2), async () => calls.push(2));
  assert.equal(controller.cancel(1), true);
  assert.equal(controller.get(1), null);
  assert.equal(controller.cancel(1), false);
  assert.equal(controller.get(2).phase, 'counting');
  now.value = 3000; controller.tick(); await flush();
  assert.deepEqual(calls, [2]);
  assert.equal(controller.cancel(2), false);
  assert.equal(controller.get(2).phase, 'entered');
  // 没有计数中的场次后计时器应已停止；跨 match 的两个倒计时共用同一个 timer。
  assert.equal(state.setCalls, 1);
  assert.equal(state.fn, null);
});

test('手动点「进入比赛」：claim 先接管，自动倒计时不再发 launch；无 record 的提前 claim 也阻止随后 arm', async () => {
  const now = { value: 0 };
  let calls = 0;
  const { controller, state } = timer(now, 3);
  controller.arm(liveMatch(9), async () => { calls += 1; });
  controller.claimManual(9);
  assert.equal(controller.get(9).phase, 'entered');
  assert.equal(controller.get(9).manual, true);
  now.value = 9000; controller.tick(); await flush();
  assert.equal(calls, 0);
  assert.equal(state.setCalls, 1);

  const { controller: c2 } = timer(now, 3);
  c2.claimManual(10);
  c2.arm(liveMatch(10), async () => { calls += 1; });
  now.value = 20000; c2.tick(); await flush();
  assert.equal(calls, 0);
  assert.equal(c2.get(10).phase, 'entered');
});

test('跨页生命周期不变量：共享 controller 在 hook之外；切页只退订，不取消倒计时；两处统一走一次性 claim', () => {
  assert.match(hookSource, /useSyncExternalStore\(subscribeRankedAutoEntry, getRankedAutoEntryVersion/);
  assert.match(hookSource, /useEffect\(\(\) => \{ launchRef\.current = launch; \}, \[launch\]\)/);
  assert.match(hookSource, /if \(!enabled\) return;/);
  assert.equal(hookSource.includes('cancelRankedAutoEntry(matchId);\n    };'), false);
  assert.equal(/return \(\) =>[^\n]*cancelRankedAutoEntry/.test(hookSource), false);
  assert.match(lobbySource, /useRankedAutoEntry\(\s*activePage === 'lobby' && rankedMatched \? rankedMatch : null,/);
  assert.match(lobbySource, /claimRankedAutoEntry\(rankedMatch\.id\)/);
  assert.match(lobbySource, /autoEntry\?\.phase === 'failed'/);
  assert.match(rankedSource, /useRankedAutoEntry\(matched \? match : null, \(\) => launchMatch\(match\), true\)/);
  assert.match(rankedSource, /claimRankedAutoEntry\(target\.id\)/);
  assert.equal(rankedSource.includes('setCountdown('), false);
  assert.equal(rankedSource.includes('launchRef.current = match.id'), false);
  assert.match(rankedSource, /onLaunch=\{\(\) => manualLaunch\(match\)\}/);
});
