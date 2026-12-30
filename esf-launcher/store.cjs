'use strict';

/**
 * 本地持久化：设置 + 登录态。
 *
 * 全部放在 Electron 的 userData 目录（%APPDATA%\ESF 平台），
 * 不能放在安装目录 —— 打包成 asar 之后那里是只读的。
 * JWT 用 safeStorage 加密落盘（Windows 上走 DPAPI，绑定当前用户）。
 */

const fs = require('fs');
const path = require('path');
const { app, safeStorage } = require('electron');

// 平台正式入口：0.6.62 起统一走 HTTPS（Caddy 反代到服务器本机 3000），
// 玩家侧不再出现明文端口，避免登录/令牌在公网裸奔。
const PLATFORM_API_BASE_URL = 'https://119.29.82.217';

// 2026-12-11（用户拍板）：审核版默认连生产 https://119.29.82.217 ——
// 审核时看到的必须就是玩家看到的真实环境。为免复核时误触生产，
// 界面顶栏常驻「审核版 · 生产数据」标识，登录页也写明当前后端。
// 要连本机开发库请显式加 --api-base=http://127.0.0.1:3000（或环境变量 ESF_API_BASE）。
// 正式版（非审核版）默认仍是上面的生产入口，不受影响。
const REVIEW_DEFAULT_API_BASE_URL = 'https://119.29.82.217';
// 审核版上一版（2026-12-09 起）默认连本地开发库，老审核 profile 里存的就是这个地址；
// 换新审核版时把它改回生产入口，免得旧设置把审核留在本机。
const REVIEW_LOCAL_API_BASE_URL = 'http://127.0.0.1:3000';

// 历史上出现过的「平台默认地址」。升级时只有还等于这些值的才改写，
// 玩家手动填过的地址（含自建服务器）原样保留。
const LEGACY_DEFAULT_API_BASE_URLS = [
  'http://119.91.99.176:3000', // 0.4.7 及更早
  'http://119.29.82.217:3000', // 0.4.8 - 0.6.61
];

// 开发/测试版用独立 profile，避免和正式版的登录态、设置、自建服务器混在一起。
// 快捷方式传 --test-profile 即可；正式版不带这个参数，仍用原来的 userData。
const IS_REVIEW_BUILD = process.argv.includes('--review-build') || process.env.ESF_REVIEW_BUILD === '1';
const TEST_PROFILE = process.argv.includes('--test-profile') || IS_REVIEW_BUILD;
const TEST_PROFILE_DIR = IS_REVIEW_BUILD ? 'esf-launcher-review' : 'esf-launcher-test';
// 三开：--instance=a|b|c 各用独立配置目录，否则三个实例会共用同一份 settings/session。
const INSTANCE_SLOT = (() => {
  const found = process.argv.find((a) => a.startsWith('--instance='));
  if (!found) return '';
  return found.slice('--instance='.length).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
})();
const PROFILE_DIR = INSTANCE_SLOT ? `${TEST_PROFILE_DIR}-${INSTANCE_SLOT}` : TEST_PROFILE_DIR;

function argValue(name) {
  const prefix = `--${name}=`;
  const hit = process.argv.find((item) => String(item).startsWith(prefix));
  return hit ? String(hit).slice(prefix.length).trim() : '';
}
// 三开时由 dev-3client.ps1 传入，避免每个 slot 手动维护 settings.json：
// A 用原版目录，B/C 用 dual_<slot>\hl.exe + esf_<slot>。
const GAME_ROOT = argValue('game-root');
// 显式改后端的开关：--api-base=... 优先，其次环境变量 ESF_API_BASE。
// 这里只放地址，不放任何凭据。
const API_BASE_OVERRIDE = argValue('api-base') || String(process.env.ESF_API_BASE || '').trim();

