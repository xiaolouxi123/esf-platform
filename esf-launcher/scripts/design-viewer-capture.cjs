/**
 * 拍「设计对照」窗口的真图（验证审核版里的设计对照功能真的能用）。
 *
 * 直接起桌面审核目录里的 exe：--review-build --instance=<slot> --design-viewer，
 * 用 CDP 找到 viewer.html 那个 target，等骨架图加载完再截。
 *
 * 用法：
 *   node scripts/design-viewer-capture.cjs --slot=c --name=viewer-lobby --size=900x940
 *
 * 参数：
 *   --slot=c        实例槽位（a|b|c），默认 c —— 干净 profile，不碰用户自己的审核 profile
 *   --name=xxx      输出文件名（不含扩展名）
 *   --out=shots/review  输出目录（相对本脚本所在包的根目录）
 *   --size=900x940  视口尺寸
 *   --pick=03-lobby 截图前先选中清单里的这一项（默认不选，截默认首项）
 *   --port=9345     CDP 端口
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const os = require('os');
const { spawn, spawnSync } = require('child_process');

function argValue(name, fallback = '') {
  const prefix = '--' + name + '=';
  const hit = process.argv.find((item) => String(item).startsWith(prefix));
  return hit ? String(hit).slice(prefix.length).trim() : fallback;
}

const SLOT = argValue('slot', 'c').toLowerCase().replace(/[^a-z0-9]/g, '') || 'c';
const NAME = argValue('name', 'viewer');
const OUT_DIR = argValue('out', 'shots/review');
const [SIZE_W, SIZE_H] = argValue('size', '900x940').split('x').map((v) => Number(v) || 0);
const PICK = argValue('pick', '');
const PORT = Number(argValue('port', '9345')) || 9345;
const SETTLE = Number(argValue('settle', '700')) || 700;

const PACKAGE_ROOT = path.resolve(__dirname, '..');
const OUT_ROOT = path.isAbsolute(OUT_DIR) ? OUT_DIR : path.join(PACKAGE_ROOT, OUT_DIR);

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
  if (!exe) throw new Error('审核版目录里没有 exe：' + dir);
  return { dir, exe };
}

function getJson(urlPath) {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port: PORT, path: urlPath }, (res) => {
        let body = '';
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          try { resolve(JSON.parse(body)); } catch (err) { reject(err); }
        });
      })
      .on('error', reject);
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForViewerTarget(timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  let lastTargets = [];
  while (Date.now() < deadline) {
    try {
      const targets = await getJson('/json');
      lastTargets = Array.isArray(targets) ? targets : [];
      const page = lastTargets.find((t) => t.type === 'page' && String(t.url || '').includes('viewer.html'));
      if (page) return page;
    } catch (err) {
      lastError = err;
    }
    await sleep(500);
  }
  const seen = lastTargets.map((t) => ({ type: t.type, title: t.title, url: String(t.url || '').slice(0, 140) }));
  throw new Error(
    '等设计对照窗口超时（端口 ' + PORT + '）：' +
      (lastError ? lastError.message : 'CDP 有响应但没有 viewer.html') +
      '；看到的 target：' + JSON.stringify(seen)
  );
}

const FACTS_EXPRESSION = String.raw`(() => {
  const img = document.getElementById('shot');
  const items = [...document.querySelectorAll('#list button')];
  const q = (id) => document.getElementById(id);
  return {
    title: document.title,
    viewport: { w: window.innerWidth, h: window.innerHeight },
    listCount: items.length,
    activeTitle: q('shot-title') ? q('shot-title').textContent : '',
    shotFile: q('shot-file') ? q('shot-file').textContent : '',
    imgSrc: img ? img.getAttribute('src') : null,
    imgNatural: img ? { w: img.naturalWidth, h: img.naturalHeight } : null,
    imgComplete: img ? img.complete : false,
    sets: [...document.querySelectorAll('#sets button')].map((b) => b.textContent),
    panelHead: [...document.querySelectorAll('#panel h3')].map((h) => h.textContent),
    panelFirst: (document.querySelector('#panel li') || {}).textContent || '',
    panelItems: document.querySelectorAll('#panel li').length,
    overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
  };
})()`;

async function main() {
  const { dir, exe } = findReviewBuild();
  const args = ['--review-build', '--instance=' + SLOT, '--design-viewer', '--remote-debugging-port=' + PORT];
  const child = spawn(exe, args, { stdio: 'ignore', windowsHide: false });
  const pid = child.pid;
  const stop = () => {
    if (!pid) return;
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  };

  try {
    const target = await waitForViewerTarget();
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });

    let seq = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    };
    const send = (method, params = {}) => new Promise((resolve) => {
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
    await send('Emulation.setDeviceMetricsOverride', { width: SIZE_W, height: SIZE_H, deviceScaleFactor: 1, mobile: false });
    await sleep(600);

    if (PICK) {
      await evaluate(
        '(() => { const b = [...document.querySelectorAll("#list button")].find((x) => x.textContent.includes(' +
          JSON.stringify(PICK) + ')); if (b) b.click(); return Boolean(b); })()'
      );
    }

    // 等骨架图真的解码完（naturalWidth > 0），最多 30 秒
    const deadline = Date.now() + 30000;
    let loaded = false;
    while (Date.now() < deadline) {
      const ok = await evaluate(
        '(() => { const i = document.getElementById("shot"); return Boolean(i && i.complete && i.naturalWidth > 0); })()'
      );
      if (ok) { loaded = true; break; }
      await sleep(400);
    }
    await sleep(SETTLE);

    const facts = await evaluate(FACTS_EXPRESSION);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    const base64 = shot.result?.data;
    if (!base64) throw new Error('CDP 没返回截图数据');

    fs.mkdirSync(OUT_ROOT, { recursive: true });
    const file = path.join(OUT_ROOT, NAME + '.png');
    fs.writeFileSync(file, Buffer.from(base64, 'base64'));

    console.log(JSON.stringify({ ok: true, reviewDir: dir, exe: path.basename(exe), args, picked: PICK, loaded, file, bytes: fs.statSync(file).size, facts }, null, 2));
    ws.close();
  } finally {
    stop();
  }
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err && err.message ? err.message : String(err) }, null, 2));
  process.exit(1);
});
