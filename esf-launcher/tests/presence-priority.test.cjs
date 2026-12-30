'use strict';

// 2026-12-15 · 状态跨端显示优先级不变量（纯属性，无外部依赖）。
// 顺序：离线 > 游戏进程 > 平台约战/排位房间 > 专注/请勿打扰 > 自定义状态文字 > 普通在线。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const helperUrl = pathToFileURL(path.join(__dirname, '..', 'src', 'lib', 'presenceDisplay.js')).href;
const presenceUrl = pathToFileURL(path.join(__dirname, '..', 'src', 'lib', 'presenceMode.js')).href;
const load = () => Promise.all([import(helperUrl), import(presenceUrl)]);

test('优先级：游戏进程 > 约战/排位房间 > 手动状态 > 普通在线', async () => {
  const [{ activityOf, presenceToneFor, activityWeight }] = await load();
  assert.equal(activityOf(null), '离线');
  assert.equal(activityOf({ online: false, state: 'ingame', presenceMode: 'dnd', statusText: '隐藏' }), '离线');
  assert.equal(presenceToneFor({ online: false, presenceMode: 'focus' }), null);
  assert.equal(activityWeight({ online: false }), 9);

  const base = { online: true, state: 'lobby', statusText: '在做模型', presenceMode: 'focus' };
  assert.ok(activityOf({ ...base, state: 'ingame', serverMap: 'ape_ocean' }).startsWith('游戏中'))
  assert.ok(activityOf({ ...base, state: 'ingame', serverName: '[ESF-FCX]单挑房[1]' }).includes('单挑房[1]'));
  // 2026-12-30（P0）：connected 已确认进房；starting 正在启动游戏
  assert.ok(activityOf({ ...base, state: 'connected', serverMap: 'ape_ocean' }).startsWith('游戏中'));
  assert.equal(activityOf({ ...base, state: 'starting' }), '正在启动游戏');
  assert.equal(activityOf({ ...base, state: 'starting', challenge: { status: 'live', mode: '2v2' } }).startsWith('约战游戏中'), true, '约战房间优先于「正在启动游戏」');
  assert.ok(activityOf({ ...base, challenge: { status: 'live', mode: '2v2', map: 'ape_ocean' } }).startsWith('约战游戏中'));
  assert.equal(activityOf({ ...base, challenge: { status: 'open', ready: true } }), '约战中 · 已准备');
  assert.equal(activityOf({ ...base, challenge: { status: 'open', ready: false } }), '约战中 · 未准备');
  assert.equal(activityOf({ ...base, ranked: { status: 'queued', mode: '1v1' } }), '匹配中 · 1v1');
  assert.equal(activityOf({ ...base, ranked: { status: 'waiting', mode: '2v2' } }), '待准备 · 2v2');
  assert.equal(activityOf({ ...base, ranked: { status: 'live', mode: '2v2' } }), '比赛中 · 2v2');
  assert.equal(activityOf(base), '专注', '手动选择了专注时，旧的自定义文字不能盖掉它');
  assert.equal(activityOf({ ...base, presenceMode: 'online' }), '在做模型');
  assert.equal(activityOf({ ...base, statusText: '' }), '专注');
  assert.equal(activityOf({ ...base, statusText: '', presenceMode: 'dnd' }), '请勿打扰');
  assert.equal(activityOf({ ...base, statusText: '', presenceMode: 'online' }), '在大厅');

  for (const high of [
    { state: 'ingame', presenceMode: 'focus' },
    { state: 'connected', presenceMode: 'focus' },
    { challenge: { status: 'open' }, presenceMode: 'focus' },
    { ranked: { status: 'queued', mode: '1v1' }, presenceMode: 'dnd' },
  ]) {
    assert.equal(presenceToneFor({ online: true, state: 'lobby', ...high }), null, 'high-priority states keep identity color');
  }
  assert.equal(presenceToneFor({ online: true, state: 'lobby', presenceMode: 'focus' }), 'focus');
  assert.equal(presenceToneFor({ online: true, state: 'lobby', presenceMode: 'dnd' }), 'dnd');
  assert.equal(presenceToneFor({ online: true, state: 'lobby', presenceMode: 'online' }), null);
  assert.equal(activityWeight({ online: true, state: 'ingame' }), 2);
  assert.equal(activityWeight({ online: true, state: 'connected' }), 2);
  assert.equal(activityWeight({ online: true, state: 'starting' }), 0, 'starting 等同大厅');
  assert.equal(activityWeight({ online: true, state: 'starting', statusText: '在做模型' }), 1);
  assert.equal(activityWeight({ online: true, state: 'lobby', ranked: { status: 'waiting' } }), 3);
  assert.equal(activityWeight({ online: true, state: 'lobby', ranked: { status: 'queued' } }), 4);
  assert.equal(activityWeight({ online: true, state: 'lobby', statusText: '在做模型' }), 1);
  assert.equal(activityWeight({ online: true, state: 'lobby', presenceMode: 'dnd' }), 1);
  assert.equal(activityWeight({ online: true, state: 'lobby', presenceMode: 'online' }), 0);
});

