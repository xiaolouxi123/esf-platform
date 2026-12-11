#!/usr/bin/env node
/**
 * 设计令牌接管 v2（2026-12-10 · 平台设计师任务）
 *
 * 目标：src 下 CSS 里不再有任何裸色值——全部走 tokens.css 的色阶令牌。
 *
 * 色阶结构：族（family）· 色调（tone）· 透明度（alpha）
 *   --flame-62        #ff963c           琥珀/橙 族的第 62 档实色（tone = 明度%）
 *   --flame-62-028    rgba(#ff963c,.28)  同色调的 28% 透明档（alpha = 千分位三位）
 *
 * 命名规则：
 *   族名按 HSL 色相分桶，中性色按明度分 shadow（暗面）/ fog（灰白）；
 *   色调号 = 该色调的明度百分比，同族同明度再按色相排，避免互相撞号；
 *   透明度三位千分位（--flame-62-028 即 0.28）。
 *
 * 复用优先：tokens.css 里已有的同名同值令牌（--accent / --panel / --amber-100 …）
 * 优先复用，不重新定义；旧 --pal-* 遗留调色板整体折进色阶并从文件里删除。
 *
 * 只做字面替换，不动结构。自动段用标记包起来，可重复重跑。
 * 用法：node scripts/tokenize-css.cjs [--dry]
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const TOKENS = path.join(SRC, 'styles', 'tokens.css');
const DRY = process.argv.includes('--dry');

const OLD_BEGIN = '/* ===== 自动生成：色阶与遗留调色板令牌（scripts/tokenize-css.cjs）===== */';
const OLD_END = '/* ===== 自动生成结束 ===== */';
const NEW_BEGIN = '/* ===== 自动生成：族 · 色调 · 透明度 色阶（scripts/tokenize-css.cjs）===== */';
const NEW_END = '/* ===== 自动生成结束 ===== */';

/* 通用色名：同一个色值命中这些名字时直接复用，不另造色阶 */
const CORE = [
  '--white', '--black', '--accent', '--accent-2', '--text', '--muted', '--dim',
  '--bg-0', '--bg-1', '--bg-2', '--bg-3', '--panel-solid',
  '--cyan', '--green', '--red', '--yellow',
  '--stage', '--ink', '--ink-2', '--ink-3', '--ink-bright', '--ink-4',
];

function walk(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else if (entry.name.endsWith('.css') && entry.name !== 'tokens.css') acc.push(full);
  }
  return acc;
}

/* ---------- 颜色工具 ---------- */
const hexToRgb = (hex) => {
  let h = hex.replace('#', '').toLowerCase();
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (h.length === 8) h = h.slice(0, 6);
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const rgbToHex = (r, g, b) =>
  '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('');

/** 把 rgba(r,g,b,a) 归一成 { hex, alpha } */
function parseRgba(text) {
  const m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([0-9.]+)\s*\)$/.exec(text);
  if (!m) return null;
  return {
    hex: rgbToHex(Number(m[1]), Number(m[2]), Number(m[3])),
    alpha: Number(m[4]),
    rgb: [Number(m[1]), Number(m[2]), Number(m[3])],
  };
}

const isHexLiteral = (v) => /^#[0-9a-f]{3}$|^#[0-9a-f]{6}$/i.test(v);
const isRgbaLiteral = (v) => /^rgba?\([0-9.,\s]+\)$/i.test(v);
const normHex = (hex) => {
  const rgb = hexToRgb(hex);
  return rgbToHex(rgb[0], rgb[1], rgb[2]);
};

/* ---------- 色相分族 ---------- */
function familyOf(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2 / 255;
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
    if (h < 0) h += 360;
  }
  /* 中性色看「彩度绝对值」而不是 HSL 饱和度：
     HSL 饱和度在极暗色上会虚高（#0a0d14 算出 33%），
     但那些其实是同一条暗面色阶，必须归到同一个族。 */
  if (d <= 16) {
    if (l > 0.92) return 'snow';
    if (l <= 0.34) return 'shade';
    return 'mist';
  }
  if (h < 12 || h >= 345) return 'crimson';
  if (h < 30) return 'ember';
  if (h < 50) return 'flame';
  if (h < 72) return 'gold';
  if (h < 160) return 'jade';
  if (h < 190) return 'teal';
  if (h < 215) return 'azure';
  if (h < 255) return 'cobalt';
  if (h < 300) return 'violet';
  return 'magenta';
}

const lightness = (rgb) => {
  const max = Math.max(...rgb);
  const min = Math.min(...rgb);
  return (max + min) / 2 / 255;
};

/* ---------- 读取现状 ---------- */
const tokenSrc = fs.readFileSync(TOKENS, 'utf8');
const eol = tokenSrc.includes('\r\n') ? '\r\n' : '\n';

