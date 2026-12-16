'use strict';

// m10156：后端的业务拒绝（排位锁场/约战锁场）必须原样显示原因，
// 不能再被 STATUS/CODE 通用表覆盖回「操作没成功」；同时技术异常仍走统一分类。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs');

const errorUrl = pathToFileURL(path.join(__dirname, '..', 'src', 'lib', 'errorText.js')).href;

test('中文业务原因保留原文，优先于通用 BAD_REQUEST/409 表', async () => {
  const { errorText } = await import(errorUrl);
  const cases = [
    { code: 'BAD_REQUEST', status: 400, message: '该服务器正在进行约战，只有参赛玩家或观战者可以进入' },
    { code: 'CONFLICT', status: 409, message: '该服务器正在进行排位赛，只有本场参赛玩家可以进入' },
    { code: 'RANKED_LOCKED', message: '观战席与排队都已满，等这一场结束再来' },
  ];
  for (const err of cases) assert.equal(errorText(err), err.message);
});

test('技术性错误仍走分类表，不能把数据库英文串或网络壳层文案当业务提示', async () => {
  const { errorText } = await import(errorUrl);
  assert.equal(errorText({ code: 'BAD_REQUEST', message: 'ER_CANT_AGGREGATE_2COLLATIONS' }), '提交的内容不合法，请检查后重试');
  assert.equal(errorText({ code: 'INTERNAL_ERROR', status: 500, message: '服务器内部错误' }), '平台服务暂时不可用，请稍后再试');
  assert.equal(errorText({ code: 'NETWORK_ERROR', message: '网络错误：fetch failed' }), '连不上平台服务器，请检查网络后重试');
  assert.equal(errorText(new TypeError('Cannot read properties of undefined')), '操作没成功，请稍后再试');
  assert.equal(errorText({ code: 'HTTP_500', message: '平台服务返回异常（HTTP 500）' }), '平台服务暂时不可用，请稍后再试');
});

test('IPC 保留 HTTP status；ranked 路由不再把技术异常伪装成 400 校验失败', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.cjs'), 'utf8');
  const preload = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
  const route = fs.readFileSync(path.join(__dirname, '..', '..', 'server', 'src', 'routes', 'ranked.js'), 'utf8');
  assert.match(main, /Number\.isInteger\(err\.status\) \? \{ status: err\.status \}/);
  assert.match(preload, /const error = \{[\s\S]*?message: \(res && res\.message\)/);
  assert.match(preload, /if \(Number\.isInteger\(res && res\.status\)\) error\.status = res\.status/);
  assert.match(preload, /throw error;/);
  assert.doesNotMatch(preload, /throw error;\s*\n\s*\}\s*\n  return res\.data;[\s\S]*new Error/);
  assert.match(route, /if \(err\.status\) return next\(err\);/);
  assert.match(route, /return next\(err\);/);
});
