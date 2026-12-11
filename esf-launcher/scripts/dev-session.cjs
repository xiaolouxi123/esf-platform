#!/usr/bin/env node
/**
 * 起一个「已登录」的本地 Electron 实例，供版面 / 溢出 / 焦点守门脚本连 CDP。
 * 连的是本地后端 127.0.0.1:3000（--test-profile 默认就指这里）。
 *
 * 用法：node scripts/dev-session.cjs --port=9333 --slot=chk [--api-base=http://127.0.0.1:3020]
 * 起来后打印 {"ready":true}，按 Ctrl+C 结束。
 *
 * 演示账号凭据从环境变量读（ESF_TEST_USER / ESF_TEST_PASS），仓库里不存口令明文。
 */
const http = require('http');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { readCredentials } = require('./credentials.cjs');

function argValue(name, fallback = '') {
  const prefix = `--${name}=`;
  const hit = process.argv.find((item) => String(item).startsWith(prefix));
  return hit ? String(hit).slice(prefix.length).trim() : fallback;
}

const PORT = Number(argValue('port', '9333')) || 9333;
const SLOT = argValue('slot', 'chk');
const { user: USER, pass: PASS } = readCredentials({ user: argValue('user', '') });
/* 可选：把实例指向别的本地 API（演示库副本等） */
const API_BASE = argValue('api-base', '');
const ROOT = path.resolve(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getJson(p) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: PORT, path: p }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

(async () => {
  const exe = path.join(ROOT, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
  const child = spawn(exe, ['.', '--test-profile', `--instance=${SLOT}`, `--remote-debugging-port=${PORT}`, ...(API_BASE ? [`--api-base=${API_BASE}`] : [])], {
    cwd: ROOT, stdio: 'ignore', windowsHide: true,
  });
  const stop = () => { try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {} };
  process.on('SIGINT', () => { stop(); process.exit(0); });
  process.on('SIGTERM', () => { stop(); process.exit(0); });

  let target = null;
  for (let i = 0; i < 100 && !target; i += 1) {
    await sleep(400);
    try {
      const list = await getJson('/json');
      target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    } catch { /* 还没起来 */ }
  }
  if (!target) { stop(); throw new Error('等 CDP page target 超时'); }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  const send = (method, params = {}) => new Promise((res) => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params })); });
  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    return r.result?.result?.value;
  };

  await send('Runtime.enable');
  for (let i = 0; i < 80; i += 1) {
    if (await evaluate("Boolean(document.querySelector('.auth-card input, .game-rail'))")) break;
    await sleep(400);
  }
  const hasAuth = await evaluate("Boolean(document.querySelector('.auth-card input'))");
  if (hasAuth) {
    await evaluate(`(() => {
      const inputs = document.querySelectorAll('.auth-card input');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const put = (el, v) => { setter.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
      put(inputs[0], ${JSON.stringify(USER)});
      put(inputs[1], ${JSON.stringify(PASS)});
      const b = document.querySelector('.auth-card button[type=submit]');
      if (b) b.click();
      return true;
    })()`);
    for (let i = 0; i < 60; i += 1) {
      if (await evaluate("Boolean(document.querySelector('.game-rail'))")) break;
      await sleep(500);
    }
  }
  console.log(JSON.stringify({ ready: true, port: PORT, loggedIn: await evaluate("Boolean(document.querySelector('.game-rail'))") }));
  await new Promise(() => {});
})().catch((err) => {
  console.error('dev-session 失败：', err && err.message);
  process.exit(1);
});
