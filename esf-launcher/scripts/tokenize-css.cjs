#!/usr/bin/env node
/**
 * 设计令牌接管（2026-12-09 方向 A · 第 1 项）。
 *
 * 把 src 下 CSS 里写死的 rgba() / hex / font-size 批量换成 tokens.css 里的令牌：
 *   1) rgba() -> 色阶令牌：白 / 黑 / 琥珀 / 危险 / 成功 / 信息 / 警告 七族，alpha 三位小数
 *   2) hex    -> 语义令牌；认不出来的进「遗留调色板」--pal-<hex>，待后续归并
 *   3) font-size 写死 px -> 统一字号档位；clamp() -> --fs-hero
 *
 * 只做字面替换，不动结构。tokens.css 里自动生成的那一段用标记包起来，可重复重跑。
 * 用法：node scripts/tokenize-css.cjs [--dry]
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const TOKENS = path.join(SRC, 'styles', 'tokens.css');
const DRY = process.argv.includes('--dry');

const BEGIN = '/* ===== 自动生成：色阶与遗留调色板令牌（scripts/tokenize-css.cjs）===== */';
const END = '/* ===== 自动生成结束 ===== */';

const FAMILIES = [
  { rgb: '255, 255, 255', name: 'w', label: '白叠加' },
  { rgb: '0, 0, 0', name: 'k', label: '黑叠加' },
  { rgb: '255, 138, 31', name: 'amber', label: '琥珀（唯一行动色）' },
  { rgb: '255, 95, 109', name: 'bad', label: '危险' },
  { rgb: '61, 220, 151', name: 'ok', label: '成功' },
  { rgb: '63, 208, 255', name: 'info', label: '信息（非行动色）' },
  { rgb: '255, 200, 97', name: 'warn', label: '警告' },
];

/* 语义 hex：认得出来的给正经名字，认不出来的走 --pal- */
/**
 * tokens.css 里已经定义过的令牌名：不再由自动段重新定义，
 * 以免「同名不同值」把既有取值悄悄改掉（例如 --amber-100 原本是 rgba 族，
 * 又被 hex 族占用同名）。这些名字沿用 tokens.css 里已有的值。
 */
const EXISTING = (() => {
  const src = fs.readFileSync(TOKENS, 'utf8');
  const set = new Set();
  for (const m of src.matchAll(/^\s*(--[a-zA-Z0-9-]+)\s*:/gm)) set.add(m[1]);
  return set;
})();

const HEX_SEMANTIC = {
  '#fff': '--white',
  '#ffffff': '--white',
  '#000': '--black',
  '#0b0e14': '--bg-0',
  '#121722': '--bg-1',
  '#1a2130': '--bg-2',
  '#222a3a': '--bg-3',
  '#141a26': '--panel-solid',
  '#eef1f7': '--text',
  '#eef2fa': '--text',
  '#a4adc2': '--muted',
  '#7a8399': '--dim',
  '#cfd3e2': '--ink-bright',
  '#8d95a7': '--ink-3',
  '#5b6274': '--ink-4',
  '#ff8a1f': '--accent',
  '#ff5d1f': '--accent-2',
  '#3fd0ff': '--cyan',
  '#3ddc97': '--green',
  '#ff5f6d': '--red',
  '#ffc861': '--yellow',
  '#b79dff': '--role-creator',
  '#ff9aa3': '--bad-soft',
  '#ff9aa2': '--bad-soft',
  '#fca5a5': '--bad-soft',
  '#86f0bd': '--ok-soft',
  '#86efac': '--ok-soft',
  '#8fe6ff': '--info-soft',
  '#7de6ff': '--info-soft',
  '#ffb066': '--amber-hi-100',
  '#ffb257': '--amber-hi-100',
  '#ffb877': '--amber-hi-200',
  '#ffc08a': '--amber-hi-300',
  '#ffc48c': '--amber-hi-300',
  '#ffc98f': '--amber-hi-400',
  '#ffd0a3': '--amber-hi-500',
  '#ffd9a0': '--amber-hi-600',
  '#ffd9b0': '--amber-hi-700',
  '#ffd166': '--amber-hi-500',
};

