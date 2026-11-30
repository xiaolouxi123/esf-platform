#!/usr/bin/env node
/**
 * 字号 token 收敛守门：统计 CSS 里仍写死数字的 font-size，超过基线就失败。
 * 用法：node scripts/check-font-tokens.cjs [--update]
 * 基线在 scripts/font-size-baseline.json；只允许往下调。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', 'src');
const BASELINE = path.resolve(__dirname, 'font-size-baseline.json');
const PATTERN = /font-size:\s*\d/g;

function walk(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else if (entry.name.endsWith('.css') && entry.name !== 'tokens.css') acc.push(full);
  }
  return acc;
}

const files = walk(ROOT);
const perFile = {};
let total = 0;
for (const file of files) {
  const count = (fs.readFileSync(file, 'utf8').match(PATTERN) || []).length;
  if (!count) continue;
  perFile[path.relative(path.resolve(__dirname, '..'), file).replace(/\\/g, '/')] = count;
  total += count;
}

const update = process.argv.includes('--update');
const baseline = fs.existsSync(BASELINE)
  ? JSON.parse(fs.readFileSync(BASELINE, 'utf8'))
  : { total: Infinity, perFile: {} };

if (update) {
  fs.writeFileSync(BASELINE, JSON.stringify({ total, perFile }, null, 2) + '\n');
  console.log(`font-size baseline updated: ${total}`);
  process.exit(0);
}

let failed = false;
if (total > baseline.total) {
  console.error(`font-size 写死数量 ${total} 超过基线 ${baseline.total}`);
  failed = true;
}
for (const [file, count] of Object.entries(perFile)) {
  const limit = baseline.perFile[file] ?? 0;
  if (count > limit) {
    console.error(`${file}: ${count} > ${limit}`);
    failed = true;
  }
}

if (failed) {
  console.error('新增字号请用 var(--fs-*)；确需放宽请先说明再 --update');
  process.exit(1);
}
console.log(`font-size 守门通过：${total}/${baseline.total}`);
