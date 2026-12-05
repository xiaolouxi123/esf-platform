#!/usr/bin/env node
/**
 * 作用域内字号 token 迁移（设计系统 v2 · 02 §3.2）。
 *
 * 规则（只动 font-size，不动其它属性）：
 *   - N < 11            → var(--fs-micro)   —— v2 硬要求「最小 11px」
 *   - N ∈ {11,12,14,16,20,28} → 对应 v2 token（--fs-micro/--fs-sm/--fs-base/--fs-md/--fs-lg/--fs-xl），零视觉变化
 *   - 其它数值（12.5 / 13 / 17 / 18 / 24 / 32 …）→ 不动，列为「未映射」交给人工决定
 *
 * 用法：
 *   node scripts/token-scope-migrate.cjs --ranges=61-234,433-582            # 预览（默认）
 *   node scripts/token-scope-migrate.cjs --ranges=61-234,433-582 --apply    # 写盘
 *   node scripts/token-scope-migrate.cjs --ranges=61-234 --file=src/App.css --apply
 *
 * 只改给定行区间里的 font-size；其它文件/区间一律不碰。
 */
'use strict';

const fs = require('fs');
const path = require('path');

function argValue(name, fallback = '') {
  const prefix = '--' + name + '=';
  const hit = process.argv.find((item) => String(item).startsWith(prefix));
  return hit ? String(hit).slice(prefix.length).trim() : fallback;
}

const PKG_ROOT = path.resolve(__dirname, '..');
const FILE = path.resolve(PKG_ROOT, argValue('file', 'src/App.css'));
const APPLY = process.argv.includes('--apply');
const RANGES = argValue('ranges', '')
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean)
  .map((item) => {
    const [a, b] = item.split('-').map((n) => Number(n));
    return [Math.min(a, b), Math.max(a, b)];
  });

if (!RANGES.length) {
  console.error('必须给 --ranges=a-b,c-d');
  process.exit(1);
}

const TOKEN_BY_VALUE = {
  11: '--fs-micro',
  12: '--fs-sm',
  14: '--fs-base',
  16: '--fs-md',
  20: '--fs-lg',
  28: '--fs-xl',
};

const inRange = (lineNo) => RANGES.some(([a, b]) => lineNo >= a && lineNo <= b);
const lines = fs.readFileSync(FILE, 'utf8').split(/\r?\n/);

const changed = [];
const unmapped = [];
let scanned = 0;

for (let i = 0; i < lines.length; i += 1) {
  const lineNo = i + 1;
  if (!inRange(lineNo)) continue;
  const m = /^(\s*)font-size:\s*(\d+(?:\.\d+)?)px\s*;?\s*$/.exec(lines[i]);
  if (!m) continue;
  scanned += 1;
  const value = Number(m[2]);
  let token = null;
  if (value < 11) token = '--fs-micro';
  else if (TOKEN_BY_VALUE[value]) token = TOKEN_BY_VALUE[value];
  if (!token) {
    unmapped.push(lineNo + ' | ' + lines[i].trim());
    continue;
  }
  const next = m[1] + 'font-size: var(' + token + ');';
  changed.push({ lineNo, from: lines[i].trim(), to: next.trim() });
  lines[i] = next;
}

console.log('区间内写死 font-size：' + scanned);
console.log('可迁移：' + changed.length + '；未映射（保持原值）：' + unmapped.length);
for (const item of changed) console.log('  ' + item.lineNo + ' | ' + item.from + '  →  ' + item.to);
if (unmapped.length) {
  console.log('--- 未映射（需人工决定，v2 只有 11/12/14/16/20/28）---');
  for (const item of unmapped) console.log('  ' + item);
}

if (APPLY) {
  fs.writeFileSync(FILE, lines.join('\n'), 'utf8');
  console.log('已写盘：' + path.relative(PKG_ROOT, FILE));
} else {
  console.log('预览模式（加 --apply 才写盘）');
}