test('属性：任意状态组合的优先级、tone 守卫与权重都一致', async () => {
  const [{ activityOf, presenceToneFor, activityWeight }, { normalizePresence }] = await load();
  const modes = [undefined, null, '', 'online', 'focus', 'dnd', 'garbage', 123];
  const rooms = [
    null,
    { challenge: { status: 'live', mode: '2v2' } },
    { challenge: { status: 'open', ready: true } },
    { challenge: { status: 'open', ready: false } },
    { ranked: { status: 'queued', mode: '1v1' } },
    { ranked: { status: 'waiting', mode: '2v2' } },
    { ranked: { status: 'live', mode: '2v2' } },
  ];
  let combos = 0;
  for (const online of [false, true])
  for (const state of ['lobby', 'ingame', 'starting', 'connected'])
  for (const room of rooms)
  for (const statusText of ['', '在做模型'])
  for (const presenceMode of modes) {
    const { challenge = null, ranked = null } = room || {};
    const m = { online, state, ...(challenge ? { challenge } : {}), ...(ranked ? { ranked } : {}), statusText, presenceMode };
    const mode = normalizePresence(presenceMode);
    const act = activityOf(m);
    assert.equal(typeof act, 'string');
    assert.ok(act.length > 0);
    if (!online) {
      assert.equal(act, '离线');
      assert.equal(presenceToneFor(m), null);
      assert.equal(activityWeight(m), 9);
    } else if (state === 'connected' || state === 'ingame') {
      assert.ok(act.startsWith('游戏中'), JSON.stringify(m));
      assert.equal(presenceToneFor(m), null);
      assert.equal(activityWeight(m), 2);
    } else if (challenge) {
      assert.ok(act.startsWith('约战'), JSON.stringify(m));
      assert.equal(presenceToneFor(m), null);
      assert.equal(activityWeight(m), challenge.status === 'live' ? 2 : statusText ? 1 : 0);
    } else if (ranked) {
      assert.match(act, /^(匹配中|待准备|比赛中) · (1v1|2v2)$/);
      assert.equal(presenceToneFor(m), null);
      assert.ok(activityWeight(m) <= 4 && activityWeight(m) >= 2);
    } else if (state === 'starting') {
      // starting 等同大厅：文案固定，但 tone / 权重走大厅那一套
      assert.equal(act, '正在启动游戏', JSON.stringify(m));
      if (mode === 'focus' || mode === 'dnd') {
        assert.equal(presenceToneFor(m), mode);
        assert.equal(activityWeight(m), 1);
      } else if (statusText) {
        assert.equal(presenceToneFor(m), null);
        assert.equal(activityWeight(m), 1);
      } else {
        assert.equal(presenceToneFor(m), null);
        assert.equal(activityWeight(m), 0);
      }
    } else if (mode === 'focus' || mode === 'dnd') {
      assert.equal(act, mode === 'focus' ? '专注' : '请勿打扰');
      assert.equal(presenceToneFor(m), mode);
      assert.equal(activityWeight(m), 1);
    } else if (statusText) {
      assert.equal(act, statusText);
      assert.equal(presenceToneFor(m), null);
      assert.equal(activityWeight(m), 1);
    } else {
      assert.equal(act, '在大厅');
      assert.equal(presenceToneFor(m), null);
      assert.equal(activityWeight(m), 0);
    }
    combos += 1;
  }
  assert.equal(combos, 2 * 4 * 7 * 2 * 8, 'every valid combination must be exercised');
});


test('旧服务端缺字段的 800ms 轮询不得把已选的专注/请勿打扰冲回在线', async () => {
  const [{ mergePresenceFields, activityOf }] = await load();
  const prev = { online: true, presenceMode: 'dnd', statusText: '苦逼的程序员' };
  // 旧 /members/presence 没有 presenceMode / statusText：缺字段是“不知道”，要保留本地值。
  assert.deepEqual(mergePresenceFields(prev, { online: true }), { presenceMode: 'dnd', statusText: '苦逼的程序员' });
  assert.equal(activityOf({ ...prev, ...mergePresenceFields(prev, { online: true }) }), '请勿打扰');
  // 新服务端明确回答 online：这次才是真的改回在线，隐藏的自定义文字重新显示。
  assert.deepEqual(mergePresenceFields(prev, { online: true, presenceMode: 'online', statusText: '做模型' }), { presenceMode: 'online', statusText: '做模型' });
  assert.equal(activityOf({ ...prev, ...mergePresenceFields(prev, { online: true, presenceMode: 'online', statusText: '做模型' }) }), '做模型');
  // 缺 statusText 也不能被清成空；新字段显式为空才是清空。
  assert.deepEqual(mergePresenceFields(prev, { online: true, presenceMode: 'focus' }), { presenceMode: 'focus', statusText: '苦逼的程序员' });
  assert.equal(activityOf({ ...prev, ...mergePresenceFields(prev, { online: true, presenceMode: 'focus' }) }), '专注');
  assert.deepEqual(mergePresenceFields(prev, { online: true, presenceMode: 'online', statusText: '' }), { presenceMode: 'online', statusText: '' });
  assert.deepEqual(mergePresenceFields(prev, { online: false }), { presenceMode: 'online', statusText: '' });
});