const FONT_MAP = {
  '10px': '--fs-micro',
  '11px': '--fs-micro',
  '12px': '--fs-sm',
  '13px': '--fs-sm',
  '14px': '--fs-base',
  '15px': '--fs-base',
  '16px': '--fs-md',
  '18px': '--fs-lg',
  '20px': '--fs-lg',
  '23px': '--fs-lg',
  '24px': '--fs-xl',
  '26px': '--fs-xl',
  '28px': '--fs-xl',
  '32px': '--fs-display',
  '34px': '--fs-display',
  '36px': '--fs-display',
  '38px': '--fs-display',
  '40px': '--fs-display',
  '42px': '--fs-display',
  '44px': '--fs-display',
  '46px': '--fs-score',
  '52px': '--fs-score',
};

function walk(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else if (entry.name.endsWith('.css') && entry.name !== 'tokens.css') acc.push(full);
  }
  return acc;
}

const files = walk(SRC);
const rgbaScan = /rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([0-9.]+)\s*\)/g;
const rgbaLiteral = /rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([0-9.]+)\s*\)/;
const hexRe = /#[0-9a-fA-F]{3,8}\b/g;
const fontRe = /font-size:\s*(\d+px)/g;

/* ---- 扫描 ---- */
const rgbaUse = new Map();
const hexUse = new Map();
let totalRgba = 0;
let totalHex = 0;
let totalFont = 0;

for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');
  const rgbaMatches = src.match(rgbaScan) || [];
  totalRgba += rgbaMatches.length;
  for (const literal of rgbaMatches) rgbaUse.set(literal, (rgbaUse.get(literal) || 0) + 1);
  let m;
  while ((m = hexRe.exec(src))) {
    totalHex += 1;
    hexUse.set(m[0].toLowerCase(), (hexUse.get(m[0].toLowerCase()) || 0) + 1);
  }
  while ((m = fontRe.exec(src))) totalFont += 1;
}

/* ---- 生成色阶令牌 ---- */
const tokenLines = [];
const literalToToken = new Map();

for (const fam of FAMILIES) {
  const per = new Map();
  for (const [literal, count] of rgbaUse) {
    const mm = rgbaLiteral.exec(literal);
    if (!mm) continue;
    const triple = `${mm[1]}, ${mm[2]}, ${mm[3]}`;
    if (triple !== fam.rgb) continue;
    const alpha = String(Number(mm[4]));
    per.set(alpha, (per.get(alpha) || 0) + count);
  }
  const alphas = [...per.entries()].sort((a, b) => parseFloat(a[0]) - parseFloat(b[0]));
  for (const [alpha, count] of alphas) {
    const digits = String(Math.round(parseFloat(alpha) * 1000)).padStart(3, '0');
    const token = `--${fam.name}-${digits}`;
    tokenLines.push(`  ${token}: rgba(${fam.rgb}, ${alpha}); /* ${fam.label} · ${count} 处 */`);
    for (const literal of rgbaUse.keys()) {
      const mm = rgbaLiteral.exec(literal);
      if (!mm) continue;
      if (`${mm[1]}, ${mm[2]}, ${mm[3]}` !== fam.rgb) continue;
      if (String(Number(mm[4])) !== alpha) continue;
      literalToToken.set(`${mm[1]}|${mm[2]}|${mm[3]}|${alpha}`, token);
    }
  }
}

/* ---- hex 令牌 ---- */
const hexToToken = new Map();
for (const [hex, count] of hexUse) {
  const semantic = HEX_SEMANTIC[hex];
  if (semantic) {
    if (!EXISTING.has(semantic) && !tokenLines.some((line) => line.startsWith(`  ${semantic}:`))) {
      tokenLines.push(`  ${semantic}: ${hex}; /* ${count} 处 */`);
    }
    hexToToken.set(hex, semantic);
  } else {
    const token = `--pal-${hex.slice(1)}`;
    tokenLines.push(`  ${token}: ${hex}; /* 遗留调色板 · ${count} 处 */`);
    hexToToken.set(hex, token);
  }
}

