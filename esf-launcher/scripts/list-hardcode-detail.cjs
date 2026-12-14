#!/usr/bin/env node
/**
 * 列出剩余写死色（#hex / rgba(...)）的逐处明细：文件:行号 + 字面量 + 该行代码 + 归类。
 * 与 scripts/count-hardcode.cjs 同一口径：文件集 = git ls-files + 未跟踪新文件，排除 tokens.css（令牌定义本身）。
 * 用法：node scripts/list-hardcode-detail.cjs         # 逐处明细
 *       node scripts/list-hardcode-detail.cjs --md   # 按文件汇总的 Markdown 表格
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const SRC = 'esf-launcher/src';
const TOKEN_FILES = new Set([SRC + '/styles/tokens.css']);
const MD = process.argv.includes('--md');

function listFiles() {
  const tracked = execFileSync('git', ['ls-files', SRC], { cwd: ROOT, encoding: 'utf8' });
  const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard', SRC], { cwd: ROOT, encoding: 'utf8' });
  return (tracked + '\n' + untracked)
    .split('\n').map((s) => s.trim()).filter(Boolean)
    .filter((f) => /[.](css|jsx|js)$/.test(f) && !TOKEN_FILES.has(f));
}

// 归类：为什么这处不能进设计令牌
function classify(file, line) {
  const code = line.replace(/\s+/g, ' ');
  if (/rankLadder[.]js$/.test(file)) return '数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画）';
  if (/ranks[.]js$/.test(file)) return '数据色：格斗等级默认配色（数据层 + 色值输入框）';
  if (/fillStyle|strokeStyle|createRadialGradient|createLinearGradient|shadowColor|globalAlpha/.test(code)) return 'canvas/WebGL 绘制色：不解析 CSS 变量';
  if (/DEFAULT_[A-Z_]*COLOR/.test(code)) return '头衔默认色常量：喂 <input type="color">，浏览器只接受真实 hex';
  if (/RankMedal[.]jsx$/.test(file)) return 'canvas 绘制色：龙珠球高光/描边/金属底';
  return '待判定';
}

const rows = [];
for (const file of listFiles()) {
  let src = '';
  try { src = fs.readFileSync(path.join(ROOT, file), 'utf8'); } catch { continue; }
  src.split(/\r?\n/).forEach((line, i) => {
    const hits = [];
    for (const m of line.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) hits.push(m[0]);
    for (const m of line.matchAll(/rgba\([^)]*\)/g)) hits.push(m[0]);
    for (const hit of hits) {
      rows.push({ file, line: i + 1, literal: hit, code: line.trim().slice(0, 140), reason: classify(file, line) });
    }
  });
}

const perFile = new Map();
for (const r of rows) perFile.set(r.file, (perFile.get(r.file) || 0) + 1);
const hexCount = rows.filter((r) => r.literal.charAt(0) === '#').length;
const rgbaCount = rows.length - hexCount;

if (MD) {
  console.log('| 文件 | 处数 | 归类 |');
  console.log('|---|---|---|');
  for (const entry of [...perFile.entries()].sort((a, b) => b[1] - a[1])) {
    const reason = (rows.find((r) => r.file === entry[0]) || {}).reason || '';
    console.log('| `' + entry[0] + '` | ' + entry[1] + ' | ' + reason + ' |');
  }
  console.log('');
  console.log('合计 ' + rows.length + ' 处（hex ' + hexCount + ' / rgba ' + rgbaCount + '）');
} else {
  for (const r of rows) console.log(r.file + ':' + r.line + '  ' + r.literal + '  | ' + r.reason + ' | ' + r.code);
  console.log('---');
  console.log('合计 ' + rows.length + ' 处（hex ' + hexCount + ' / rgba ' + rgbaCount + '）');
}
console.log(JSON.stringify({ total: rows.length, hex: hexCount, rgba: rgbaCount, perFile: Object.fromEntries(perFile) }, null, 1));