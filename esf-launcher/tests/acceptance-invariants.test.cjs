'use strict';

// 2026-12-15 · 最近一轮验收反馈的回归护栏（纯 Node，无新依赖）。
// 防止再出现“state 有了但浮层默认不显示”、雷达多一行详细数据、p3/p5 退回硬边长方块、
// Steam 文案又变成“换整合包”，或登录/注册新美术素材被静态占位取代。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function openingTags(source, tag) {
  const out = [];
  const re = new RegExp('<' + tag + '(?=[\\s>/])', 'g');
  let m;
  while ((m = re.exec(source))) {
    let i = m.index + tag.length + 1;
    let quote = null;
    let braces = 0;
    for (; i < source.length; i += 1) {
      const ch = source[i];
      if (quote) { if (ch === '\\') i += 1; else if (ch === quote) quote = null; continue; }
      if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
      if (ch === '{') { braces += 1; continue; }
      if (ch === '}') { braces -= 1; continue; }
      if (ch === '>' && braces === 0) { out.push(source.slice(m.index, i + 1)); break; }
    }
  }
  return out;
}

function hasBareOpenProp(tag) {
  const attrs = tag.slice(tag.indexOf(' ') + 1, -1);
  return /(?:^|\s)open(?:\s|=)/.test(attrs);
}

function cssBlock(css, selector) {
  const i = css.indexOf(selector + ' {');
  assert.ok(i >= 0, 'missing CSS block: ' + selector);
  const start = css.indexOf('{', i) + 1;
  const end = css.indexOf('}', start);
  return css.slice(start, end);
}

