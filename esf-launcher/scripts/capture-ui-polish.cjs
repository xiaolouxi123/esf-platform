/**
 * UI 打磨轮的对比截图工具（2026-12-12）。
 *
 * 为什么单独写一个：仓库里的 scripts/shot.cjs 是全站共用工具，别的任务也在用；
 * 这一轮需要「一个场景多次裁切 + 同一套参数跑改前改后」，所以另起一个脚本，不动共用工具。
 *
 * 跑的是真 Electron（不是浏览器）：electron.exe + 本地 dist/index.html，
 * 数据层用 scripts/mock-preload.cjs 的假接口，这样登录后的界面
 * （成员栏 / 设置宫格 / 顶栏左轨）不用真账号也能稳定复现。
 *
 * 一个进程只跑一个场景（每个场景一个干净 profile），避免多窗口互相抢 GPU 缓存卡死。
 *
 * 用法：
 *   node_modules\\.bin\\electron scripts\\capture-ui-polish.cjs --scene=login-hero --out=shots/ui-polish/before
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { app, BrowserWindow } = require('electron');

const argOf = (name, fallback) => {
  const hit = process.argv.find((value) => value.startsWith('--' + name + '='));
  return hit ? hit.slice(name.length + 3) : fallback;
};

const SCENE_NAME = argOf('scene', 'login-hero');
// --dist=<dir>：改用「审核版里打包好的那份 dist」渲染，验证的是真正出货的那份产物
const DIST_DIR = path.resolve(argOf('dist', path.join(__dirname, '..', 'dist')));
const OUT_DIR = path.resolve(__dirname, '..', argOf('out', 'shots/ui-polish/before'));
const WIDTH = Number(argOf('width', 1320));
const HEIGHT = Number(argOf('height', 900));

const SCENES = {
  'settings-grid': {
    state: 'dashboard',
    steps: [{ wait: '.app-shell' }, { click: '.user-chip' }, { wait: 700 }],
    shots: [{ key: 'full', rect: null }, { key: 'modal', rect: '.modal--settings' }],
  },
  'settings-detail': {
    state: 'dashboard',
    steps: [
      { wait: '.app-shell' },
      { click: '.user-chip' },
      { wait: 600 },
      { click: 'nth:0:.settings-grid-card' },
      { wait: 500 },
    ],
    shots: [{ key: 'full', rect: null }],
  },
  'toast-ok': {
    state: 'login',
    steps: [
      { wait: '.auth-card' },
      { type: '.auth-card input[type=text]@@demo' },
      { type: '.auth-card input[type=password]@@demo123' },
      { click: '.auth-card button[type=submit]' },
      { wait: 1200 },
    ],
    shots: [
      { key: 'toast', rect: { x: 'right', y: 'bottom', w: 560, h: 190 } },
      { key: 'full', rect: null },
    ],
  },
  'toast-error': {
    state: 'dashboard',
    steps: [
      { wait: '.app-shell' },
      { eval: "(() => { window.dispatchEvent(new ErrorEvent('error', { message: 'fetch failed' })); return true; })()" },
      { wait: 400 },
    ],
    shots: [
      { key: 'toast', rect: { x: 'right', y: 'bottom', w: 520, h: 170 } },
      { key: 'full', rect: null },
    ],
  },
  // Steam 目录提示：hlPath 含 steamapps 时才渲染（用 MOCK_HL_PATH 覆盖假数据）
  'settings-steam': {
    state: 'dashboard',
    env: { MOCK_HL_PATH: 'C:\\Steam\\steamapps\\common\\Half-Life\\hl.exe' },
    steps: [
      { wait: '.app-shell' },
      { click: '.user-chip' },
      { wait: 700 },
      { click: 'nth:0:.settings-grid-card' },
      { wait: 500 },
    ],
    shots: [
      { key: 'full', rect: null },
      { key: 'warn', rect: '.field-warn' },
    ],
  },
  'lobby-shell': {
    state: 'dashboard',
    steps: [{ wait: '.app-shell' }],
    shots: [
      { key: 'full', rect: null },
      { key: 'titlebar', rect: '.titlebar' },
      { key: 'rail', rect: '.game-rail' },
      { key: 'members', rect: '.member-sidebar' },
    ],
  },
  'member-empty': {
    state: 'dashboard',
    steps: [{ wait: '.app-shell' }, { type: '.member-search--v2 input@@不存在的名字' }, { wait: 400 }],
    shots: [{ key: 'members', rect: '.member-sidebar' }],
  },
  'login-hero': {
    state: 'login',
    steps: [{ wait: '.auth-card' }],
    shots: [{ key: 'full', rect: null }],
  },
  'register-hero': {
    state: 'login',
    steps: [{ wait: '.auth-card' }, { click: 'nth:0:.auth-switch .link' }, { wait: 700 }],
    shots: [{ key: 'full', rect: null }],
  },
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const scene = SCENES[SCENE_NAME];
if (!scene) {
  console.error('unknown scene: ' + SCENE_NAME + ' (known: ' + Object.keys(SCENES).join(', ') + ')');
  process.exit(2);
}

// 截图用独立 profile：别把假场景写进真实客户端的 localStorage。
const profileDir = path.join(os.tmpdir(), 'esf-ui-polish-' + process.pid);
app.setPath('userData', profileDir);
app.on('will-quit', () => {
  try {
    fs.rmSync(profileDir, { recursive: true, force: true });
  } catch {
    /* 清理失败无所谓，临时目录会自己回收 */
  }
});

