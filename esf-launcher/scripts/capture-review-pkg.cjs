/**
 * 对着「已打包的审核版」拍真 Electron 截图（不是 mock）。
 *
 * 为什么单独写：仓库里的 scripts/review-capture.cjs 是在桌面找审核版目录，
 * 而 2026-12-12 用户拍板桌面整理后，审核版都收进 C:\\Users\\Administrator\\ESF审核版\\，
 * 所以这里按显式路径启动某个审核版目录。
 *
 * 用法：
 *   node scripts\\capture-review-pkg.cjs --dir="C:\\Users\\Administrator\\ESF审核版\\ESF平台-审核版-xxx" --out=shots/ui-polish/pkg
 */
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

function argValue(name, fallback = '') {
  const prefix = `--${name}=`;
  const hit = process.argv.find((item) => String(item).startsWith(prefix));
  return hit ? String(hit).slice(prefix.length).trim() : fallback;
}

const DIR = argValue('dir');
const OUT_DIR = path.resolve(argValue('out', 'shots/ui-polish/pkg'));
const PORT = Number(argValue('port', '9341')) || 9341;
const WAIT_SELECTOR = argValue('wait', '.auth-shell');
const NAME = argValue('name', 'review');
const SETTLE = Number(argValue('settle', '1500')) || 1500;
const CLICK = argValue('click', '');

if (!DIR) {
  console.error('need --dir=<review build dir>');
  process.exit(2);
}

const exe = fs
  .readdirSync(DIR, { withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.exe'))
  .map((entry) => path.join(DIR, entry.name))[0];
if (!exe) throw new Error('no exe in ' + DIR);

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
  throw new Error('wait CDP page target timeout: ' + (lastError ? lastError.message : 'no response'));
}

const FACTS = `(() => {
  const q = (sel) => document.querySelector(sel);
  const text = document.body ? document.body.innerText : '';
  const lines = text.split('\\n').map((line) => line.trim()).filter(Boolean);
  return {
    title: document.title,
    viewport: { w: window.innerWidth, h: window.innerHeight },
    overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    versionLine: (text.match(/v[0-9]+\\.[0-9]+\\.[0-9]+[^\\n]*/) || [''])[0].trim(),
    reviewBadge: q('.tb-review-badge') ? q('.tb-review-badge').textContent.trim() : null,
    authCard: Boolean(q('.auth-card')),
    authRegister: Boolean(q('.auth--register')),
    authLogin: Boolean(q('.auth--login')),
    hasEmailField: Boolean(q('input[type=email]')),
    tail: lines.slice(-8),
  };
})()`;

async function main() {
  const child = spawn(exe, ['--review-build', `--instance=d`, `--remote-debugging-port=${PORT}`], {
    stdio: 'ignore',
    windowsHide: false,
  });
  const pid = child.pid;
  const stop = () => {
    if (!pid) return;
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
      width: 1320,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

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

    if (CLICK) {
      // nth:N:.selector —— 避免命令行里带空格的选择器被 shell 拆开
      const nth = CLICK.match(/^nth:(\d+):(.+)$/);
      const selector = nth ? nth[2] : CLICK;
      const index = nth ? Number(nth[1]) : 0;
      const clicked = await evaluate(
        '(() => {' +
        ' const list = document.querySelectorAll(' + JSON.stringify(selector) + ');' +
        ' const el = list[' + index + '];' +
        ' if (!el) return { ok: false, count: list.length };' +
        ' el.click();' +
        ' return { ok: true, tag: el.tagName, cls: el.className, text: el.textContent.trim().slice(0, 30) };' +
        '})()'
      );
      console.log('click', CLICK, '->', JSON.stringify(clicked));
      await sleep(1500);
      const after = await evaluate(
        "({ login: Boolean(document.querySelector('.auth--login')), register: Boolean(document.querySelector('.auth--register')), cardHead: document.querySelector('.auth-card-head h2')?.textContent || '' })"
      );
      console.log('after click ->', JSON.stringify(after));
    }

    const facts = await evaluate(FACTS);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    const base64 = shot.result?.data;
    if (!base64) throw new Error('CDP returned no screenshot data');

    fs.mkdirSync(OUT_DIR, { recursive: true });
    const file = path.join(OUT_DIR, `${NAME}.png`);
    fs.writeFileSync(file, Buffer.from(base64, 'base64'));

    console.log(
      JSON.stringify(
        {
          ok: true,
          reviewDir: DIR,
          exe: path.basename(exe),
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
