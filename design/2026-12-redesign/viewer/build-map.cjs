#!/usr/bin/env node
'use strict';
/* 生成「设计对照」查看器的数据。
   输入：shots/ 五套渲染图的文件名 + viewer/mapping.json（人工维护：页面 → 现有组件 / 02 改动点 / 注意事项）
   输出：viewer-map.json（build-review.mjs 会把它写成 map.js 交给 viewer.html） */

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const mappingFile = path.join(__dirname, 'mapping.json');
const outFile = path.join(root, 'viewer-map.json');

const SETS = [
  { key: 'wire', dir: 'shots/wire-1366x768', label: '骨架稿', size: '1366×768' },
  { key: 'design', dir: 'shots/design-1366x768', label: '设计稿', size: '1366×768' },
  { key: 'full', dir: 'shots/full-1366x768', label: '整页稿', size: '1366×768' },
  { key: 'tour', dir: 'shots/tour-1366x768', label: '巡览稿', size: '1366×768' },
  { key: 'narrow', dir: 'shots/design-1100x760', label: '窄屏稿', size: '1100×760' },
];

/* 01-login.png / full-01-login.png / t-01-login.png / x-radar.png / full-x-radar.png → 同一个逻辑 key */
function keyOf(name) {
  return name.replace(/\.(png|jpe?g)$/i, '').replace(/^(full-|t-)/, '');
}

function sortKey(key) {
  const m = /^(\d+)-/.exec(key);
  return m ? [0, Number(m[1]), key] : [1, 0, key];
}

const mapping = JSON.parse(fs.readFileSync(mappingFile, 'utf8'));
const byKey = new Map();

for (const set of SETS) {
  const dir = path.join(root, set.dir);
  if (!fs.existsSync(dir)) {
    console.warn('! 缺少 ' + set.dir);
    continue;
  }
  for (const name of fs.readdirSync(dir)) {
    if (!/\.(png|jpe?g)$/i.test(name)) continue;
    const key = keyOf(name);
    if (!byKey.has(key)) byKey.set(key, { key, files: {} });
    byKey.get(key).files[set.key] = name;
  }
}

const keys = [...byKey.keys()].sort((a, b) => {
  const [ga, na, sa] = sortKey(a);
  const [gb, nb, sb] = sortKey(b);
  if (ga !== gb) return ga - gb;
  if (na !== nb) return na - nb;
  return sa < sb ? -1 : sa > sb ? 1 : 0;
});

const missing = [];
const shots = keys.map((key) => {
  const base = byKey.get(key);
  const m = (mapping.shots && mapping.shots[key]) || null;
  if (!m) missing.push(key);
  return {
    key,
    title: (m && m.title) || key,
    page: (m && m.page) || null,
    overlay: (m && m.overlay) || null,
    files: base.files,
    components: (m && m.components) || [],
    deltas: (m && m.deltas) || [],
    caveats: (m && m.caveats) || [],
  };
});

const data = {
  generatedAt: new Date().toISOString(),
  ia: 'ia/ia-structure.png',
  sets: Object.fromEntries(SETS.map((s) => [s.key, { dir: s.dir, label: s.label, size: s.size }])),
  shots: [
    ...shots,
    { key: 'ia', kind: 'ia', title: '信息架构与骨架结构图', files: {}, components: [], deltas: [], caveats: [] },
  ],
};

fs.writeFileSync(outFile, JSON.stringify(data, null, 2) + '\n', 'utf8');

console.log('写入 ' + path.relative(process.cwd(), outFile));
console.log('页面 ' + shots.length + ' 条；各套覆盖：' +
  SETS.map((s) => s.key + '=' + shots.filter((x) => x.files[s.key]).length).join(' '));
if (missing.length) console.warn('! mapping.json 缺少：' + missing.join(', '));
