/**
 * 真实渲染截图（连本地后端 127.0.0.1:3000，不注入任何 mock）。
 *
 * 与 scripts/audit-capture.cjs 的区别：audit 用 mock preload + 假数据渲染同一份 dist，
 * 只能验版面；这个脚本跑的是真正的启动器（electron . --test-profile），走真实 IPC、
 * 真实 API、真实演示数据，截图可当验收证据。
 *
 * 用法：
 *   node scripts/local-capture.cjs --out=shots/local/before --size=1320x900
 *   node scripts/local-capture.cjs --out=shots/local/after --size=1180x780 --pages=lobby,ranked
 *   node scripts/local-capture.cjs --out=shots/local/after --pages=lobby,servers --api-base=http://127.0.0.1:3020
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

const OUT_DIR = argValue('out', 'shots/local');
const PAGES = (argValue('pages', '') || '').split(',').map((s) => s.trim()).filter(Boolean);
const [SIZE_W, SIZE_H] = argValue('size', '1320x900').split('x').map(Number);
const PORT = Number(argValue('port', '9333')) || 9333;
const { user: USER, pass: PASS } = readCredentials({ user: argValue('user', '') });
const PACKAGE_ROOT = path.resolve(__dirname, '..');
const OUT_ROOT = path.isAbsolute(OUT_DIR) ? OUT_DIR : path.join(PACKAGE_ROOT, OUT_DIR);
const SETTLE = Number(argValue('settle', '1100')) || 1100;

const SCENES = [
  { name: 'login', steps: [] },
  { name: 'lobby', steps: [] },
  { name: 'ranked', steps: [{ nth: [1, '.nav-item'] }] },
  { name: 'challenges', steps: [{ nth: [2, '.nav-item'] }] },
  { name: 'servers', steps: [{ nth: [3, '.nav-item'] }] },
  { name: 'assets', steps: [{ nth: [4, '.nav-item'] }] },
  { name: 'admin', steps: [{ nth: [5, '.nav-item'] }] },
  { name: 'settings', steps: [{ nth: [6, '.nav-item'] }] },
];

const METRICS = `
(() => {
  const round = (n) => Math.round(n);
  const rect = (el) => { const r = el.getBoundingClientRect(); return { x: round(r.left), y: round(r.top), w: round(r.width), h: round(r.height) }; };
  const sizes = new Map();
  let under11 = 0;
  let textNodes = 0;
  for (const el of document.querySelectorAll('body *')) {
    if (!el.offsetParent && el.tagName !== 'BODY') continue;
    const hasText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!hasText) continue;
    textNodes += 1;
    const px = Math.round(parseFloat(getComputedStyle(el).fontSize) * 10) / 10;
    sizes.set(px, (sizes.get(px) || 0) + 1);
    if (px < 11) under11 += 1;
  }
  const overlays = Array.from(document.querySelectorAll('[role="dialog"], .sheet, .modal, [class*="modal"], [class*="drawer"], [class*="backdrop"], .toast'))
    .filter((el) => el.offsetParent !== null)
    .slice(0, 14)
    .map((el) => ({ cls: String(el.className).slice(0, 80), role: el.getAttribute('role') || '', rect: rect(el) }));
  const doc = document.documentElement;
  return {
    viewport: { w: innerWidth, h: innerHeight },
    doc: { scrollW: doc.scrollWidth, scrollH: doc.scrollHeight, overflowX: doc.scrollWidth > innerWidth },
    text: {
      elements: textNodes,
      under11px: under11,
      under11Ratio: textNodes ? Math.round((under11 / textNodes) * 1000) / 100 : 0,
      distinctSizes: sizes.size,
      sizes: Array.from(sizes.entries()).sort((a, b) => a[0] - b[0]).map(([px, n]) => px + 'px x' + n),
    },
    overlays,
    active: document.querySelector('.nav-item.is-active')?.textContent?.trim() || null,
  };
})()
`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function getJson(urlPath) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: PORT, path: urlPath }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

async function waitForPageTarget(timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    try {
      const targets = await getJson('/json');
      const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch (e) { last = e; }
    await sleep(400);
  }
  throw new Error('等 CDP page target 超时: ' + (last ? last.message : 'no response'));
}

async function main() {
  const electronBin = path.join(PACKAGE_ROOT, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
  const SLOT = argValue('slot', '');
  const API_BASE = argValue('api-base', '');
  const args = ['.', '--test-profile', ...(SLOT ? [`--instance=${SLOT}`] : []), `--remote-debugging-port=${PORT}`, ...(API_BASE ? [`--api-base=${API_BASE}`] : [])];
  const child = spawn(electronBin, args, { cwd: PACKAGE_ROOT, stdio: 'ignore', windowsHide: true });
  const pid = child.pid;
  const stop = () => { if (pid) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); };

  try {
    const target = await waitForPageTarget();
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let seq = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    };
    const send = (method, params = {}) => new Promise((resolve) => {
      const id = ++seq; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression) => {
      const out = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (out.result?.exceptionDetails) throw new Error(JSON.stringify(out.result.exceptionDetails).slice(0, 300));
      return out.result?.result?.value;
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: SIZE_W, height: SIZE_H, deviceScaleFactor: 1, mobile: false });

    // 等登录页或大厅出现
    let ready = false;
    const deadline = Date.now() + 40000;
    while (Date.now() < deadline) {
      const ok = await evaluate("Boolean(document.querySelector('.auth-shell, .auth-card, .center--lobby, .game-rail'))");
      if (ok) { ready = true; break; }
      await sleep(400);
    }
    if (!ready) throw new Error('渲染进程没出现登录页或大厅');
    await sleep(1200);

    const results = {};
    const hasAuth = await evaluate("Boolean(document.querySelector('.auth-card input'))");

    // 登录页先拍
    if (!PAGES.length || PAGES.includes('login')) {
      if (hasAuth) {
        const shot = await send('Page.captureScreenshot', { format: 'png' });
        fs.mkdirSync(OUT_ROOT, { recursive: true });
        const file = path.join(OUT_ROOT, 'login.png');
        fs.writeFileSync(file, Buffer.from(shot.result.data, 'base64'));
        results.login = { file, metrics: await evaluate(METRICS) };
      }
    }

    if (hasAuth) {
      const filled = await evaluate(`(() => {
        const inputs = document.querySelectorAll('.auth-card input');
        if (inputs.length < 2) return 'missing';
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        const put = (el, val) => { setter.call(el, val); el.dispatchEvent(new Event('input', { bubbles: true })); };
        put(inputs[0], ${JSON.stringify(USER)});
        put(inputs[1], ${JSON.stringify(PASS)});
        return 'ok';
      })()`);
      if (filled === 'ok') {
        await sleep(300);
        await evaluate("(() => { const b = document.querySelector('.auth-card button[type=submit]'); if (b) b.click(); return Boolean(b); })()");
        const okDeadline = Date.now() + 25000;
        while (Date.now() < okDeadline) {
          const inLobby = await evaluate("Boolean(document.querySelector('.game-rail, .center--lobby')) && !document.querySelector('.auth-card')");
          if (inLobby) break;
          await sleep(500);
        }
        await sleep(1500);
      }
    }

    const list = PAGES.length ? SCENES.filter((s) => PAGES.includes(s.name)) : SCENES;
    for (const scene of list) {
      if (scene.name === 'login') continue;
      for (const step of scene.steps) {
        if (step.nth) {
          const [index, selector] = step.nth;
          await evaluate(`(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${Number(index)}]; if (!el) return 'missing'; el.click(); return 'ok'; })()`);
        } else if (step.click) {
          await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(step.click)}); if (!el) return 'missing'; el.click(); return 'ok'; })()`);
        }
        await sleep(900);
      }
      await sleep(SETTLE);
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync(OUT_ROOT, { recursive: true });
      const file = path.join(OUT_ROOT, scene.name + '.png');
      fs.writeFileSync(file, Buffer.from(shot.result.data, 'base64'));
      results[scene.name] = { file, metrics: await evaluate(METRICS) };
      console.log('saved', scene.name);
    }

    const metricsFile = path.join(OUT_ROOT, 'metrics.json');
    fs.mkdirSync(OUT_ROOT, { recursive: true });
    fs.writeFileSync(metricsFile, JSON.stringify({ size: SIZE_W + 'x' + SIZE_H, results }, null, 2));
    console.log('metrics', metricsFile);
    ws.close();
  } finally {
    stop();
  }
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err && err.message ? err.message : String(err) }, null, 2));
  process.exit(1);
});
