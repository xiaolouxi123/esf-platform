/**
 * 量几个硬指标：左轨标签有没有被图标压住、提示条有没有挡住成员栏、
 * 设置宫格是不是还是 3×3、Steam 那条提示有没有上样式。
 * 用法：node_modules\\.bin\\electron scripts\\measure-ui-polish.cjs
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { app, BrowserWindow } = require('electron');

const profileDir = path.join(os.tmpdir(), 'esf-measure-' + process.pid);
app.setPath('userData', profileDir);
app.on('will-quit', () => {
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch { /* 临时目录 */ }
});

process.env.MOCK_STATE = 'dashboard';
process.env.MOCK_SCENARIO = 'dashboard';
process.env.MOCK_ROLE = 'owner';
process.env.MOCK_HL_PATH = 'C:\\Steam\\steamapps\\common\\Half-Life\\hl.exe';

app.disableHardwareAcceleration();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1320,
    height: 900,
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
  await win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  await sleep(2200);

  // 打开设置面板（宫格 → 游戏目录分区），Steam 提示才会渲染
  await win.webContents.executeJavaScript("document.querySelector('.user-chip').click()");
  await sleep(1200);

  const measure = async (label, expression) => {
    const value = await win.webContents.executeJavaScript(expression);
    console.log(label + ' = ' + JSON.stringify(value));
  };

  // 1) 左轨：每个格子的图标与文字有没有重叠
  await measure('railTiles',
    `(() => Array.from(document.querySelectorAll('.game-rail .game-tile')).map((tile) => {
       const img = tile.querySelector('img');
       const label = tile.querySelector('small');
       if (!label) return null;
       const ir = img ? img.getBoundingClientRect() : null;
       const lr = label.getBoundingClientRect();
       return {
         label: label.textContent.trim(),
         imgBottom: ir ? Math.round(ir.bottom) : null,
         labelTop: Math.round(lr.top),
         overlap: ir ? Math.round(ir.bottom - lr.top) : null,
         labelClipped: label.scrollWidth > label.clientWidth + 1,
       };
     }).filter(Boolean))()`
  );

  // 2) 提示条：位置与成员栏是否重叠
  await measure('toastVsMembers',
    `(() => {
       const toast = document.querySelector('.toast-stack');
       const panel = document.querySelector('.member-sidebar');
       if (!toast) return null;
       const tr = toast.getBoundingClientRect();
       const pr = panel ? panel.getBoundingClientRect() : null;
       return {
         toastRight: Math.round(tr.right),
         panelLeft: pr ? Math.round(pr.left) : null,
         overlapsPanel: pr ? tr.right > pr.left : false,
       };
     })()`
  );

  // 3) 设置宫格：列数与卡片数
  await measure('settingsGrid',
    `(() => {
       const cards = Array.from(document.querySelectorAll('.settings-grid-card'));
       if (!cards.length) return null;
       const tops = new Set(cards.map((c) => Math.round(c.getBoundingClientRect().top)));
       const lefts = new Set(cards.map((c) => Math.round(c.getBoundingClientRect().left)));
       const grid = document.querySelector('.settings-grid');
       return { count: cards.length, rows: tops.size, cols: lefts.size,
                templateCols: grid ? getComputedStyle(grid).gridTemplateColumns : null,
                statusLines: document.querySelectorAll('.settings-grid-status').length };
     })()`
  );

  // 4) Steam 提示：有没有上样式（边框/底色）
  await measure('steamWarn',
    `(() => {
       const warn = document.querySelector('.field-warn');
       if (!warn) return null;
       const cs = getComputedStyle(warn);
       const svg = warn.querySelector('svg');
       return {
         display: cs.display,
         borderTopWidth: cs.borderTopWidth,
         borderTopColor: cs.borderTopColor,
         backgroundColor: cs.backgroundColor,
         iconFlex: svg ? getComputedStyle(svg).flex : null,
       };
     })()`
  );

  // 5) 成员栏：状态分布行与地图中文名
  await measure('memberPanel',
    `(() => {
       const bd = document.querySelector('.member-breakdown');
       const acts = Array.from(document.querySelectorAll('.member-row-activity')).map((e) => e.textContent.trim());
       return { breakdown: bd ? bd.textContent.replace(/\\s+/g, ' ').trim() : null, activities: acts };
     })()`
  );

  console.log('DONE');
  setTimeout(() => process.exit(0), 50);
});