const DEFAULT_SETTINGS = {
  hlPath: '',
  esfModDir: '',
  // 开发测试与审核版都指向本机开发库；正式版走生产入口。
  apiBaseUrl: IS_REVIEW_BUILD ? REVIEW_DEFAULT_API_BASE_URL : (TEST_PROFILE ? 'http://127.0.0.1:3000' : PLATFORM_API_BASE_URL),
  localServerKey: 'fcx-1v1-1',
  updateFeedUrl: '',
  soundEnabled: true,
  compatMode: false,
  lastMap: '',
  renderMode: 'auto',
  renderWidth: 0,
  renderHeight: 0,
  renderWindowed: false,
  reduceMotion: false,
  // 2026-12-30（P0）：启动策略与可观测性开关
  // launchStrategy: auto=先按配置启动，缺参才自愈；shell-only=只用壳；direct-only=只直连真进程
  launchStrategy: 'auto',
  // launchDebugLog: 是否给引擎加 -condebug（连接判定 S1 的本地信号）
  launchDebugLog: true,
  // directLaunchUnsupported: 该游戏目录直连真进程起不来，回退壳启动后记上
  directLaunchUnsupported: false,
};

function baseDir() {
  const dir = TEST_PROFILE
    ? path.join(app.getPath('appData'), PROFILE_DIR)
    : app.getPath('userData');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * 隔离 profile 第一次启动时的种子设置：
 * - 开发测试：复制正式版游戏目录，后端固定本机 3000；
 * - 桌面审核版：复制正式版游戏目录 + 正式后端，审核时看到的就是玩家看到的数据。
 */
function seedTestProfile() {
  if (!TEST_PROFILE) return;
  try {
    if (fs.existsSync(settingsPath())) return;
    // 注意：main.cjs 已把 userData 切到隔离目录，这里要用正式版的目录名取原设置。
    const prodPath = path.join(app.getPath('appData'), 'esf-launcher', 'settings.json');
    let prod = {};
    try {
      prod = JSON.parse(fs.readFileSync(prodPath, 'utf-8'));
    } catch {
      prod = {};
    }
    const seed = {
      ...DEFAULT_SETTINGS,
      hlPath: String(prod.hlPath || ''),
      esfModDir: String(prod.esfModDir || ''),
      localServerKey: String(prod.localServerKey || 'fcx-1v1-1'),
      // 审核版固定连生产入口；不复制玩家手填过的地址。
      apiBaseUrl: IS_REVIEW_BUILD ? REVIEW_DEFAULT_API_BASE_URL : REVIEW_LOCAL_API_BASE_URL,
      updateFeedUrl: '',
      soundEnabled: true,
    };
    fs.writeFileSync(settingsPath(), JSON.stringify(seed, null, 2), 'utf8');
  } catch {
    /* 生成失败就退回默认设置 */
  }
}

function settingsPath() {
  return path.join(baseDir(), 'settings.json');
}

function legacyConfigPath() {
  return path.join(__dirname, 'config.json');
}

function sessionPath() {
  return path.join(baseDir(), 'session.bin');
}

function normalizeSettings(raw) {
  const merged = { ...DEFAULT_SETTINGS, ...(raw || {}) };
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (typeof DEFAULT_SETTINGS[key] === 'string') {
      merged[key] = String(merged[key] || '');
    }
  }
  merged.soundEnabled = merged.soundEnabled !== false;
  merged.compatMode = merged.compatMode === true;
  if (!['auto', 'gl', 'd3d'].includes(merged.renderMode)) merged.renderMode = 'auto';
  merged.renderWidth = clampResolution(merged.renderWidth);
  merged.renderHeight = clampResolution(merged.renderHeight);
  merged.renderWindowed = merged.renderWindowed === true;
  merged.reduceMotion = merged.reduceMotion === true;
  if (!['auto', 'shell-only', 'direct-only'].includes(merged.launchStrategy)) merged.launchStrategy = 'auto';
  merged.launchDebugLog = merged.launchDebugLog !== false;
  merged.directLaunchUnsupported = merged.directLaunchUnsupported === true;
  return merged;
}

function clampResolution(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  if (n === 0) return 0;
  return Math.min(7680, Math.max(640, Math.round(n)));
}

