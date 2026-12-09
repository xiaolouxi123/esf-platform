#!/usr/bin/env node
'use strict';

/**
 * 文档控制字符扫描（CI 与发版前跑）。
 *   node scripts/check-control-chars.cjs [目录或文件...]
 *
 * 背景：2026-11-09 提交 b978bba 里的若干 Windows 路径被写成了单个控制字节
 * （\b -> 0x08、\a -> 0x07、\f -> 0x0C），因为内容经过 shell/PowerShell 文本管道，
 * 转义序列被解释掉了。后果是路径里的字母消失、文档渲染出错、grep 搜不到标识符。
 *
 * 本脚本扫描 markdown 文档里所有 C0 控制字节（0x00-0x1F），允许的只有
 * 制表符 0x09、换行 0x0A、回车 0x0D；另外把 DEL 0x7F 一并视为异常。
 * 命中任何一处都 exit 1。
 *
 * 默认扫描 docs/ 下全部 *.md 以及仓库根目录的 *.md；
 * 也可以显式传目录或文件路径覆盖默认范围。
 */

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');

const ALLOWED = new Set([0x09, 0x0a, 0x0d]);
const TAB = 0x09;
const LF = 0x0a;

function listMarkdown(dir) {
  const out = [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    console.error(`[FAIL] 无法读取目录 ${dir}: ${err.message}`);
    process.exit(1);
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      out.push(...listMarkdown(full));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      out.push(full);
    }
  }
  return out;
}

function collectTargets(argv) {
  if (argv.length === 0) {
    const docsDir = path.join(root, 'docs');
    const targets = fs.existsSync(docsDir) ? listMarkdown(docsDir) : [];
    for (const name of fs.readdirSync(root)) {
      const full = path.join(root, name);
      if (fs.statSync(full).isFile() && name.toLowerCase().endsWith('.md')) targets.push(full);
    }
    return targets.sort();
  }
  const targets = [];
  for (const arg of argv) {
    const full = path.resolve(root, arg);
    if (!fs.existsSync(full)) {
      console.error(`[FAIL] 路径不存在: ${full}`);
      process.exit(1);
    }
    if (fs.statSync(full).isDirectory()) targets.push(...listMarkdown(full));
    else targets.push(full);
  }
  return targets.sort();
}

function scanFile(file) {
  const buf = fs.readFileSync(file);
  const hits = [];
  let line = 1;
  for (let i = 0; i < buf.length; i++) {
    const byte = buf[i];
    if (byte === LF) line++;
    if (byte === TAB) continue;
    if (byte === 0x7f || (byte < 0x20 && !ALLOWED.has(byte))) {
      hits.push({ offset: i, byte, line });
    }
  }
  return hits;
}

const targets = collectTargets(process.argv.slice(2));
let total = 0;

for (const file of targets) {
  const hits = scanFile(file);
  if (hits.length === 0) continue;
  const rel = path.relative(root, file).replace(/\\/g, '/');
  for (const hit of hits) {
    total++;
    console.log(
      `[FAIL] ${rel} 0x${hit.byte.toString(16).toUpperCase().padStart(2, '0')} ` +
      `@offset ${hit.offset} (第 ${hit.line} 行) — ` +
      '控制字符通常来自 shell 转义被解释，修法是补回 "\\" + 字母，不要直接删字节'
    );
  }
}

if (total === 0) {
  console.log(`[PASS] 文档控制字符扫描通过（${targets.length} 个 markdown 文件，0 处异常）`);
  process.exit(0);
}

console.error(`[FAIL] 文档控制字符扫描发现 ${total} 处异常`);
process.exit(1);