console.log('扫描：rgba', totalRgba, '字面量', rgbaUse.size, '| hex', totalHex, '字面量', hexUse.size, '| font-size 写死', totalFont);
console.time('生成令牌');
console.timeEnd('生成令牌');
console.log('生成令牌', tokenLines.length, '条');
console.time('改写CSS');

if (DRY) {
  console.log(tokenLines.join('\n'));
  process.exit(0);
}

/* ---- 改写 CSS（单遍正则，避免逐条 split 造成的 O(n*m) ---- */
const changed = [];
for (const file of files) {
  let src = fs.readFileSync(file, 'utf8');
  const before = src;
  src = src.replace(/rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([0-9.]+)\s*\)/g, (all, r, g, b, a) => {
    const token = literalToToken.get(`${r}|${g}|${b}|${a}`);
    return token ? `var(${token})` : all;
  });
  src = src.replace(/#[0-9a-fA-F]{3,8}\b/g, (all) => {
    const token = hexToToken.get(all.toLowerCase());
    return token ? `var(${token})` : all;
  });
  src = src.replace(/font-size:\s*(\d+px)/g, (all, size) => {
    const token = FONT_MAP[size];
    return token ? `font-size: var(${token})` : all;
  });
  src = src.replace(/font-size:\s*clamp\(48px,\s*5vw,\s*76px\)/g, 'font-size: var(--fs-hero)');
  src = src.replace(/var\(--(fs-[a-z0-9-]+),\s*[^)]+\)/g, (all, name) => `var(--${name})`);
  if (src !== before) {
    fs.writeFileSync(file, src, 'utf8');
    changed.push(path.relative(ROOT, file).replace(/\\/g, '/'));
  }
}

/* ---- index.css：删掉与 tokens.css 重复的根令牌声明 ----
   main.jsx 里 index.css 先加载、tokens.css 后加载，所以今天生效的一直是
   tokens.css 的值；index.css 里那份是重复声明。留着会变成自引用
   （--text: var(--text)），一旦加载顺序变了就整片失效。 */
const INDEX_DUP = [
  '--bg-0', '--bg-1', '--panel', '--panel-solid', '--line', '--line-strong',
  '--text', '--muted', '--dim', '--accent', '--accent-2', '--accent-soft',
  '--cyan', '--green', '--red', '--yellow', '--radius', '--radius-sm', '--shadow',
];
{
  const abs = path.join(SRC, 'index.css');
  let src = fs.readFileSync(abs, 'utf8');
  const before = src;
  const re = new RegExp('^\\s*(?:' + INDEX_DUP.join('|') + ')\\s*:[^\\n]*\\n', 'gm');
  src = src.replace(re, '');
  if (src !== before) {
    fs.writeFileSync(abs, src, 'utf8');
    console.log('index.css：删掉', (before.match(re) || []).length, '行重复根令牌');
  }
}

/* ---- 写 tokens.css 自动段 ---- */
let tokens = fs.readFileSync(TOKENS, 'utf8');
const block = `${BEGIN}\n\n:root {\n${tokenLines.join('\n')}\n}\n\n${END}\n`;
const bi = tokens.indexOf(BEGIN);
const ei = tokens.indexOf(END);
if (bi >= 0 && ei > bi) {
  tokens = tokens.slice(0, bi) + block + tokens.slice(ei + END.length + 1);
} else {
  tokens = tokens.trimEnd() + '\n\n' + block;
}
fs.writeFileSync(TOKENS, tokens, 'utf8');

console.timeEnd('改写CSS');
console.log('改写文件：', changed.join(', ') || '(无)');
console.log('tokens.css 已更新自动段，共', tokenLines.length, '条令牌');
