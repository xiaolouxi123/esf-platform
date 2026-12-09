#!/usr/bin/env node
/**
 * 行尾归一：仓库工作区用 CRLF（core.autocrlf=true），
 * 编辑工具与脚本写出的文件有时是 LF 或混合行尾，这里统一回 CRLF。
 * 用法：node scripts/normalize-eol.cjs <文件...>
 */
'use strict';
const fs = require('fs');
const path = require('path');

const files = process.argv.slice(2);
if (!files.length) {
  console.error('用法：node scripts/normalize-eol.cjs <文件...>');
  process.exit(1);
}

for (const file of files) {
  const abs = path.resolve(file);
  if (!fs.existsSync(abs)) {
    console.log('skip (missing) ' + file);
    continue;
  }
  const src = fs.readFileSync(abs, 'utf8');
  const fixed = src.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
  if (fixed !== src) {
    fs.writeFileSync(abs, fixed, 'utf8');
    console.log('CRLF ' + file);
  } else {
    console.log('ok   ' + file);
  }
}
