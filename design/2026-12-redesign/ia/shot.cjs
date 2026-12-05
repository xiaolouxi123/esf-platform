/* 一次性截图：electron shot.cjs <html> <out.png> [width] [height] [--dsf=1.5]
   任何异常都要打印并退出，避免进程挂住（上一版没有 catch，跑 180 秒无输出） */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { app, BrowserWindow } = require('electron');

const args = process.argv.slice(2).filter((v) => !v.startsWith('--'));
const flag = (name, fb) => {
  const hit = process.argv.find((v) => v.startsWith('--' + name + '='));
  return hit ? hit.slice(name.length + 3) : fb;
};
const html = args[0];
const out = args[1];
const w = Number(args[2] || 1240);
const h = Number(args[3] || 1400);
const dsf = Number(flag('dsf', '1'));

function bail(msg, err) {
  console.log('FAILED ' + msg + (err ? ' :: ' + String(err && err.stack ? err.stack : err) : ''));
  setTimeout(() => process.exit(1), 80);
}
process.on('uncaughtException', (e) => bail('uncaughtException', e));
process.on('unhandledRejection', (e) => bail('unhandledRejection', e));
setTimeout(() => bail('timeout 90s'), 90000);

if (!html || !out) bail('usage: shot.cjs <html> <out.png> [w] [h] [--dsf=1.5]');

const profileDir = path.join(os.tmpdir(), 'esf-ia-' + process.pid);
app.setPath('userData', profileDir);
app.on('will-quit', () => { try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {} });
app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  try {
    console.log('html', path.resolve(html), 'out', path.resolve(out), w + 'x' + h, 'dsf', dsf);
    const win = new BrowserWindow({
      width: Math.round(w * dsf),
      height: Math.round(h * dsf),
      show: true,
      frame: false,
      backgroundColor: '#07090d',
      enableLargerThanScreen: true,
      webPreferences: { contextIsolation: true, sandbox: false, nodeIntegration: false, backgroundThrottling: false, zoomFactor: dsf }
    });
    win.webContents.on('did-fail-load', (_e, code, desc, url) => console.log('did-fail-load', code, desc, url));
    win.webContents.on('console-message', (_e, level, m) => { if (level >= 2) console.log('console', level, String(m).slice(0, 200)); });
    await win.loadFile(path.resolve(html));
    console.log('loaded');
    await win.webContents.executeJavaScript('document.fonts ? document.fonts.ready.then(function () { return true; }) : true');
    const need = await win.webContents.executeJavaScript('Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)');
    console.log('scrollHeight', need);
    const tall = Math.min(8000, Math.ceil(need + 8));
    if (dsf !== 1) win.webContents.setZoomFactor(dsf);
    win.setBounds({ x: 0, y: 0, width: Math.round(w * dsf), height: Math.round(tall * dsf) });
    await new Promise((r) => setTimeout(r, 500));
    const image = await win.webContents.capturePage();
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(path.resolve(out), image.toPNG());
    const s = image.getSize();
    console.log('saved', out, s.width + 'x' + s.height, 'need', need);
    setTimeout(() => process.exit(0), 150);
  } catch (err) {
    bail('run', err);
  }
});
