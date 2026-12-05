'use strict';
/* 审核版专用：打开「设计对照」窗口（重设计骨架稿 / 设计稿 + 现有组件映射）。
   只在 --review-build 下由 main.cjs 调用；发版包不含本文件，main.cjs 也不会在非审核版 require 它。 */
const path = require('path');
const fs = require('fs');
const { BrowserWindow } = require('electron');

const DESIGN_DIR = path.join(__dirname, 'design');
const ENTRY = path.join(DESIGN_DIR, 'viewer.html');

let win = null;

function open() {
  if (!fs.existsSync(ENTRY)) {
    throw new Error('缺少 ' + ENTRY + '（先跑 npm run review:build）');
  }
  if (win && !win.isDestroyed()) {
    win.show();
    win.focus();
    return win;
  }
  win = new BrowserWindow({
    width: 640,
    height: 940,
    minWidth: 460,
    minHeight: 560,
    title: '设计对照 · 重设计骨架',
    backgroundColor: '#0a0b10',
    autoHideMenuBar: true,
    alwaysOnTop: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.loadFile(ENTRY);
  win.on('closed', () => { win = null; });
  return win;
}

module.exports = { open, DESIGN_DIR, ENTRY };
