/**
 * Temporary verification script (not part of the project): re-verify the 5 RankMedal
 * call sites against the CURRENT dist, and verify the prefers-reduced-motion branch.
 *
 * Usage (from the repo root):
 *   esf-launcher\node_modules\.bin\electron.cmd design\rank-dragon-2026-12\verify-final.cjs            (normal)
 *   esf-launcher\node_modules\.bin\electron.cmd design\rank-dragon-2026-12\verify-final.cjs --reduced  (forced reduced motion)
 *
 * Output: shots/verify-final-<mode>.json + shots/verify-final-<mode>-<scene>.png
 * Never writes into esf-launcher/shots, so it cannot clobber another session's artifacts.
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { app, BrowserWindow } = require('electron');

// 仓库相对解析：本脚本在 <repo>/design/rank-dragon-2026-12/，启动器在 <repo>/esf-launcher/
const projectRoot = path.resolve(__dirname, '..', '..', 'esf-launcher');
const outDir = path.join(__dirname, 'shots');
const REDUCED = process.argv.includes('--reduced');
const MODE = REDUCED ? 'reduced' : 'normal';

const profileDir = path.join(os.tmpdir(), 'esf-verify-final-' + process.pid);
app.setPath('userData', profileDir);
app.on('will-quit', () => {
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch { /* tmp dir is recycled anyway */ }
});
if (REDUCED) app.commandLine.appendSwitch('force-prefers-reduced-motion');
app.disableHardwareAcceleration();

const width = 1366;
const height = 768;
let win = null;
let logs = [];

function ensureWindow() {
  if (win) return win;
  win = new BrowserWindow({
    width,
    height,
    show: true,
    frame: false,
    backgroundColor: '#06070b',
    webPreferences: {
      preload: path.join(projectRoot, 'scripts', 'audit-preload.cjs'),
      contextIsolation: true,
      sandbox: false,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.moveTop();
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2) logs.push(message.slice(0, 200));
  });
  return win;
}

const js = (expr) => win.webContents.executeJavaScript(expr);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function shot(name) {
  win.webContents.invalidate();
  await win.webContents.capturePage();
  await wait(300);
  const image = await win.webContents.capturePage();
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'verify-final-' + MODE + '-' + name + '.png'), image.toPNG());
}

/* Probe every .rank-medal on the page (or inside one selector) and hash its 2D canvas. */
const probe = (scope) => `(() => {
  const root = ${scope ? 'document.querySelector(' + JSON.stringify(scope) + ')' : 'document'};
  if (!root) return { scopeMissing: true, medals: [] };
  const list = Array.from(root.querySelectorAll('.rank-medal'));
  return {
    reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
    medals: list.map((m) => {
      const c = m.querySelector('canvas');
      const fb = m.querySelector('img.rank-medal-fallback');
      const r = m.getBoundingClientRect();
      let drawn = false;
      let hash = null;
      if (c) {
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let h = 2166136261;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] > 8) drawn = true;
          h = Math.imul(h ^ d[i], 16777619);
          h = Math.imul(h ^ d[i + 1], 16777619);
          h = Math.imul(h ^ d[i + 2], 16777619);
          h = Math.imul(h ^ d[i + 3], 16777619);
        }
        hash = (h >>> 0).toString(16);
      }
      return {
        canvas: c ? c.width + 'x' + c.height : null,
        css: Math.round(r.width) + 'x' + Math.round(r.height),
        drawn,
        hash,
        fallback: !!fb,
        label: m.getAttribute('aria-label'),
      };
    }),
  };
})()`;

const load = async (scenario) => {
  await win.loadFile(path.join(projectRoot, 'dist', 'index.html'), {
    search: '?audit=' + scenario + '&state=dashboard',
  });
  await wait(1900);
};

const clickNav = async (index) => {
  await js(`(() => { const el = document.querySelectorAll('.nav-item')[${index}]; if (!el) return false; el.click(); return true; })()`);
  await wait(1400);
};

/* Two samples 700ms apart: tells frozen (identical) from animating (different). */
const motion = async (scope) => {
  const a = await js(probe(scope));
  await wait(700);
  const b = await js(probe(scope));
  const pairs = a.medals.map((m, i) => ({
    css: m.css,
    label: m.label,
    canvas: m.canvas,
    drawn: m.drawn,
    fallback: m.fallback,
    frozen: m.hash === b.medals[i].hash,
  }));
  return { scope: scope || '(page)', reduced: a.reduced, count: a.medals.length, medals: pairs };
};

app.whenReady().then(async () => {
  ensureWindow();
  const report = { mode: MODE, dist: path.join(projectRoot, 'dist', 'index.html'), scenes: {} };

  await load('dashboard');
  report.scenes.lobby = await motion(null);
  await shot('lobby');

  await clickNav(1);
  report.scenes.ranked = await motion(null);
  await shot('ranked');

  await load('ranked-result');
  await clickNav(1);
  report.scenes['ranked-result'] = await motion(null);
  await shot('ranked-result');

  await load('lobby-newbie');
  await clickNav(1);
  report.scenes['ranked-empty'] = await motion('.rank-history-empty-visual');
  await shot('ranked-empty');
  /* Focus opens the tip; retry with a click toggle because the card needs a layout pass. */
  let tipOpen = false;
  for (let i = 0; i < 4 && !tipOpen; i++) {
    await js(`(() => { const t = document.querySelector('.rank-tip-trigger'); if (t) t.focus(); return !!t; })()`);
    await wait(600);
    tipOpen = await js(`!!document.querySelector('.rank-tip-card')`);
    if (!tipOpen) {
      await js(`(() => { const t = document.querySelector('.rank-tip-trigger'); if (t) t.click(); return !!t; })()`);
      await wait(600);
      tipOpen = await js(`!!document.querySelector('.rank-tip-card')`);
    }
  }
  report.tipOpened = tipOpen;
  await wait(700);
  report.scenes.ranktip = await motion('.rank-tip-card');
  await shot('ranktip');

  report.console = logs.slice(0, 20);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'verify-final-' + MODE + '.json'), JSON.stringify(report, null, 2));
  console.log('REPORT ' + JSON.stringify(report));
  setTimeout(() => process.exit(0), 80);
});