test('Pop 默认关闭时：三个调用点都必须显式 open，并仍由各自 state 守卫', () => {
  const overlay = read('src/components/Overlay.jsx');
  assert.match(overlay, /export function Pop\(\{\s*open = false/);
  assert.match(overlay, /if \(!open\) return null/);
  const radar = read('src/components/RadarBadge.jsx');
  const side = read('src/components/MemberSidebar.jsx');
  const all = [...openingTags(radar, 'Pop'), ...openingTags(side, 'Pop')];
  assert.equal(all.length, 3, '当前只有 3 个 Pop 调用点；新增调用也要逐一只读它的守卫');
  for (const tag of all) assert.equal(hasBareOpenProp(tag), true, 'Pop 调用必须有 open: ' + tag.replace(/\s+/g, ' ').slice(0, 90));
  const squash = (s) => s.replace(/\s+/g, ' ');
  assert.ok(squash(radar).includes('{open && createPortal('), '雷达详情必须受 open state 控制');
  assert.ok(squash(side).includes('{profile && createPortal('), '成员资料 Pop 必须受 profile state 控制');
  assert.ok(squash(side).includes('{menu && createPortal('), '成员菜单 Pop 必须受 menu state 控制');
  assert.ok(radar.includes('onClose={() => setOpen(false)}'));
});

test('龙珠雷达属性：任意状态输入都有 7 条非空的真实详情，okCount 与逐项布尔一致', async () => {
  const mod = await import(pathToFileURL(path.join(ROOT, 'src/lib/radarNodes.js')).href);
  assert.deepEqual(mod.RADAR_KEYS, ['api', 'db', 'dir', 'mod', 'servers', 'presence', 'update']);
  let seed = 0x7ad4a;
  const rand = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
  const choose = (arr) => arr[Math.floor(rand() * arr.length)];
  for (let i = 0; i < 250; i += 1) {
    const dbUp = rand() < 0.6;
    const hasBackend = rand() < 0.86;
    const backend = hasBackend ? { ok: rand() < 0.58, db: dbUp ? 'up' : 'down', version: choose([undefined, '', '0.6.69', '1.2.3']), message: choose([undefined, '', '连接超时', '接口异常']) } : undefined;
    const hasGameDir = rand() < 0.5;
    const hasMod = rand() < 0.5;
    const settings = hasMod ? { esfModDir: 'C:/Games/Half-Life/esf' } : choose([{}, undefined]);
    const serversOnline = choose([-3, 0, 1, 2, 13, 100]);
    const presenceOk = rand() < 0.8;
    const hasUpdate = rand() < 0.3;
    const updateInfo = choose([undefined, null, { hasUpdate, latest: choose(['', '0.7.0']), current: choose(['', '0.6.69']) }]);
    const nodes = mod.buildRadarNodes({ backend, hasGameDir, settings, serversOnline, presenceOk, updateInfo });
    assert.deepEqual(nodes.map((n) => n.key), mod.RADAR_KEYS);
    for (const n of nodes) {
      assert.equal(typeof n.label, 'string'); assert.ok(n.label.length > 0);
      assert.equal(typeof n.detail, 'string'); assert.ok(n.detail.length > 0, n.key + ' detail must not be empty');
      assert.doesNotMatch(n.detail, /undefined|null|NaN/);
    }
    const by = Object.fromEntries(nodes.map((n) => [n.key, n]));
    assert.equal(by.api.ok, Boolean(backend && backend.ok));
    assert.equal(by.db.ok, Boolean(backend && backend.db === 'up'));
    assert.equal(by.dir.ok, hasGameDir); assert.equal(by.mod.ok, Boolean(settings && settings.esfModDir));
    assert.equal(by.servers.ok, serversOnline > 0); assert.equal(by.presence.ok, presenceOk);
    assert.equal(by.update.ok, !(updateInfo && updateInfo.hasUpdate));
    if (by.api.ok && backend.version) assert.ok(by.api.detail.includes(backend.version));
    if (by.api.ok === false && backend && backend.message) assert.equal(by.api.detail, backend.message);
    if (serversOnline > 0) assert.ok(by.servers.detail.includes(String(serversOnline))); else assert.ok(by.servers.detail.includes('暂无'));
    if (by.update.ok && updateInfo && updateInfo.current) assert.ok(by.update.detail.includes(updateInfo.current));
    assert.equal(mod.radarOkCount(nodes), nodes.filter((n) => n.ok).length);
  }
  for (const bad of [undefined, null, '', 'x', 123, {}, 'ONLINE']) assert.equal((await import(pathToFileURL(path.join(ROOT, 'src/lib/presenceMode.js')).href)).normalizePresence(bad), 'online');
});

test('p3/p5 圆角透明：样式按环境/在线色混色，不退回方形标签', async () => {
  const mod = await import(pathToFileURL(path.join(ROOT, 'src/lib/presenceMode.js')).href);
  const css = read('src/styles/lbx-polish.css');
  const feed = cssBlock(css, '.feed .feed-history');
  assert.match(feed, /border-radius:\s*999px/); assert.match(feed, /var\(--amber\)/);
  assert.match(feed, /backdrop-filter:\s*blur/); assert.match(feed, /--lbx-shadow/);
  const card = cssBlock(css, '.member-self.member-self--v2');
  assert.match(card, /border-radius:\s*20px/); assert.match(card, /backdrop-filter:\s*blur/);
  assert.match(card, /var\(--member-presence\)/);
  for (const m of mod.PRESENCE_MODES) {
    const block = cssBlock(css, '.member-self--v2[data-presence="' + m.id + '"]');
    const found = block.match(/--member-presence:\s*(#[0-9a-fA-F]{6})/);
    assert.ok(found, 'missing presence CSS color for ' + m.id);
    assert.equal(found[1].toLowerCase(), m.color.toLowerCase());
  }
  assert.match(cssBlock(css, '.member-self--v2 .member-self-status'), /border-radius:\s*999px/);
  assert.match(cssBlock(css, '.member-self--v2 .member-self-status'), /background:[\s\S]*var\(--member-presence\)/);
  assert.match(cssBlock(css, '.member-self--v2 .member-self-meta > small'), /border-radius:\s*999px/);
  assert.ok(read('src/components/MemberSidebar.jsx').includes('className="member-self member-self--v2" data-presence={presence}'));
});

test('Steam 设置说明给出正确路径，且源码不留“Steam 正版目录打不开”旧建议', () => {
  const sd = read('src/components/SettingsDrawer.jsx');
  assert.ok(sd.includes('Steam 正版目录可以直接启动，不需要换整合包'));
  assert.ok(sd.includes('选到含 hl.exe 和 esf 的 Half-Life 文件夹即可'));
  const files = [];
  const walk = (dir) => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, entry.name); if (entry.isDirectory()) walk(full); else if (/\.(jsx?|cjs|css)$/.test(entry.name)) files.push(full); } };
  walk(path.join(ROOT, 'src'));
  for (const f of ['main.cjs', 'preload.js', 'api.cjs']) files.push(path.join(ROOT, f));
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    for (const bad of ['Steam 正版目录打不开', '不支持 Steam', '不支持Steam', 'Steam目录打不开', '需要整合包自带引擎']) assert.ok(!text.includes(bad), path.relative(ROOT, f) + ' still contains ' + bad);
  }
  assert.ok(read('main.cjs').includes('Steam 正版目录的本地文件也能正常启动'));
});

