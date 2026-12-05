/**
 * 拍「桌面审核版」的真图。
 *
 * 为什么需要它：审计截图（scripts/audit-capture.cjs）是用 mock preload + 假数据
 * 渲染同一份前端产物，只能验版面与样式，**不能**当审核版验收证据——审核版连的是
 * 正式后端，两边数据不同，画面本来就会不一样（右下角 API 地址、版本号、房间状态都不同）。
 *
 * 这里直接起审核目录里的 exe（--review-build --instance=<slot>），不注入任何 mock，
 * 用 CDP 截图 + 量几项硬指标。slot 决定用哪个隔离 profile：
 *   --instance=b → %APPDATA%\esf-launcher-review-b（干净、未登录，不碰用户自己的审核 profile）
 *
 * 用法：
 *   node scripts/review-capture.cjs --slot=b --name=login-ready --size=1366x768
 *   node scripts/review-capture.cjs --slot=b --name=login-nogamedir --wait=.gamedir-callout
 *
 * 参数：
 *   --slot=b            实例槽位（a|b|c），默认 b
 *   --name=xxx          输出文件名（不含扩展名）
 *   --out=shots/review  输出目录（相对本脚本所在包的根目录）
 *   --size=1366x768     视口尺寸
 *   --wait=<css 选择器> 等这个元素出现再截（默认 .auth-shell）
 *   --port=9333         CDP 端口
 *   --settle=900        元素出现后再等多少毫秒
 *   --keep-open         截完不关窗口（调试用）
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const os = require('os');
const { spawn, spawnSync } = require('child_process');

function argValue(name, fallback = '') {
  const prefix = `--${name}=`;
  const hit = process.argv.find((item) => String(item).startsWith(prefix));
  return hit ? String(hit).slice(prefix.length).trim() : fallback;
}

const SLOT = argValue('slot', 'b').toLowerCase().replace(/[^a-z0-9]/g, '') || 'b';
const NAME = argValue('name', 'capture');
const OUT_DIR = argValue('out', 'shots/review');
const [SIZE_W, SIZE_H] = argValue('size', '1366x768')
  .split('x')
  .map((value) => Number(value) || 0);
const WAIT_SELECTOR = argValue('wait', '.auth-shell');
const PORT = Number(argValue('port', '9333')) || 9333;
const SETTLE = Number(argValue('settle', '900')) || 900;
const KEEP_OPEN = process.argv.includes('--keep-open');

const PACKAGE_ROOT = path.resolve(__dirname, '..');
const OUT_ROOT = path.isAbsolute(OUT_DIR) ? OUT_DIR : path.join(PACKAGE_ROOT, OUT_DIR);

/** 找到桌面上的审核版目录：必须含 resources/app/dist（审核版是解包状态） */
function findReviewBuild() {
  const desktop = path.join(os.homedir(), 'Desktop');
  const dirs = fs
    .readdirSync(desktop, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(desktop, entry.name))
    .filter((dir) => fs.existsSync(path.join(dir, 'resources', 'app', 'dist')));
  if (dirs.length === 0) throw new Error('桌面上找不到审核版目录（需要含 resources\\app\\dist）');
  const dir = dirs[0];
  const exe = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.exe'))
    .map((entry) => path.join(dir, entry.name))[0];
  if (!exe) throw new Error(`审核版目录里没有 exe：${dir}`);
  return { dir, exe };
}

function getJson(urlPath) {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port: PORT, path: urlPath }, (res) => {
        let body = '';
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch (err) {
            reject(err);
          }
        });
      })
      .on('error', reject);
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForPageTarget(timeoutMs = 40000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const targets = await getJson('/json');
      const page = targets.find((item) => item.type === 'page');
      if (page) return page;
    } catch (err) {
      lastError = err;
    }
    await sleep(400);
  }
  throw new Error(`等 CDP page target 超时（端口 ${PORT}）：${lastError ? lastError.message : '无响应'}`);
}

const FACTS_EXPRESSION = String.raw`(() => {
  const q = (sel) => document.querySelector(sel);
  const text = document.body ? document.body.innerText : '';
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  const card = q('.auth-card');
  const rect = card ? card.getBoundingClientRect() : null;
  const callout = q('.gamedir-callout');
  return {
    title: document.title,
    viewport: { w: window.innerWidth, h: window.innerHeight },
    overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    hasCallout: Boolean(callout),
    calloutText: callout ? callout.textContent.replace(/\s+/g, ' ').trim() : '',
    calloutRect: callout
      ? (() => {
          const r = callout.getBoundingClientRect();
          return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height) };
        })()
      : null,
    authCard: rect
      ? { top: Math.round(rect.top), bottom: Math.round(rect.bottom), bottomGap: Math.round(window.innerHeight - rect.bottom) }
      : null,
    versionLine: (text.match(/v[0-9]+\.[0-9]+\.[0-9]+[^\n]*/) || [''])[0].trim(),
    tail: lines.slice(-8),
  };
})()`;

async function main() {
  const { dir, exe } = findReviewBuild();
  const args = ['--review-build', `--instance=${SLOT}`, `--remote-debugging-port=${PORT}`];
  const child = spawn(exe, args, { stdio: 'ignore', windowsHide: false });
  const pid = child.pid;
  const stop = () => {
    if (KEEP_OPEN || !pid) return;
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  };

  try {
    const target = await waitForPageTarget();
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });

    let seq = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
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
      const out = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      return out.result?.result?.value;
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', {
      width: SIZE_W,
      height: SIZE_H,
      deviceScaleFactor: 1,
      mobile: false,
    });

    // 等目标元素出现（登录页 / 引导框等），最多 30 秒
    const deadline = Date.now() + 30000;
    let appeared = false;
    while (Date.now() < deadline) {
      const found = await evaluate(`Boolean(document.querySelector(${JSON.stringify(WAIT_SELECTOR)}))`);
      if (found) {
        appeared = true;
        break;
      }
      await sleep(400);
    }
    await sleep(SETTLE);

    const facts = await evaluate(FACTS_EXPRESSION);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    const base64 = shot.result?.data;
    if (!base64) throw new Error('CDP 没返回截图数据');

    fs.mkdirSync(OUT_ROOT, { recursive: true });
    const file = path.join(OUT_ROOT, `${NAME}.png`);
    fs.writeFileSync(file, Buffer.from(base64, 'base64'));

    // 用 %APPDATA% 而不是拼 Roaming：这台机器上 APPDATA 可能不是 <user>\AppData\Roaming
    //（实测为 C:\Users），拼死路径会把 profile 报成不存在。
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    const profileDir = path.join(appData, `esf-launcher-review-${SLOT}`);
    console.log(
      JSON.stringify(
        {
          ok: true,
          reviewDir: dir,
          exe: path.basename(exe),
          args,
          profileDir,
          profileExists: fs.existsSync(profileDir),
          waitedFor: WAIT_SELECTOR,
          appeared,
          file,
          bytes: fs.statSync(file).size,
          facts,
        },
        null,
        2
      )
    );
    ws.close();
  } finally {
    stop();
  }
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err && err.message ? err.message : String(err) }, null, 2));
  process.exit(1);
});
