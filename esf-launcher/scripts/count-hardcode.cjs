#!/usr/bin/env node
/** 统计前端源码里写死的字号 / 颜色数量（HEAD vs 工作区）。区分「令牌定义」与「使用点」。 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const SRC = 'esf-launcher/src';
const TOKEN_FILES = new Set([SRC + '/styles/tokens.css']);

function listFiles() {
  // 文件集要含未跟踪的新文件（Overlay.jsx / primitives-extra.css 等），
  // 否则使用点统计会漏算——2026-12-09 核对时正是因此少算 2 处 rgba。
  const tracked = execFileSync('git', ['ls-files', SRC], { cwd: ROOT, encoding: 'utf8' });
  const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard', SRC], { cwd: ROOT, encoding: 'utf8' });
  return (tracked + '\n' + untracked)
    .split('\n').map((s) => s.trim()).filter(Boolean)
    .filter((f) => /\.(css|jsx|js)$/.test(f));
}
function contentOf(file, mode) {
  if (mode === 'head') {
    try {
      return execFileSync('git', ['show', 'HEAD:' + file], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    } catch { return ''; }
  }
  try { return fs.readFileSync(path.join(ROOT, file), 'utf8'); } catch { return ''; }
}
function scan(mode, skipTokens) {
  const res = { fontSize: 0, hex: 0, rgba: 0, sizes: new Map() };
  for (const file of listFiles()) {
    if (skipTokens && TOKEN_FILES.has(file)) continue;
    const src = contentOf(file, mode);
    const fsMatches = src.match(/font-size:\s*(\d+(?:\.\d+)?)px/g) || [];
    res.fontSize += fsMatches.length;
    for (const m of fsMatches) {
      const v = parseFloat(m.replace(/[^0-9.]/g, ''));
      res.sizes.set(v, (res.sizes.get(v) || 0) + 1);
    }
    res.hex += (src.match(/#[0-9a-fA-F]{3,8}\b/g) || []).length;
    res.rgba += (src.match(/rgba\([^)]*\)/g) || []).length;
  }
  return res;
}
const fmt = (r) => ({
  fontSize: r.fontSize,
  hex: r.hex,
  rgba: r.rgba,
  distinctWrittenSizes: r.sizes.size,
  sizeList: [...r.sizes.entries()].sort((a, b) => a[0] - b[0]).map(([v, n]) => v + 'px x' + n),
});
const out = {
  all: { head: fmt(scan('head', false)), work: fmt(scan('work', false)) },
  usageOnly: { head: fmt(scan('head', true)), work: fmt(scan('work', true)) },
};
// tokens.css 里定义的令牌条数
const tok = contentOf(SRC + '/styles/tokens.css', 'work');
out.tokenDefinitions = (tok.match(/^\s*--[a-z0-9-]+:\s*[^;]+;/gim) || []).length;
out.tokenFileLines = tok.split('\n').length;
console.log(JSON.stringify(out, null, 1));
