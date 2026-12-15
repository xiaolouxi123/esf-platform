/**
 * 已停用（2026-12-15）：保留为兼容入口，只转发到 scripts/build-review.mjs。
 *
 * 用户硬约束：全机只保留一份审核版（%USERPROFILE%\ESF审核版\ESF平台-审核版），
 * package.json 的 review:build 原地覆盖复用；不得再按提交号/时间戳新建副本。
 * 如旧文档/脚本还在调用本文件，行为与 npm run review:build 一致。
 */
const { spawnSync } = require('node:child_process');
const path = require('node:path');

console.log('build-review-local.cjs 已停用，转发到唯一入口 scripts/build-review.mjs（原地覆盖同一份审核版）');
const run = spawnSync(process.execPath, [path.join(__dirname, 'build-review.mjs')], {
  stdio: 'inherit',
  cwd: path.resolve(__dirname, '..'),
});
if (run.error) throw run.error;
process.exit(run.status === null ? 1 : run.status);