/* 静态定义 = tokens.css 里除自动段以外的定义（语义名） */
const staticDefs = new Map();
const legacyDefs = new Map();
{
  const withoutOld = tokenSrc.includes(OLD_BEGIN)
    ? tokenSrc.slice(0, tokenSrc.indexOf(OLD_BEGIN)) + tokenSrc.slice(tokenSrc.indexOf(OLD_END) + OLD_END.length)
    : tokenSrc;
  for (const m of withoutOld.matchAll(/(--[a-zA-Z0-9-]+)\s*:\s*([^;{}]+);/g)) {
    staticDefs.set(m[1], m[2].trim());
  }
  if (tokenSrc.includes(OLD_BEGIN)) {
    const block = tokenSrc.slice(tokenSrc.indexOf(OLD_BEGIN), tokenSrc.indexOf(OLD_END));
    for (const m of block.matchAll(/(--[a-zA-Z0-9-]+)\s*:\s*([^;{}]+);/g)) {
      legacyDefs.set(m[1], m[2].trim());
    }
  }
}

/* 值 → 已有令牌名（优先语义名） */
const valueToName = new Map();
const addCandidate = (name, value) => {
  const v = value.trim();
  if (isHexLiteral(v)) {
    const key = 'hex:' + normHex(v);
    const rank = CORE.includes(name) ? 0 : 1;
    const cur = valueToName.get(key);
    if (!cur || rank < cur.rank) valueToName.set(key, { name, rank });
  } else if (isRgbaLiteral(v)) {
    const p = parseRgba(v);
    if (!p) return;
    const key = 'rgba:' + p.hex + ':' + p.alpha;
    const rank = CORE.includes(name) ? 0 : 1;
    const cur = valueToName.get(key);
    if (!cur || rank < cur.rank) valueToName.set(key, { name, rank });
  }
};
for (const [name, value] of staticDefs) addCandidate(name, value);
for (const [name, value] of legacyDefs) addCandidate(name, value);

/* ---------- 扫描使用点 ---------- */
const files = walk(SRC);
const rgbaRe = /rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([0-9.]+)\s*\)/g;
const hexRe = /#[0-9a-fA-F]{3,8}\b/g;

const literalUse = new Map();  // 归一化键 → { kind, value, hex, alpha, count }
const bump = (key, info) => {
  const cur = literalUse.get(key);
  if (cur) cur.count += 1;
  else literalUse.set(key, { ...info, count: 1 });
};

for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');
  for (const m of src.matchAll(rgbaRe)) {
    const alpha = Number(m[4]);
    const hex = rgbToHex(Number(m[1]), Number(m[2]), Number(m[3]));
    bump('rgba:' + hex + ':' + alpha, { kind: 'rgba', hex, alpha, literal: m[0] });
  }
  for (const m of src.matchAll(hexRe)) {
    const hex = normHex(m[0]);
    bump('hex:' + hex, { kind: 'hex', hex, alpha: 1, literal: m[0] });
  }
}

/* ---------- 旧 --pal-* 也并进色阶 ---------- */
const palDefs = new Map();
for (const [name, value] of legacyDefs) {
  if (name.startsWith('--pal-') && isHexLiteral(value.trim())) {
    palDefs.set(name, normHex(value.trim()));
  }
}

/* ---------- 建色阶：族 → 色调号 ---------- */
/* 参与排号的所有基色：使用点里的基色 + 旧 --pal-* 的基色 */
const baseSet = new Set();
for (const info of literalUse.values()) baseSet.add(info.hex);
for (const hex of palDefs.values()) baseSet.add(hex);

const bases = [...baseSet].map((hex) => {
  const rgb = hexToRgb(hex);
  return { hex, rgb, family: familyOf(rgb[0], rgb[1], rgb[2]), l: lightness(rgb) };
});
bases.sort((a, b) => (a.l - b.l) || a.family.localeCompare(b.family) || a.hex.localeCompare(b.hex));

const toneOf = new Map();      // hex → tone 号
{
  /* 族内按明度从深到浅排号：10, 20, 30 …（tone 越大越亮）。
     号是「位次」不是明度值，所以同一族里颜色多也不会互相撞号。 */
  const byFamily = new Map();
  for (const base of bases) {
    if (!byFamily.has(base.family)) byFamily.set(base.family, []);
    byFamily.get(base.family).push(base);
  }
  for (const list of byFamily.values()) {
    list.sort((a, b) => (a.l - b.l) || a.hex.localeCompare(b.hex));
    list.forEach((base, i) => toneOf.set(base.hex, (i + 1) * 10));
  }
}

const toneToken = (hex) => {
  const rgb = hexToRgb(hex);
  const family = familyOf(rgb[0], rgb[1], rgb[2]);
  return '--' + family + '-' + toneOf.get(hex);
};
const alphaToken = (hex, alpha) => {
  const digits = String(Math.round(alpha * 1000)).padStart(3, '0');
  return toneToken(hex) + '-' + digits;
};

/* ---------- 逐个使用点定名 ---------- */
const literalToToken = new Map();
const newSolid = new Map();   // token → hex
const newAlpha = new Map();   // token → { hex, alpha }

