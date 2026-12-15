'use strict';
process.env.NODE_ENV = 'test';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { tierOf } = require('../src/services/ranked');
const { close } = require('../src/db');

after(async () => { await close(); });

test('九段门槛：0 / 250 / 500 / 750 / 1000 / 1250 / 1500 / 1750 / 2000', () => {
  const cases = [
    [0, '村民'], [249, '村民'],
    [250, '拳王'], [499, '拳王'],
    [500, '武者'], [749, '武者'],
    [750, '龟仙弟子'], [999, '龟仙弟子'],
    [1000, '龟仙传人'], [1249, '龟仙传人'],
    [1250, '超级赛亚人'], [1499, '超级赛亚人'],
    [1500, '神之境'], [1749, '神之境'],
    [1750, '界王神'], [1999, '界王神'],
    [2000, '破坏神'], [99999, '破坏神'],
  ];
  for (const [score, expected] of cases) assert.equal(tierOf(score), expected, String(score));
});

test('九段表没有旧名称和旧 10 段门槛，非法分数回落到村民', () => {
  assert.equal(tierOf(-1), '村民');
  assert.equal(tierOf(null), '村民');
  for (const old of ['武道学徒', '天下拳王', '鹤仙传人']) {
    for (let score = 0; score <= 3000; score += 25) assert.notEqual(tierOf(score), old, String(score));
  }
});
