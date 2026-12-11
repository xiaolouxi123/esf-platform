/**
 * 新素材接入的「改前 / 改后」真实渲染截图（登录 / 注册 / 大厅）。
 *
 * 与 scripts/local-capture.cjs 同源：真 Electron 客户端 + 真本地 API（127.0.0.1:3000），
 * 不注入 mock。差别只有三点：
 *   1. 先调 auth.logout() 清掉自动恢复的登录态，强制回到登录页；
 *   2. 多一个 register 场景（登录页点「立即注册」进注册页）；
 *   3. 只拍 login / register / lobby 三页，输出目录由 --out 指定（收口那一轮的
 *      shots/local/before 与 shots/local/after 是它的证据，本轮不写）。
 *
 * 用法：
 *   node scripts/capture-hero-assets.cjs --out=shots/local/hero-2026-12/before-1320x900 --size=1320x900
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

const OUT_DIR = argValue('out', 'shots/local/hero-2026-12');
const [SIZE_W, SIZE_H] = argValue('size', '1320x900').split('x').map(Number);
const PORT = Number(argValue('port', '9333')) || 9333;
const { user: USER, pass: PASS } = readCredentials({ user: argValue('user', '') });
const PACKAGE_ROOT = path.resolve(__dirname, '..');
const OUT_ROOT = path.isAbsolute(OUT_DIR) ? OUT_DIR : path.join(PACKAGE_ROOT, OUT_DIR);
const SETTLE = Number(argValue('settle', '1200')) || 1200;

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
  const args = ['.', '--test-profile', ...(SLOT ? [`--instance=${SLOT}`] : []), `--remote-debugging-port=${PORT}`];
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
    const shoot = async (name) => {
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync(OUT_ROOT, { recursive: true });
      const file = path.join(OUT_ROOT, name + '.png');
      fs.writeFileSync(file, Buffer.from(shot.result.data, 'base64'));
      console.log('saved', file);
      return file;
    };
    const waitFor = async (expression, timeoutMs = 40000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (await evaluate(expression)) return true;
        await sleep(400);
      }
      return false;
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: SIZE_W, height: SIZE_H, deviceScaleFactor: 1, mobile: false });

    // 等渲染进程起来（登录页或已登录的大厅都算）
    if (!(await waitFor("Boolean(document.querySelector('.auth-card input, .game-rail, .center--lobby'))", 60000))) {
      throw new Error('渲染进程没出现登录页或大厅');
    }

    // 清掉自动恢复的登录态，强制回到登录页
    await evaluate("(async () => { try { await window.electronAPI?.auth?.logout?.(); } catch (e) {} return true; })()");
    await send('Page.reload', { ignoreCache: false });
    await sleep(1500);
    if (!(await waitFor("Boolean(document.querySelector('.auth-card input'))", 40000))) {
      throw new Error('退出后没有回到登录页');
    }
    await sleep(1200);

    // 1) 登录页
    await shoot('login');

    // 2) 注册页：登录页点「立即注册」
    const wentRegister = await evaluate("(() => { const b = Array.from(document.querySelectorAll('.auth-switch .link')).find((el) => el.textContent.includes('注册')); if (!b) return 'missing'; b.click(); return 'ok'; })()");
    await sleep(900);
    const onRegister = await evaluate("Boolean(document.querySelector('.auth--register .auth-card input'))");
    if (onRegister) await shoot('register');
    else console.warn('register page not reached:', wentRegister, onRegister);

    // 3) 回登录页并登录
    await evaluate("(() => { const b = Array.from(document.querySelectorAll('.auth-switch .link')).find((el) => el.textContent.includes('返回登录')); if (b) b.click(); return Boolean(b); })()");
    await sleep(800);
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
      await waitFor("Boolean(document.querySelector('.game-rail, .center--lobby')) && !document.querySelector('.auth-card')", 25000);
      await sleep(SETTLE);
    }

    // 4) 大厅（hero 卡）
    const inLobby = await evaluate("Boolean(document.querySelector('.center--lobby .hero'))");
    if (inLobby) await shoot('lobby');
    else console.warn('没有进入大厅');

    ws.close();
  } finally {
    stop();
  }
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err && err.message ? err.message : String(err) }, null, 2));
  process.exit(1);
});