test('神龙登录/注册美术接入：根类、素材 WebP 与减少动态效果规则保留', () => {
  for (const [file, img, cls, source] of [
    ['src/components/LoginPage.jsx', 'src/assets/auth-login-shenron.webp', 'auth-screen auth-screen--login', 'login-shenron-bg.webp'],
    ['src/components/RegisterPage.jsx', 'src/assets/auth-register-shenron.webp', 'auth-screen auth-screen--register', 'register-shenron-gateway-bg.webp'],
  ]) {
    const page = read(file); const buf = fs.readFileSync(path.join(ROOT, img));
    assert.ok(page.includes('auth-' + (img.includes('login') ? 'login' : 'register') + '-shenron.webp'));
    assert.ok(page.includes(cls)); assert.ok(!page.includes('stage-' + (img.includes('login') ? 'login' : 'register') + '.webp'));
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'RIFF'); assert.equal(buf.subarray(8, 12).toString('ascii'), 'WEBP'); assert.ok(buf.length > 250000, source + ' size looks wrong');
  }
  const art = read('src/styles/auth-art.css');
  assert.match(art, /auth-screen--login/); assert.match(art, /auth-screen--register/); assert.match(art, /authShenronBreathe/);
  assert.match(art, /prefers-reduced-motion/); assert.match(art, /is-static-motion \.auth-screen \.auth-veil\s*\{\s*animation:\s*none/);
  assert.ok(read('src/App.jsx').includes("import './styles/auth-art.css'"));
});

test('三态状态图标：选择器圆盘与成员状态条共用 PresenceGlyph，三模式不重复且尊重降动效', () => {
  const glyph = read('src/components/PresenceGlyph.jsx');
  const picker = read('src/components/LeiBoxStatusPicker.jsx');
  const side = read('src/components/MemberSidebar.jsx');
  const css = read('src/styles/lbx-polish.css');
  assert.ok(glyph.includes('viewBox="0 0 32 32"'));
  assert.ok(glyph.includes('stroke="currentColor"'));
  for (const mode of ['online', 'focus', 'dnd']) {
    assert.ok(glyph.includes("mode === '" + mode + "'"), 'missing glyph branch ' + mode);
    assert.equal((glyph.match(new RegExp("mode === '" + mode + "'", 'g')) || []).length, 1);
  }
  assert.ok(picker.includes("import PresenceGlyph from './PresenceGlyph';"));
  assert.ok(picker.includes('<PresenceGlyph mode={item.id} size={24} />'));
  assert.equal(picker.includes('<span className="lbx-status-orb__disc"><i /></span>'), false, '状态圆盘不能退回纯色点');
  assert.ok(side.includes("import PresenceGlyph from './PresenceGlyph';"));
  assert.ok(side.includes('<PresenceGlyph mode={presence} size={14} />'));
  assert.ok(side.includes('member-self-status__text'));
  assert.ok(side.includes("当前头像状态：${presenceMeta(presence).label}"));
  for (const hex of ['#6df0b7', '#ffd078', '#ff8f97']) assert.ok(css.includes(hex), 'missing state glyph color ' + hex);
  assert.match(css, /@keyframes presenceGlyphRing/);
  assert.match(css, /\.app-root\.is-static-motion \.presence-glyph__ring\s*\{\s*animation:\s*none/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]{0,200}\.presence-glyph__ring\s*\{\s*animation:\s*none/);
});