for (const info of literalUse.values()) {
  const key = info.kind === 'hex' ? 'hex:' + info.hex : 'rgba:' + info.hex + ':' + info.alpha;
  const hit = valueToName.get(key);
  if (hit) {
    literalToToken.set(key, hit.name);
    continue;
  }
  if (info.kind === 'hex') {
    const token = toneToken(info.hex);
    literalToToken.set(key, token);
    newSolid.set(token, info.hex);
  } else {
    const token = alphaToken(info.hex, info.alpha);
    literalToToken.set(key, token);
    newAlpha.set(token, { hex: info.hex, alpha: info.alpha });
  }
}

/* 旧 --pal-* → 新色阶实色 */
const palToToken = new Map();
for (const [name, hex] of palDefs) {
  const token = toneToken(hex);
  palToToken.set(name, token);
  newSolid.set(token, hex);
  literalToToken.set('hex:' + hex, token);
}

/* ---------- 统计 ---------- */
const stat = { files: files.length, literals: literalUse.size, solid: newSolid.size, alpha: newAlpha.size, pal: palDefs.size };
console.log('扫描：CSS 文件', stat.files, '· 不同字面量', stat.literals, '· 旧 --pal-*', stat.pal);
console.log('生成令牌：实色', stat.solid, '· 透明档', stat.alpha);
console.log('样例：', [...newSolid.entries()].slice(0, 6).map(([t, h]) => t + '=' + h).join(' '));
console.log('样例：', [...newAlpha.entries()].slice(0, 6).map(([t, i]) => t + '=rgba(' + i.hex + ',' + i.alpha + ')').join(' '));

/* ---------- 改写 CSS ---------- */
const changed = [];
for (const file of files) {
  let src = fs.readFileSync(file, 'utf8');
  const before = src;
  src = src.replace(rgbaRe, (all, r, g, b, a) => {
    const hex = rgbToHex(Number(r), Number(g), Number(b));
    const token = literalToToken.get('rgba:' + hex + ':' + Number(a));
    return token ? 'var(' + token + ')' : all;
  });
  src = src.replace(hexRe, (all) => {
    const token = literalToToken.get('hex:' + normHex(all));
    return token ? 'var(' + token + ')' : all;
  });
  for (const [pal, token] of palToToken) {
    src = src.split('var(' + pal + ')').join('var(' + token + ')');
  }
  if (src !== before) {
    if (!DRY) fs.writeFileSync(file, src, 'utf8');
    changed.push(path.relative(ROOT, file).replace(/\\/g, '/'));
  }
}

/* ---------- tokens.css：老自动段转静态 + 新自动段 ---------- */
let tokens = tokenSrc;
if (tokens.includes(OLD_BEGIN)) {
  const head = tokens.slice(0, tokens.indexOf(OLD_BEGIN));
  const tail = tokens.slice(tokens.indexOf(OLD_END) + OLD_END.length);
  const legacyLines = [];
  for (const [name, value] of legacyDefs) {
    if (name.startsWith('--pal-')) continue;
    legacyLines.push('  ' + name + ': ' + value + ';');
  }
  const block =
    head.trimEnd() + eol + eol +
    '/* ===== 既有色阶：七族叠加 + 语义色 =====' + eol +
    '   2026-12-10 由旧自动段转为人维护：色值与旧自动段逐条一致，' + eol +
    '   只是把「遗留调色板 --pal-*」折进了新色阶，避免两套命名并存。 */' + eol +
    ':root {' + eol + legacyLines.join(eol) + eol + '}' + eol + eol +
    tail.replace(/^\s+/, '');
  tokens = block;
}

/* 新自动段 */
const toneLines = [];
const solidTokens = [...newSolid.entries()].sort((a, b) => a[0].localeCompare(b[0]));
for (const [token, hex] of solidTokens) {
  const rgb = hexToRgb(hex);
  const family = familyOf(rgb[0], rgb[1], rgb[2]);
  toneLines.push('  ' + token + ': ' + hex + '; /* ' + family + ' 族 · 实色 */');
}
const alphaTokens = [...newAlpha.entries()].sort((a, b) => a[0].localeCompare(b[0]));
for (const [token, info] of alphaTokens) {
  const rgb = hexToRgb(info.hex);
  const family = familyOf(rgb[0], rgb[1], rgb[2]);
  const alpha = info.alpha;
  toneLines.push(
    '  ' + token + ': rgba(' + rgb.join(', ') + ', ' + alpha + '); /* ' + family + ' 族 · ' + Math.round(alpha * 100) + '% */'
  );
}
const newBlock =
  NEW_BEGIN + eol + eol + ':root {' + eol + toneLines.join(eol) + eol + '}' + eol + eol + NEW_END + eol;

if (tokens.includes(NEW_BEGIN)) {
  tokens = tokens.slice(0, tokens.indexOf(NEW_BEGIN)) + newBlock + tokens.slice(tokens.indexOf(NEW_END) + NEW_END.length + 1);
} else {
  tokens = tokens.trimEnd() + eol + eol + newBlock;
}
if (!DRY) fs.writeFileSync(TOKENS, tokens, 'utf8');

console.log('改写文件：', changed.join(', ') || '(无)');
console.log('tokens.css 已更新色阶自动段，共', toneLines.length, '条令牌');