process.env.MOCK_STATE = scene.state === 'login' ? 'login' : 'dashboard';
process.env.MOCK_SCENARIO = scene.state;
process.env.MOCK_ROLE = 'owner';
// 场景可自带环境变量覆盖（例如 Steam 目录那条提示要 hlPath 含 steamapps）
for (const [key, value] of Object.entries(scene.env || {})) {
  process.env[key] = value;
}

app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    show: true,
    frame: false,
    backgroundColor: '#06070b',
    webPreferences: {
      preload: path.join(__dirname, 'mock-preload.cjs'),
      contextIsolation: true,
      sandbox: false,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.moveTop();

  await win.loadFile(path.join(DIST_DIR, 'index.html'));
  await sleep(1900);

  for (const step of scene.steps || []) {
    if (typeof step.wait === 'number') {
      await sleep(step.wait);
      console.log('  sleep', step.wait);
    }
    if (typeof step.wait === 'string') {
      const selector = step.wait;
      const deadline = Date.now() + 20000;
      let ok = false;
      while (Date.now() < deadline) {
        const found = await win.webContents.executeJavaScript(
          'Boolean(document.querySelector(' + JSON.stringify(selector) + '))'
        );
        if (found) { ok = true; break; }
        await sleep(250);
      }
      console.log('  wait', selector, ok ? 'ok' : 'TIMEOUT');
    }
    if (step.click) {
      const selector = step.click;
      const nth = selector.match(/^nth:(\d+):(.+)$/);
      const expr = nth
        ? 'document.querySelectorAll(' + JSON.stringify(nth[2]) + ')[' + Number(nth[1]) + ']'
        : 'document.querySelector(' + JSON.stringify(selector) + ')';
      const clicked = await win.webContents.executeJavaScript(
        '(() => { const el = ' + expr + '; if (!el) return false; el.click(); return true; })()'
      );
      console.log('  click', selector, 'matched =', clicked);
      await sleep(600);
    }
    if (step.type) {
      const idx = step.type.indexOf('@@');
      const selector = step.type.slice(0, idx);
      const text = step.type.slice(idx + 2);
      const typed = await win.webContents.executeJavaScript(
        [
          '(() => {',
          ' const el = document.querySelector(' + JSON.stringify(selector) + ');',
          ' if (!el) return false;',
          ' const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, \'value\').set;',
          ' setter.call(el, ' + JSON.stringify(text) + ');',
          ' el.dispatchEvent(new Event(\'input\', { bubbles: true }));',
          ' return true;',
          '})()',
        ].join('\n')
      );
      console.log('  type', selector, 'matched =', typed);
      await sleep(400);
    }
    if (step.eval) {
      const value = await win.webContents.executeJavaScript(step.eval);
      console.log('  eval ->', JSON.stringify(value));
      await sleep(400);
    }
  }

  await sleep(400);
  win.webContents.invalidate();
  await win.webContents.capturePage();
  await sleep(300);

  const dir = path.join(OUT_DIR, scene.name || SCENE_NAME);
  fs.mkdirSync(dir, { recursive: true });
  for (const shot of scene.shots) {
    let rect = null;
    if (typeof shot.rect === 'string') {
      rect = await win.webContents.executeJavaScript(
        [
          '(() => {',
          ' const el = document.querySelector(' + JSON.stringify(shot.rect) + ');',
          ' if (!el) return null;',
          ' const r = el.getBoundingClientRect();',
          ' return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };',
          '})()',
        ].join('\n')
      );
    } else if (shot.rect && shot.rect.x === 'right') {
      rect = { x: WIDTH - shot.rect.w, y: HEIGHT - shot.rect.h, width: shot.rect.w, height: shot.rect.h };
    }
    const image = rect ? await win.webContents.capturePage(rect) : await win.webContents.capturePage();
    const file = path.join(dir, shot.key + '.png');
    fs.writeFileSync(file, image.toPNG());
    console.log('  saved', file, rect ? JSON.stringify(rect) : 'full');
  }

  console.log('DONE', SCENE_NAME, OUT_DIR);
  setTimeout(() => process.exit(0), 50);
}).catch((err) => {
  console.error('FAILED', SCENE_NAME, err && err.message ? err.message : err);
  setTimeout(() => process.exit(1), 50);
});
