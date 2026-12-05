#!/usr/bin/env node
/**
 * 作用域内硬编码声明清单（设计系统 v2 token 迁移用）。
 *
 * 用法：
 *   node scripts/token-scope-audit.cjs --ranges=61-234,433-582
 *   node scripts/token-scope-audit.cjs --ranges=61-234 --props=font-size,border-radius
 *
 * 参数：
 *   --file=src/App.css   要扫的 CSS（相对本脚本所在包的根目录）
 *   --ranges=a-b,c-d     只看这些行区间（1 起始，含两端）
 *   --props=...          只看这些属性（默认：字号 / 圆角 / 颜色 / 动效四类）
 *
 * 输出：行号 | 选择器 | 声明；末尾给每个属性的计数。
 * 只做统计与清单，不改文件。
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
const RANGES = argValue('ranges', '')
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean)
  .map((item) => {
    const [a, b] = item.split('-').map((n) => Number(n));
    return [Math.min(a, b), Math.max(a, b)];
  });
const DEFAULT_PROPS = [
  'font-size',
  'border-radius',
  'border-top-left-radius',
  'border-top-right-radius',
  'border-bottom-left-radius',
  'border-bottom-right-radius',
  'color',
  'background',
  'background-color',
  'border',
  'border-color',
  'border-bottom',
  'border-top',
  'transition',
  'transition-duration',
];
const PROPS = argValue('props', '') ? argValue('props', '').split(',').map((s) => s.trim()) : DEFAULT_PROPS;

const lines = fs.readFileSync(FILE, 'utf8').split(/\r?\n/);
const inRange = (lineNo) => (RANGES.length ? RANGES.some(([a, b]) => lineNo >= a && lineNo <= b) : true);

let selector = '';
const perProp = {};
let total = 0;

for (let i = 0; i < lines.length; i += 1) {
  const lineNo = i + 1;
  const text = lines[i].trim();
  if (text.endsWith('{') && !text.startsWith('@') && !text.startsWith('/*') && !text.startsWith('*')) {
    selector = text.slice(0, -1).trim();
    continue;
  }
  if (!inRange(lineNo)) continue;
  const m = /^([a-z-]+)\s*:/.exec(text);
  if (!m) continue;
  const prop = m[1];
  if (!PROPS.includes(prop)) continue;
  perProp[prop] = (perProp[prop] || 0) + 1;
  total += 1;
  console.log(lineNo + ' | ' + selector + ' | ' + text);
}

console.log('---');
console.log('TOTAL ' + total + ' | ' + Object.entries(perProp).map(([k, v]) => k + '=' + v).join(' '));