/** 老版本把 config.json 放在安装目录，这里做一次性迁移 */
function migrateLegacyConfig(settings) {
  if (settings.hlPath || settings.esfModDir) return settings;

  try {
    if (!fs.existsSync(legacyConfigPath())) return settings;
    const legacy = JSON.parse(fs.readFileSync(legacyConfigPath(), 'utf-8'));
    if (legacy.hlPath) settings.hlPath = String(legacy.hlPath);
    if (legacy.esfModDir) settings.esfModDir = String(legacy.esfModDir);
  } catch {
    /* 迁移失败不影响启动 */
  }
  return settings;
}

/**
 * 平台入口收敛：老版本把默认后端写进了 settings.json，
 * 升级后仍指向明文端口（119.91.99.176:3000 / 119.29.82.217:3000）。
 * 只改「空值或还是历史默认值」的情况，玩家手动填过的地址原样保留。
 */
function migrateApiBaseUrl(settings) {
  const current = String(settings.apiBaseUrl || '').trim().toLowerCase();
  // 审核版：生产入口与历史默认值一律改成本地开发库，
  // 保证审核版不主动打生产；真要连生产必须显式 --api-base。
  if (
    IS_REVIEW_BUILD &&
    (!current ||
      current === PLATFORM_API_BASE_URL ||
      current === REVIEW_LOCAL_API_BASE_URL ||
      LEGACY_DEFAULT_API_BASE_URLS.includes(current))
  ) {
    settings.apiBaseUrl = REVIEW_DEFAULT_API_BASE_URL;
    return settings;
  }
  if (!current || LEGACY_DEFAULT_API_BASE_URLS.includes(current)) {
    settings.apiBaseUrl = DEFAULT_SETTINGS.apiBaseUrl;
  }
  return settings;
}

function loadSettings() {
  seedTestProfile();
  let raw = {};
  try {
    if (fs.existsSync(settingsPath())) {
      raw = JSON.parse(fs.readFileSync(settingsPath(), 'utf-8'));
    }
  } catch {
    raw = {};
  }

  const settings = migrateApiBaseUrl(migrateLegacyConfig(normalizeSettings(raw)));
  if (INSTANCE_SLOT && GAME_ROOT) {
    const original = INSTANCE_SLOT === 'a';
    settings.esfModDir = path.join(GAME_ROOT, original ? 'esf' : `esf_${INSTANCE_SLOT}`);
    settings.hlPath = original ? path.join(GAME_ROOT, 'hl.exe') : path.join(GAME_ROOT, `dual_${INSTANCE_SLOT}`, 'hl.exe');
  }
  if (API_BASE_OVERRIDE) settings.apiBaseUrl = API_BASE_OVERRIDE;
  try {
    saveSettings(settings);
  } catch {
    /* ignore */
  }
  return settings;
}

