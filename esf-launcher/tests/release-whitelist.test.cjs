'use strict';

// 0.6.70 回归：启动依赖 game-window-probe.cjs 未进 release 白名单，安装包缺文件。
// 这里锁定发布清单 + 发版前 git 跟踪守卫，防止同一个问题再从提交层漏掉。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repo = path.resolve(__dirname, '../..');
const release = fs.readFileSync(path.join(repo, 'scripts/release.ps1'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(repo, 'esf-launcher/package.json'), 'utf8'));

function releaseFilesArray(text) {
  const start = text.indexOf('$files = @(');
  const end = text.indexOf(')', start);
  assert.ok(start >= 0 && end > start, 'release.ps1 缺 $files 白名单');
  return text.slice(start, end);
}

test('release 白名单包含 game-window-probe.cjs，且安装包 files 同样包含它', () => {
  assert.match(releaseFilesArray(release), /'esf-launcher\/game-window-probe\.cjs'/);
  assert.ok(pkg.build.files.includes('game-window-probe.cjs'));
});

test('发版前会验证 main.cjs / game-window-probe.cjs 已在 git index，缺文件会 throw', () => {
  assert.match(release, /\$requiredTracked\s*=\s*@\([^\n]*'esf-launcher\/main\.cjs'[^\n]*'esf-launcher\/game-window-probe\.cjs'/);
  assert.match(release, /git ls-files --error-unmatch -- \$need/);
  assert.match(release, /release blocked: required file is not staged/);
  assert.match(release, /release blocked: required file is missing/);
});
