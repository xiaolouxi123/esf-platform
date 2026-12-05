/**
 * 重设计原型截图 / 取帧脚本：用 Electron 渲染 prototype/index.html（离线、假数据）。
 *
 * 用法：
 *   electron capture.cjs --mode=design --size=1366x768 --dsf=1.5
 *   electron capture.cjs --mode=tour   --size=1366x768 --dsf=1.5
 *   electron capture.cjs --mode=frames --size=1366x768 --dsf=1.5 --fps=15
 *
 * 输出：
 *   design  → <out>/NN-<page>[-<overlay>].png + x-<name>.png（干净设计稿，不带游标/字幕）
 *   tour    → <out>/t-NN-<page>[-<overlay>].png（带游标与字幕，用于核对视频）
 *   frames  → <out>/f%05d.jpg（视频帧，交给 ffmpeg 编码）
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { app, BrowserWindow } = require('electron');

const profileDir = path.join(os.tmpdir(), 'esf-proto-' + process.pid);
app.setPath('userData', profileDir);
app.on('will-quit', () => {
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch { /* 临时目录自己会回收 */ }
});

function argOf(name, fallback) {
  const hit = process.argv.find((value) => value.startsWith('--' + name + '='));
  return hit ? hit.slice(name.length + 3) : fallback;
}

const [width, height] = argOf('size', '1366x768').split('x').map(Number);
const dsf = Number(argOf('dsf', '1'));
const mode = argOf('mode', 'design');
const fps = Number(argOf('fps', '15'));
const fidelity = argOf('fidelity', 'full');
const outDir = path.resolve(argOf('out', path.join(__dirname, '..', 'shots', mode + '-' + width + 'x' + height)));
const only = (argOf('only', '') || '').split(',').map((s) => s.trim()).filter(Boolean);

app.disableHardwareAcceleration();

let win = null;
const logs = [];

function ensureWindow() {
  if (win) return win;
  win = new BrowserWindow({
    width: Math.round(width * dsf),
    height: Math.round(height * dsf),
    show: true,
    frame: false,
    backgroundColor: '#07090d',
    /* 屏幕工作区可能比 width*dsf 小（1920x1040 的机器上要 2049x1152），否则窗口会被系统裁掉 */
    enableLargerThanScreen: true,
    webPreferences: {
      contextIsolation: true,
      sandbox: false,
      nodeIntegration: false,
      backgroundThrottling: false,
      /* zoomFactor 必须写在 webPreferences 里：loadFile 之前调 setZoomFactor 不会生效 */
      zoomFactor: dsf,
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.moveTop();
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 1) logs.push('[console ' + level + '] ' + String(message).slice(0, 200));
  });
  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    logs.push('[did-fail-load] ' + code + ' ' + desc + ' ' + url);
  });
  if (dsf !== 1) win.webContents.setZoomFactor(dsf);
  return win;
}

const js = (expr) => win.webContents.executeJavaScript(expr);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function shot(file, asJpeg) {
  win.webContents.sendInputEvent({ type: 'mouseMove', x: 2, y: 2 });
  win.webContents.invalidate();
  await sleep(60);
  const image = await win.webContents.capturePage();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, asJpeg ? image.toJPEG(92) : image.toPNG());
  return image.getSize();
}

/* 干净设计稿：直接摆状态，不带巡览 UI */
const EXTRAS = [
  { name: 'asset-detail', page: 'assets', overlay: 'asset' },
  { name: 'radar', page: 'lobby', overlay: 'radar' },
  { name: 'challenge-result', page: 'challenges', overlay: 'challengeResult' },
  { name: 'result-loss', page: 'ranked', overlay: 'result', opts: { win: false } },
  { name: 'update-failed', page: 'lobby', overlay: 'update' },
  { name: 'logout-confirm', page: 'lobby', overlay: 'confirm', opts: { title: '退出登录？', desc: '退出后需要重新登录才能回到大厅。', ok: '退出登录', danger: true } }
];

