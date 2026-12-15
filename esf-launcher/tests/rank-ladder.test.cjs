'use strict';
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
let mod;
before(async () => { mod = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'lib', 'rankLadder.js')).href); });
test('九段天梯：新名称、门槛与独立积分无关的纯阶梯映射', () => {
  assert.deepEqual(mod.RANK_TIERS.map((t) => t.name), ['村民', '拳王', '武者', '龟仙弟子', '龟仙传人', '超级赛亚人', '神之境', '界王神', '破坏神']);
  assert.deepEqual(mod.RANK_TIERS.map((t) => t.floor), [0, 250, 500, 750, 1000, 1250, 1500, 1750, 2000]);
  const all = mod.RANK_TIERS.map((t) => t.name + t.intro).join('');
  assert.equal(/天下拳王|武道学徒/.test(all), false);
  assert.equal(mod.POINTS_PER_TIER, 250);
  assert.equal(mod.POINTS_PER_STAR, 50);
  assert.equal(mod.STARS_PER_TIER, 5);
});
test('段位边界与最低分：0 分为 0 星，跨过 250 分一整段', () => {
  const boundaries = [
    [0, '村民', 0], [249, '村民', 0], [250, '拳王', 1], [499, '拳王', 1],
    [500, '武者', 2], [749, '武者', 2], [750, '龟仙弟子', 3], [999, '龟仙弟子', 3],
    [1000, '龟仙传人', 4], [1249, '龟仙传人', 4], [1250, '超级赛亚人', 5], [1499, '超级赛亚人', 5],
    [1500, '神之境', 6], [1749, '神之境', 6], [1750, '界王神', 7], [1999, '界王神', 7],
    [2000, '破坏神', 8], [2001, '破坏神', 8], [99999, '破坏神', 8],
  ];
  for (const [score, name, index] of boundaries) { const r = mod.rankOf(score); assert.equal(r.name, name, score + ' → ' + name); assert.equal(r.index, index); }
  assert.deepEqual(mod.rankOf(250).starFills, [0, 0, 0, 0, 0]);
  assert.equal(mod.rankOf(249).fullStars, 4);
  assert.equal(mod.rankOf(-100).value, 0);
  assert.equal(mod.rankOf(undefined).value, 0);
  assert.equal(mod.rankOf('abc').value, 0);
});
test('870 分样例：龟仙弟子 2 整星 + 第 3 颗 40%，距下一段 130 分', () => {
  const r = mod.rankOf(870);
  assert.equal(r.name, '龟仙弟子');
  assert.equal(r.fullStars, 2);
  assert.equal(r.partial, 0.4);
  assert.deepEqual(r.starFills, [100, 100, 40, 0, 0]);
  assert.equal(r.stars, 2);
  assert.equal(r.toNext, 130);
  assert.equal(r.percent, 48);
  assert.equal(r.isMax, false);
  assert.equal(r.next.name, '龟仙传人');
});
test('1020 分晋级后：龟仙传人从 0 满星 + 第一颗 40%，距超赛 230 分', () => {
  const r = mod.rankOf(1020);
  assert.equal(r.name, '龟仙传人');
  assert.equal(r.fullStars, 0);
  assert.equal(r.partial, 0.4);
  assert.deepEqual(r.starFills, [40, 0, 0, 0, 0]);
  assert.equal(r.toNext, 230);
  assert.equal(r.percent, 8);
});
test('75 分 = 1 整星 + 半颗，999 分 = 4 整星 + 98% 下一颗', () => {
  assert.deepEqual(mod.rankOf(75).starFills, [100, 50, 0, 0, 0]);
  assert.equal(mod.rankOf(75).name, '村民');
  assert.deepEqual(mod.rankOf(999).starFills, [100, 100, 100, 100, 98]);
  assert.equal(mod.rankOf(999).toNext, 1);
  assert.deepEqual(mod.rankOf(1999).starFills, [100, 100, 100, 100, 98]);
});
test('破坏神 2000+ 封顶：五颗星常亮，积分继续记录，toNext 为 0', () => {
  for (const score of [2000, 2099, 5000]) {
    const r = mod.rankOf(score);
    assert.equal(r.name, '破坏神');
    assert.equal(r.isMax, true);
    assert.equal(r.fullStars, 5);
    assert.equal(r.partial, 0);
    assert.deepEqual(r.starFills, [100, 100, 100, 100, 100]);
    assert.equal(r.next, null); assert.equal(r.toNext, 0); assert.equal(r.percent, 100); assert.equal(r.value, score);
  }
});
test('星条始终有 5 个 0..100 整数填充；每 50 分点亮一整颗', () => {
  for (const score of [0, 49, 50, 99, 250, 749, 750, 870, 1249, 1750, 2000]) {
    const r = mod.rankOf(score);
    assert.equal(r.starFills.length, 5);
    for (const fill of r.starFills) { assert.ok(Number.isInteger(fill)); assert.ok(fill >= 0 && fill <= 100); }
    assert.equal(r.starFills.filter((f) => f === 100).length, r.fullStars);
  }
  assert.equal(mod.rankOf(50).fullStars, 1); assert.equal(mod.rankOf(99).partial, 0.98);
});
