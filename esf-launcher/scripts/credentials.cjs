'use strict';
/**
 * 本地演示账号凭据：只从环境变量读，缺了就报错退出。
 *
 * 2026-12-11：仓库里不再保存任何口令明文（用户 2026-12-09 决定：
 * 不记录、不复述任何密码明文）。五个本地脚本
 * （dev-session / local-capture / capture-focus / capture-hero-assets / dragon-check）
 * 与守门脚本 check-tag-align 统一从这里取：
 *
 *   PowerShell:
 *     $env:ESF_TEST_USER = '<本地演示账号>'
 *     $env:ESF_TEST_PASS = '<本地演示账号口令>'
 *
 * 账号名可以用 --user= 覆盖（账号名不算机密）；口令只认环境变量，
 * 不接受命令行参数，免得留在进程参数里被人看见。
 */
function readCredentials(options = {}) {
  const user = String(options.user || process.env.ESF_TEST_USER || '').trim();
  const pass = String(process.env.ESF_TEST_PASS || '').trim();
  const missing = [];
  if (!user) missing.push('ESF_TEST_USER');
  if (!pass) missing.push('ESF_TEST_PASS');
  if (missing.length) {
    console.error(
      '[credentials] 缺少环境变量 ' + missing.join(' / ') +
      '：本地演示账号凭据不写进仓库，请先设置再运行。'
    );
    process.exit(1);
  }
  return { user, pass };
}

module.exports = { readCredentials };
