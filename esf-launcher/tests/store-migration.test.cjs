'use strict';

/**
 * 平台入口迁移测试：升级后不能再让玩家停在明文端口上。
 *
 * store.cjs 依赖 electron，这里只替换 app.getPath / safeStorage，
 * 设置文件写在临时目录，不会碰真实 userData。
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const Module = require('module');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'esf-store-'));
const userDataDir = path.join(tmpRoot, 'userData');
const appDataDir = path.join(tmpRoot, 'appData');
fs.mkdirSync(userDataDir, { recursive: true });
fs.mkdirSync(appDataDir, { recursive: true });

const electronStub = {
  app: {
    getPath: (name) => (name === 'appData' ? appDataDir : userDataDir),
    getVersion: () => '0.0.0-test',
    getName: () => 'esf-launcher',
    isPackaged: false,
    on: () => {},
    whenReady: async () => {},
    quit: () => {},
    getAppPath: () => tmpRoot,
  },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value) => Buffer.from(value, 'utf8'),
    decryptString: (buffer) => buffer.toString('utf8'),
  },
};

const originalLoad = Module._load;
Module._load = function patched(request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};

const store = require('../store.cjs');

const settingsFile = path.join(userDataDir, 'settings.json');
const PLATFORM_HTTPS = 'https://119.29.82.217';
const LEGACY_HTTP_217 = 'http://119.29.82.217:3000';
const LEGACY_HTTP_176 = 'http://119.91.99.176:3000';

function writeSettings(patch) {
  fs.writeFileSync(settingsFile, JSON.stringify({ hlPath: 'C:\\game\\hl.exe', ...patch }, null, 2), 'utf8');
}

function currentApiBaseUrl() {
  return JSON.parse(fs.readFileSync(settingsFile, 'utf8')).apiBaseUrl;
}

const cases = [];

function check(name, run) {
  cases.push({ name, run });
}

check('默认入口是 HTTPS', () => {
  writeSettings({ apiBaseUrl: '' });
  const settings = store.loadSettings();
  assert.equal(settings.apiBaseUrl, PLATFORM_HTTPS);
  assert.equal(currentApiBaseUrl(), PLATFORM_HTTPS);
});

check('0.4.8-0.6.61 的明文默认值升级到 HTTPS', () => {
  writeSettings({ apiBaseUrl: LEGACY_HTTP_217 });
  assert.equal(store.loadSettings().apiBaseUrl, PLATFORM_HTTPS);
});

check('0.4.7 及更早的明文默认值升级到 HTTPS', () => {
  writeSettings({ apiBaseUrl: LEGACY_HTTP_176 });
  assert.equal(store.loadSettings().apiBaseUrl, PLATFORM_HTTPS);
});

check('带空格的旧默认值也能识别', () => {
  writeSettings({ apiBaseUrl: `  ${LEGACY_HTTP_217}  ` });
  assert.equal(store.loadSettings().apiBaseUrl, PLATFORM_HTTPS);
});

check('玩家手填地址原样保留', () => {
  writeSettings({ apiBaseUrl: 'http://192.168.1.20:3000' });
  assert.equal(store.loadSettings().apiBaseUrl, 'http://192.168.1.20:3000');
});

check('自建服务器的 HTTPS 地址原样保留', () => {
  writeSettings({ apiBaseUrl: 'https://esf.example.com' });
  assert.equal(store.loadSettings().apiBaseUrl, 'https://esf.example.com');
});

check('已经是新入口时重复升级不改变', () => {
  writeSettings({ apiBaseUrl: PLATFORM_HTTPS });
  assert.equal(store.loadSettings().apiBaseUrl, PLATFORM_HTTPS);
});

async function main() {
  let failed = 0;
  for (const item of cases) {
    try {
      await item.run();
      console.log(`ok - ${item.name}`);
    } catch (err) {
      failed += 1;
      console.error(`not ok - ${item.name}: ${err.message}`);
    }
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
  if (failed) {
    console.error(`${failed}/${cases.length} 项失败`);
    process.exitCode = 1;
  }
}

main();
