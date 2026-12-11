#!/usr/bin/env node
/**
 * 聚焦态对比截图：打开设置抽屉并聚焦第一个输入框，拍下聚焦态。
 * 用途：验证「输入框琥珀黄光高亮」已换成克制的聚焦环。
 * 用法：node scripts/capture-focus.cjs --out=shots/local/focus/after.png --size=1320x900 --slot=f1 --port=9350
 *
 * 演示账号凭据从环境变量读（ESF_TEST_USER / ESF_TEST_PASS），仓库里不存口令明文。
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { readCredentials } = require('./credentials.cjs');

function argValue(name, fallback = '') {
  const prefix = `--${name}=`;
  const hit = process.argv.find((item) => String(item).startsWith(prefix));
  return hit ? String(hit).slice(prefix.length).trim() : fallback;
}

const OUT = argValue('out', 'shots/local/focus/after.png');
const SLOT = argValue('slot', 'f1');
const PORT = Number(argValue('port', '9350')) || 9350;
const { user: USER, pass: PASS } = readCredentials({ user: argValue('user', '') });
const [W, H] = argValue('size', '1320x900').split('x').map(Number);
const ROOT = path.resolve(__dirname, '..');
const OUT_FILE = path.isAbsolute(OUT) ? OUT : path.join(ROOT, OUT);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const getJson = (p) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port: PORT, path: p }, (res) => {
    let body = '';
    res.on('data', (c) => { body += c; });
    res.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
  }).on('error', reject);
});

(async () => {
  const exe = path.join(ROOT, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
  const child = spawn(exe, ['.', '--test-profile', `--instance=${SLOT}`, `--remote-debugging-port=${PORT}`], { cwd: ROOT, stdio: 'ignore', windowsHide: true });
  const stop = () => { try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {} };
  try {
    let target = null;
    for (let i = 0; i < 120 && !target; i += 1) {
      await sleep(400);
      try {
        const list = await getJson('/json');
        target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      } catch {}
    }
    if (!target) throw new Error('等 CDP page target 超时');
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0;
    const pending = new Map();
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
    const send = (method, params = {}) => new Promise((res) => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params })); });
    const evaluate = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300));
      return r.result?.result?.value;
    };
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });

    for (let i = 0; i < 90; i += 1) {
      if (await evaluate("Boolean(document.querySelector('.auth-card input, .game-rail'))")) break;
      await sleep(400);
    }
    if (await evaluate("Boolean(document.querySelector('.auth-card input'))")) {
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
    await sleep(1500);
    // 打开设置（顶栏最后一个导航项）
    await evaluate("(() => { const el = document.querySelectorAll('.nav-item')[6]; if (el) el.click(); return Boolean(el); })()");
    await sleep(2200);
    // 聚焦抽屉里的第一个文本输入框
    const focused = await evaluate(`(() => {
      const inputs = [...document.querySelectorAll('.drawer input[type=text], .drawer input:not([type]), .drawer-body input')];
      const el = inputs[0];
      if (!el) return 'no-input';
      el.focus();
      const cs = getComputedStyle(el);
      return { tag: el.tagName, cls: String(el.className).slice(0, 60), outline: cs.outline, boxShadow: cs.boxShadow, borderColor: cs.borderColor };
    })()`);
    await sleep(700);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
    fs.writeFileSync(OUT_FILE, Buffer.from(shot.result.data, 'base64'));
    console.log(JSON.stringify({ ok: true, out: OUT_FILE, focused }));
    ws.close();
  } finally {
    stop();
  }
})().catch((err) => { console.error('capture-focus 失败：', err && err.message); process.exit(1); });
