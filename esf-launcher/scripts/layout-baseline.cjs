#!/usr/bin/env node
/**
 * 版面基线：逐页记录关键容器位置（rail / 主内容 / 成员栏 / 页面根），±2px 容差。
 * 用法：node scripts/layout-baseline.cjs [--update]
 * 需要先启动带 --remote-debugging-port=9333 的 Electron（审核版或 dev）。
 * 只比结构，不比文字和数字，避免在线人数、金币等动态内容造成误报。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');

const PORT = Number(process.env.CDP_PORT || 9333);
const BASELINE = path.join(__dirname, 'layout-baseline.json');
const UPDATE = process.argv.includes('--update');
const SIZES = [
  [1366, 768],
  [1180, 780],
];
const PAGES = ['大厅', '排位', '约战', '服务器', '资源库', '频道', '私聊'];

const get = (urlPath) =>
  new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port: PORT, path: urlPath }, (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => resolve(JSON.parse(body)));
      })
      .on('error', reject);
  });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const targets = await get('/json');
  const page = targets.find((item) => item.type === 'page');
  if (!page) throw new Error('没有可用的页面目标');

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg.result);
      pending.delete(msg.id);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const id = ++seq;
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    return result?.result?.value;
  };

  const snapshot = {};
  for (const [width, height] of SIZES) {
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    // 改完视口后，界面要过一轮 resize 才按新宽度重排（实测 0.5~1.5s 不定，
    // 媒体查询先匹配、栅格列宽后到）。这里等到布局落定再量，避免量到上一档的值。
    await sleep(1500);
    const key = `${width}x${height}`;
    snapshot[key] = {};
    for (const label of PAGES) {
      await evaluate(`
        (() => {
          const tiles = [...document.querySelectorAll('.game-tile--tool')];
          const tile = tiles.find((el) => {
            const small = el.querySelector('small')?.textContent?.trim();
            const b = el.querySelector('b')?.textContent?.trim();
            return small === ${JSON.stringify(label)} || b === ${JSON.stringify(label)};
          });
          tile?.click();
          return Boolean(tile);
        })()
      `);
      await sleep(900);
      snapshot[key][label] = await evaluate(`
        (() => {
          const pick = (selector) => {
            const el = document.querySelector(selector);
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
          };
          return {
            rail: pick('.game-rail'),
            content: pick('.workspace'),
            members: pick('.rail--members'),
            page: [window.innerWidth, window.innerHeight],
          };
        })()
      `);
    }
  }
  ws.close();

  if (UPDATE) {
    fs.writeFileSync(BASELINE, JSON.stringify({ capturedAt: new Date().toISOString(), sizes: snapshot }, null, 1) + '\n');
    console.log('layout baseline updated:', Object.keys(snapshot).join(', '));
    return;
  }

  if (!fs.existsSync(BASELINE)) {
    console.error('没有基线，先跑 --update');
    process.exit(1);
  }
  const base = JSON.parse(fs.readFileSync(BASELINE, 'utf8')).sizes;
  const problems = [];
  for (const size of Object.keys(snapshot)) {
    for (const label of PAGES) {
      const want = base[size]?.[label];
      const got = snapshot[size][label];
      if (!want) {
        problems.push(`${size}/${label}: 基线缺少该页`);
        continue;
      }
      for (const part of ['rail', 'content', 'members', 'page']) {
        const a = want[part];
        const b = got[part];
        if (!a || !b) {
          if (Boolean(a) !== Boolean(b)) problems.push(`${size}/${label}.${part}: ${a ? '消失' : '出现'}`);
          continue;
        }
        const diff = a.map((value, index) => Math.abs(value - b[index]));
        if (Math.max(...diff) > 2) {
          problems.push(`${size}/${label}.${part}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`);
        }
      }
    }
  }
  if (problems.length) {
    console.error('版面基线不一致：');
    for (const line of problems) console.error(' -', line);
    process.exit(1);
  }
  console.log('版面基线一致：', Object.keys(snapshot).join(', '));
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