async function run() {
  ensureWindow();
  /* 取帧要跑几分钟：窗口置顶覆盖全屏，忽略系统鼠标事件，避免真实指针在画面上留下 hover */
  if (mode === 'frames') win.setIgnoreMouseEvents(true);
  const target = path.join(__dirname, 'index.html');
  const search = '?capture=1' + (fidelity === 'wire' ? '&fidelity=wire' : '');
  await win.loadFile(target, { search });
  if (dsf !== 1) {
    win.webContents.setZoomFactor(dsf);
    /* 窗口尺寸要在 loadFile 之后再钉一次：创建时给的尺寸可能被系统工作区裁掉 */
    win.setBounds({ x: 0, y: 0, width: Math.round(width * dsf), height: Math.round(height * dsf) });
  }
  await sleep(900);
  const ready = await js('!!window.__ready');
  if (!ready) {
    console.log('NOT READY');
    console.log(logs.join('\n'));
    return;
  }
  const vp = await js('({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio, total: window.__total() })');
  console.log('viewport', JSON.stringify(vp), 'dsf', dsf, 'out', outDir);
  const stops = await js('window.__stops()');

  if (mode === 'design') {
    await js('document.body.classList.add("is-capture")');
    for (const s of stops) {
      const key = String(s.i + 1).padStart(2, '0');
      if (only.length && !only.includes(key) && !only.includes(String(s.i + 1))) continue;
      await js('window.__render(' + JSON.stringify(s.page) + ')');
      if (s.overlay) await js('window.__open(' + JSON.stringify(s.overlay) + ', ' + JSON.stringify(s.opts || {}) + ')');
      await sleep(80);
      const file = path.join(outDir, key + '-' + s.page + (s.overlay ? '-' + s.overlay : '') + '.png');
      const size = await shot(file, false);
      console.log('saved', path.basename(file), size.width + 'x' + size.height);
    }
    for (const x of EXTRAS) {
      if (only.length && !only.includes('x-' + x.name)) continue;
      await js('window.__render(' + JSON.stringify(x.page) + ')');
      await js('window.__open(' + JSON.stringify(x.overlay) + ', ' + JSON.stringify(x.opts || {}) + ')');
      await sleep(80);
      const file = path.join(outDir, 'x-' + x.name + '.png');
      const size = await shot(file, false);
      console.log('saved', path.basename(file), size.width + 'x' + size.height);
    }
  } else if (mode === 'full') {
    /* 整页稿：临时把窗口加高到内容高度，拍完还原，用来检查折叠线以下（设置账号/关于、资源详情页签、赛季规则、审计表…） */
    await js('document.body.classList.add("is-capture")');
    const measure = () => js(`(function () {
      var max = 0;
      ['#inner', '.content', '.sheet', '.sheet-body', '.drawer', '.drawer-body', '.pop'].forEach(function (sel) {
        document.querySelectorAll(sel).forEach(function (el) {
          var h = el.scrollHeight || 0;
          if (h > max) max = h;
        });
      });
      return max;
    })()`);
    const shootFull = async (file) => {
      const need = await measure();
      let h = Math.max(height, Math.ceil(need * 1.25) + 160);
      if (h > 4000) h = 4000;
      win.setSize(Math.round(width * dsf), Math.round(h * dsf));
      await sleep(240);
      const size = await shot(file, false);
      win.setSize(Math.round(width * dsf), Math.round(height * dsf));
      await sleep(140);
      console.log('saved', path.basename(file), size.width + 'x' + size.height, 'need', need);
    };
    for (const s of stops) {
      const key = String(s.i + 1).padStart(2, '0');
      if (only.length && !only.includes(key) && !only.includes(String(s.i + 1))) continue;
      await js('window.__render(' + JSON.stringify(s.page) + ')');
      if (s.overlay) await js('window.__open(' + JSON.stringify(s.overlay) + ', ' + JSON.stringify(s.opts || {}) + ')');
      await sleep(80);
      await shootFull(path.join(outDir, 'full-' + key + '-' + s.page + (s.overlay ? '-' + s.overlay : '') + '.png'));
    }
    for (const x of EXTRAS) {
      if (only.length && !only.includes('x-' + x.name)) continue;
      await js('window.__render(' + JSON.stringify(x.page) + ')');
      await js('window.__open(' + JSON.stringify(x.overlay) + ', ' + JSON.stringify(x.opts || {}) + ')');
      await sleep(80);
      await shootFull(path.join(outDir, 'full-x-' + x.name + '.png'));
    }
  } else if (mode === 'tour') {
    for (const s of stops) {
      const key = String(s.i + 1).padStart(2, '0');
      if (only.length && !only.includes(key)) continue;
      const ms = s.start + s.dur - 300;
      const res = await js('window.__seek(' + ms + ')');
      if (res.domPage !== res.page || !res.targetOk) console.log('MISMATCH', key, 'dom=' + res.domPage, 'want=' + res.page, 'targetOk=' + res.targetOk);
      await sleep(80);
      const file = path.join(outDir, 't-' + key + '-' + s.page + (s.overlay ? '-' + s.overlay : '') + '.png');
      await shot(file, false);
      console.log('saved', path.basename(file), 'at', ms + 'ms');
    }
  } else if (mode === 'frames') {
    const total = vp.total;
    const count = Math.ceil(total / 1000 * fps);
    const t0 = Date.now();
    const bad = [];
    for (let f = 0; f < count; f += 1) {
      const ms = Math.round(f * 1000 / fps);
      const res = await js('window.__seek(' + ms + ')');
      if (res.domPage !== res.page || !res.targetOk) {
        bad.push('f' + f + ' ms=' + ms + ' stop=' + (res.i + 1) + ' dom=' + res.domPage + ' want=' + res.page + ' targetOk=' + res.targetOk);
      }
      await shot(path.join(outDir, 'f' + String(f).padStart(5, '0') + '.jpg'), true);
      if (f % 60 === 0) {
        const el = (Date.now() - t0) / 1000;
        console.log('frame', f + '/' + count, 'elapsed', el.toFixed(1) + 's', 'eta', ((count - f) * el / Math.max(1, f)).toFixed(0) + 's');
      }
    }
    console.log('frames done', count, 'in', ((Date.now() - t0) / 1000).toFixed(1) + 's');
    console.log('frame mismatches', bad.length);
    if (bad.length) console.log(bad.slice(0, 30).join('\n'));
  }

  const state = await js('window.__state()');
  console.log('state', JSON.stringify(state));
  if (logs.length) console.log('LOGS\n' + logs.slice(0, 40).join('\n'));
}

app.whenReady().then(async () => {
  try {
    await run();
  } catch (err) {
    console.log('FAILED', String(err && err.stack ? err.stack : err));
    if (logs.length) console.log('LOGS\n' + logs.slice(0, 40).join('\n'));
  }
  setTimeout(() => process.exit(0), 120);
});