function saveSettings(patch) {
  const current = (() => {
    try {
      return JSON.parse(fs.readFileSync(settingsPath(), 'utf-8'));
    } catch {
      return {};
    }
  })();

  const next = normalizeSettings({ ...current, ...(patch || {}) });
  fs.writeFileSync(settingsPath(), JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function saveSession(session) {
  const raw = JSON.stringify(session);
  if (safeStorage.isEncryptionAvailable()) {
    fs.writeFileSync(sessionPath(), safeStorage.encryptString(raw));
    return;
  }
  // 极端情况下（比如某些 Linux 环境）退回明文，并在日志里提示
  fs.writeFileSync(sessionPath(), raw, 'utf8');
  console.warn('[store] safeStorage 不可用，登录态以明文保存');
}

function loadSession() {
  try {
    if (!fs.existsSync(sessionPath())) return null;
    const buffer = fs.readFileSync(sessionPath());
    let raw;
    if (safeStorage.isEncryptionAvailable()) {
      try {
        raw = safeStorage.decryptString(buffer);
      } catch {
        // 可能是明文写的旧文件
        raw = buffer.toString('utf8');
      }
    } else {
      raw = buffer.toString('utf8');
    }
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.token) return null;
    return parsed;
  } catch {
    return null;
  }
}

function clearSession() {
  try {
    fs.rmSync(sessionPath(), { force: true });
  } catch {
    /* ignore */
  }
}

// ================= 玩家自建服务器 =================

function customServersPath() {
  return path.join(baseDir(), 'custom-servers.json');
}

// ================= 资源安装回执 =================

function assetReceiptsPath() {
  return path.join(baseDir(), 'asset-receipts.json');
}

function normalizeReceiptFile(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const filePath = String(raw.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!filePath || filePath.includes('..')) return null;
  return {
    path: filePath.slice(0, 512),
    size: Math.max(0, Number(raw.size) || 0),
    sha256: String(raw.sha256 || '').slice(0, 64),
    existed: raw.existed === true,
    backedUp: raw.backedUp === true,
  };
}

function normalizeAssetReceipt(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = Number(raw.id);
  if (!Number.isFinite(id) || id <= 0) return null;

  let files = Array.isArray(raw.files) ? raw.files.map(normalizeReceiptFile).filter(Boolean) : [];
  if (!files.length && raw.targetPath) {
    const targetPath = String(raw.targetPath).replace(/\\/g, '/').replace(/^\/+/, '');
    if (targetPath) {
      files = [{
        path: targetPath.slice(0, 512),
        size: Math.max(0, Number(raw.bytes) || 0),
        sha256: '',
        existed: raw.backedUp === true,
        backedUp: raw.backedUp === true,
      }];
    }
  }
  if (!files.length) return null;
  const seen = new Set();
  files = files.filter((file) => {
    const key = file.path.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 300);

  return {
    id,
    slug: String(raw.slug || '').trim().slice(0, 80),
    name: String(raw.name || '').trim().slice(0, 80),
    version: String(raw.version || '').trim().slice(0, 24),
    targetPath: files[0].path,
    files,
    bytes: files.reduce((sum, file) => sum + file.size, 0),
    backedUp: files.some((file) => file.backedUp),
    installedAt: String(raw.installedAt || new Date().toISOString()),
  };
}

function loadAssetReceipts() {
  try {
    const parsed = JSON.parse(fs.readFileSync(assetReceiptsPath(), 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeAssetReceipt).filter(Boolean).slice(0, 200);
  } catch {
    return [];
  }
}

function saveAssetReceipt(receipt) {
  const cleaned = normalizeAssetReceipt(receipt);
  if (!cleaned) return null;
  const list = loadAssetReceipts().filter((item) => item.id !== cleaned.id);
  const next = [cleaned, ...list].slice(0, 200);
  fs.writeFileSync(assetReceiptsPath(), JSON.stringify(next, null, 2), 'utf8');
  return cleaned;
}

function removeAssetReceipt(id) {
  const list = loadAssetReceipts();
  const next = list.filter((item) => Number(item.id) !== Number(id));
  fs.writeFileSync(assetReceiptsPath(), JSON.stringify(next, null, 2), 'utf8');
  return next.length !== list.length;
}

function normalizeCustomServer(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const address = String(raw.address || '').trim();
  if (!/^[0-9A-Za-z.-]{3,64}:\d{2,5}$/.test(address)) return null;
  return {
    name: String(raw.name || '').trim().slice(0, 48) || address,
    address,
    addedAt: String(raw.addedAt || new Date().toISOString()),
  };
}

function loadCustomServers() {
  try {
    const parsed = JSON.parse(fs.readFileSync(customServersPath(), 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeCustomServer).filter(Boolean).slice(0, 50);
  } catch {
    return [];
  }
}

function saveCustomServers(list) {
  const cleaned = (Array.isArray(list) ? list : [])
    .map(normalizeCustomServer)
    .filter(Boolean)
    .slice(0, 50);

  // 同一个地址只留一条
  const seen = new Set();
  const unique = cleaned.filter((item) => {
    if (seen.has(item.address)) return false;
    seen.add(item.address);
    return true;
  });

  fs.writeFileSync(customServersPath(), JSON.stringify(unique, null, 2), 'utf8');
  return unique;
}

module.exports = {
  DEFAULT_SETTINGS,
  loadSettings,
  saveSettings,
  saveSession,
  loadSession,
  clearSession,
  loadCustomServers,
  saveCustomServers,
  loadAssetReceipts,
  saveAssetReceipt,
  removeAssetReceipt,
  baseDir,
  settingsPath,
  sessionPath,
  customServersPath,
  assetReceiptsPath,
};
