/**
 * 验证设置宫格的键盘游走与焦点归还（方向键 / Home / End）。
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { app, BrowserWindow } = require('electron');

const profileDir = path.join(os.tmpdir(), 'esf-kbd-' + process.pid);
app.setPath('userData', profileDir);
app.on('will-quit', () => {
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch { /* 临时目录 */ }
});

process.env.MOCK_STATE = 'dashboard';
process.env.MOCK_SCENARIO = 'dashboard';
process.env.MOCK_ROLE = 'owner';

app.disableHardwareAcceleration();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1320, height: 900, show: true, frame: false, backgroundColor: '#06070b',
    webPreferences: {
      preload: path.join(__dirname, 'mock-preload.cjs'),
      contextIsolation: true, sandbox: false, nodeIntegration: false, backgroundThrottling: false,
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.moveTop();
  await win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  await sleep(2200);
  await win.webContents.executeJavaScript("document.querySelector('.user-chip').click()");
  await sleep(900);

  const focused = () => win.webContents.executeJavaScript(
    "(() => { const a = document.activeElement; const cards = Array.from(document.querySelectorAll('.settings-grid-card')); const i = cards.indexOf(a); return { index: i, label: i >= 0 ? cards[i].querySelector('b').textContent : null }; })()"
  );

  const press = async (key) => {
    await win.webContents.executeJavaScript(
      "(() => { const el = document.querySelector('.settings-grid-card'); el.focus(); const ev = new KeyboardEvent('keydown', { key: '" + key + "', bubbles: true, cancelable: true }); el.dispatchEvent(ev); return true; })()"
    );
    await sleep(250);
  };

  await press('ArrowRight');
  console.log('after ArrowRight ->', JSON.stringify(await focused()));
  await press('ArrowDown');
  console.log('after ArrowDown  ->', JSON.stringify(await focused()));
  await press('End');
  console.log('after End        ->', JSON.stringify(await focused()));
  await press('Home');
  console.log('after Home       ->', JSON.stringify(await focused()));

  // 回车进分区，再返回：焦点应回到原来那张卡
  await win.webContents.executeJavaScript("document.querySelector('.settings-grid-card').click()");
  await sleep(600);
  const inSection = await win.webContents.executeJavaScript(
    "({ view: document.querySelector('.settings-detail-title')?.textContent.trim() || null, sections: document.querySelectorAll('.settings-section:not(.is-hidden)').length })"
  );
  console.log('in section ->', JSON.stringify(inSection));
  await win.webContents.executeJavaScript("document.querySelector('.settings-back').click()");
  await sleep(700);
  console.log('back to grid, focus ->', JSON.stringify(await focused()));

  console.log('DONE');
  setTimeout(() => process.exit(0), 50);
});
