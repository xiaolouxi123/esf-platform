#!/usr/bin/env node
/** 一次性迁移：把 errorText 的场景兜底文案统一成「结论 + 下一步」的统一句式。 */
'use strict';
const fs = require('fs');
const path = require('path');
const SRC = path.resolve(__dirname, '..', 'src');

const MAP = {
  '加载失败': '加载失败，请稍后再试',
  '保存失败': '保存失败，请稍后再试',
  '登记失败': '登记失败，请稍后再试',
  '验证失败': '验证没通过，请重新试一次',
  '操作失败': '操作没成功，请稍后再试',
  '操作失败，请重试': '操作没成功，请稍后再试',
  '登录失败': '登录没成功，请稍后再试',
  '注册失败': '注册没成功，请稍后再试',
  '修改失败': '修改没成功，请稍后再试',
  '开启失败': '开启没成功，请稍后再试',
  '关闭失败': '关闭没成功，请稍后再试',
  '发送失败': '发送失败，请稍后再试',
  '绑定失败': '绑定失败，请稍后再试',
  '导出失败': '导出失败，请稍后再试',
  '生成密钥失败': '生成密钥失败，请稍后再试',
  '读取已安装资源失败': '读取已安装资源失败，请稍后再试',
  '加载我的投稿失败': '加载我的投稿失败，请稍后再试',
  '约战数据刷新失败': '约战数据刷新失败，请稍后再试',
  '私聊加载失败': '私聊加载失败，请稍后再试',
  '会话加载失败': '会话加载失败，请稍后再试',
  '频道暂时不可用': '频道暂时不可用，请稍后再试',
  '再来一局失败，请稍后重试': '再来一局失败，请稍后再试',
  '检查更新失败': '检查更新失败，请稍后再试',
};

function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, acc);
    else if (/\.(jsx|js)$/.test(e.name)) acc.push(f);
  }
  return acc;
}

const touched = [];
for (const file of walk(SRC)) {
  const eol = fs.readFileSync(file, 'utf8').includes('\r\n') ? '\r\n' : '\n';
  const src = fs.readFileSync(file, 'utf8');
  const lines = src.split(/\r?\n/);
  let count = 0;
  const out = lines.map((line) => {
    if (!line.includes('errorText(')) return line;
    let next = line;
    for (const [from, to] of Object.entries(MAP)) {
      const needle = `'${from}'`;
      if (next.includes(needle)) {
        next = next.split(needle).join(`'${to}'`);
        count += 1;
      }
    }
    return next;
  });
  if (count > 0) {
    fs.writeFileSync(file, out.join(eol), 'utf8');
    touched.push(path.relative(SRC, file).replace(/\\/g, '/') + ' x' + count);
  }
}
console.log('统一句式：', touched.length);
touched.forEach((t) => console.log('  ' + t));
