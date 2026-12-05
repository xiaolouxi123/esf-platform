/* ESF 平台 · 重设计原型 —— 渲染、浮层、巡览与启动
   入口位置与信息架构不动：顶栏 7 项 / 左轨 4 工具 + 底部雷达·设置·退出 / 右侧成员栏 / 状态栏 */

const STATE = {
  page: 'lobby', overlay: null, fidelity: 'full', capture: false,
  tourIndex: -1, overlayOpen: false, cursorPos: null, prevCursor: null,
  pressEl: null, stageZoom: 1, warnings: [], toastTimer: 0
};
const FULL_PAGES = { channel: true, dm: true };
const ART = '../../../esf-launcher/src/assets/';

/* 舞台：游玩类页面用海报（各取不同裁切），工具与聊天页用安静舞台 */
const GLOW = {
  warm: 'radial-gradient(60% 50% at 8% 0%, rgba(255,138,31,0.16), transparent 70%), radial-gradient(50% 45% at 100% 100%, rgba(63,208,255,0.10), transparent 70%)',
  cool: 'radial-gradient(60% 50% at 10% 0%, rgba(63,208,255,0.14), transparent 70%), radial-gradient(50% 45% at 100% 100%, rgba(255,138,31,0.08), transparent 70%)',
  violet: 'radial-gradient(60% 50% at 12% 0%, rgba(183,157,255,0.14), transparent 70%), radial-gradient(50% 45% at 100% 100%, rgba(255,138,31,0.08), transparent 70%)',
  none: 'none'
};
const STAGE = {
  login: { img: 'hero-dragon.webp', pos: '72% 42%', zoom: 1.06, glow: 'warm' },
  register: { img: 'login-bg.jpg', pos: '64% 62%', bright: 1.55, glow: 'warm' },
  lobby: { img: 'hero-dragon.webp', pos: '62% 28%', glow: 'warm' },
  ranked: { img: 'hero-dragon.webp', pos: '84% 12%', zoom: 1.16, glow: 'warm' },
  challenges: { img: 'login-bg.jpg', pos: '28% 56%', glow: 'cool' },
  room: { img: 'login-bg.jpg', pos: '72% 72%', glow: 'cool' },
  servers: { img: 'login-bg.jpg', pos: '50% 100%', bright: 0.82, glow: 'cool' },
  assets: { img: 'hero-dragon.webp', pos: '8% 76%', zoom: 1.3, bright: 0.78, glow: 'violet' },
  admin: { img: null, glow: 'none' },
  channel: { img: null, glow: 'none' },
  dm: { img: null, glow: 'none' },
  plugins: { img: null, glow: 'none' }
};

function warn(msg) { if (STATE.warnings.indexOf(msg) < 0) STATE.warnings.push(msg); }

function applyStage(page) {
  const cfg = STAGE[page] || STAGE.lobby;
  const art = document.getElementById('stageArt');
  const glow = document.getElementById('stageGlow');
  if (cfg.img) {
    art.style.backgroundImage = 'url("' + ART + cfg.img + '")';
    art.style.backgroundPosition = cfg.pos || '50% 50%';
    art.style.filter = cfg.bright ? 'brightness(' + cfg.bright + ')' : '';
    art.style.display = '';
  } else {
    art.style.backgroundImage = 'none';
    art.style.display = 'none';
  }
  glow.style.background = GLOW[cfg.glow || 'warm'];
  STATE.stageZoom = cfg.zoom || 1;
}

function render(page) {
  STATE.page = page;
  const app = document.getElementById('app');
  closeOverlay();
  STATE.overlayOpen = false;
  if (typeof AUTH !== 'undefined' && AUTH[page]) {
    app.className = 'app is-auth';
    app.innerHTML = AUTH[page]();
  } else {
    app.className = 'app';
    app.innerHTML = shell(page);
    const content = document.getElementById('content');
    const inner = document.getElementById('inner');
    if (FULL_PAGES[page]) content.classList.add('is-full');
    inner.innerHTML = PAGES[page] ? PAGES[page]()
      : '<div class="notice is-bad">页面未定义：' + page + '</div>';
    content.scrollTop = 0;
  }
  applyStage(page);
}

function overlayRoot() { return document.getElementById('overlay'); }

function openOverlay(name, opts) {
  const root = overlayRoot();
  if (typeof OVERLAYS === 'undefined' || !OVERLAYS[name]) { warn('未定义的浮层：' + name); return false; }
  const def = OVERLAYS[name](opts || {});
  root.innerHTML = (def.dim === false ? '' : '<div class="backdrop" data-close></div>') + def.el;
  STATE.overlay = name;
  root.style.opacity = '';
  const pop = root.querySelector('.pop');
  if (pop && def.anchor) {
    const a = document.querySelector(def.anchor);
    if (a) {
      const r = a.getBoundingClientRect();
      const w = pop.offsetWidth || 288;
      const left = def.side === 'left' ? r.right + 14 : r.left - w - 14;
      const top = Math.max(8, Math.min(window.innerHeight - 36 - pop.offsetHeight, r.top - 8));
      pop.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, left)) + 'px';
      pop.style.top = top + 'px';
      const arrow = Math.max(16, Math.min(pop.offsetHeight - 16, r.top + r.height / 2 - top));
      pop.style.setProperty('--arrow-y', arrow.toFixed(1) + 'px');
    } else { warn('锚点未找到：' + def.anchor); }
  }
  const navSettings = document.querySelector('[data-nav="settings"]');
  if (navSettings && name === 'settings') navSettings.classList.add('is-active');
  applyEnter(1);
  return true;
}

function closeOverlay() {
  const root = overlayRoot();
  root.innerHTML = '';
  root.style.opacity = '';
  STATE.overlay = null;
  const navSettings = document.querySelector('[data-nav="settings"]');
  if (navSettings) navSettings.classList.remove('is-active');
}

/* 浮层入场：只动 opacity 与自身位移，保证可寻帧 */
function applyEnter(a) {
  const root = overlayRoot();
  const bd = root.querySelector('.backdrop');
  if (bd) bd.style.opacity = String(a);
  const sheet = root.querySelector('.sheet');
  if (sheet) sheet.style.transform = 'translate(-50%, calc(-50% + ' + ((1 - a) * 12).toFixed(2) + 'px))';
  const drawer = root.querySelector('.drawer');
  if (drawer) drawer.style.transform = 'translateX(' +
    ((1 - a) * (drawer.classList.contains('is-left') ? -28 : 28)).toFixed(2) + 'px)';
  const pop = root.querySelector('.pop');
  if (pop) pop.style.opacity = String(a);
}

function toast(msg) {
  let box = document.getElementById('toasts');
  if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.appendChild(box); }
  box.innerHTML = '<div class="toast">' + icon('check', 14) + msg + '</div>';
  clearTimeout(STATE.toastTimer);
  STATE.toastTimer = setTimeout(function () { box.innerHTML = ''; }, 2200);
}

function parseOpts(s) {
  const o = {};
  if (!s) return o;
  s.split(',').forEach(function (kv) {
    const p = kv.split('=');
    if (p.length === 2) o[p[0]] = (p[1] === '0' || p[1] === 'false') ? false : p[1];
  });
  return o;
}

/* 建议补充项：现状 onLogout 直接登出（App.jsx:216），没有二次确认。文案只写可验证事实。 */
const LOGOUT_CONFIRM = {
  title: '退出登录？', desc: '退出后需要重新登录才能回到大厅。', ok: '退出登录', danger: true
};

function onClick(e) {
  const t = e.target.closest('[data-nav],[data-rail],[data-overlay],[data-close],[data-act]');
  if (!t) return;
  if (t.hasAttribute('data-close')) { closeOverlay(); return; }
  const nav = t.getAttribute('data-nav');
  const rail = t.getAttribute('data-rail');
  const ov = t.getAttribute('data-overlay');
  const act = t.getAttribute('data-act');
  if (nav === 'settings') { openOverlay('settings'); return; }
  if (nav) { render(nav); return; }
  if (rail === 'map') { if (STATE.overlay === 'map') { closeOverlay(); } else { openOverlay('map'); } return; }
  if (rail === 'settings') { openOverlay('settings'); return; }
  if (rail === 'radar') { openOverlay('radar'); return; }
  if (rail === 'logout') { openOverlay('confirm', LOGOUT_CONFIRM); return; }
  if (rail) { render(rail); return; }
  if (ov) { openOverlay(ov, parseOpts(t.getAttribute('data-opts'))); return; }
  if (act === 'queue') { openOverlay('result', { win: true }); return; }
  if (act === 'enter') { toast('已拉起游戏并连接房间'); return; }
  if (act === 'start') { toast('全员就绪后开赛 · 开赛锁服'); return; }
  if (act === 'report') { toast('已提交举报，管理员会处理'); return; }
}

/* ---------------- 巡览：20 站，可寻帧 ---------------- */
const TOUR = [
  { page: 'login', dur: 3000, at: '[data-tour="auth-submit"]', cap: '登录', note: '满版舞台，卡片只占右侧' },
  { page: 'register', dur: 3000, at: '[data-tour="auth-submit"]', cap: '注册', note: '同一套卡片，字段更少' },
  { page: 'lobby', dur: 4000, at: '[data-tour="lobby-cta"]', cap: '大厅', note: '海报在前，界面退后' },
  { page: 'lobby', overlay: 'map', dur: 3500, at: '[data-rail="map"]', cap: '地图库', note: '左抽屉，左轨入口仍可点' },
  { page: 'ranked', dur: 4000, at: '[data-tour="ranked-cta"]', cap: '排位', note: '段位轨 + 唯一行动色' },
  { page: 'ranked', overlay: 'history', dur: 3500, at: '[data-tour="ranked-history"]', cap: '历史战绩', note: 'Sheet · md 档' },
  { page: 'ranked', overlay: 'result', dur: 3500, at: '[data-tour="ranked-cta"]', cap: '结算', note: '比分当主角，语义色只跟随结果' },
  { page: 'challenges', dur: 4000, at: '[data-tour="challenge-create"]', cap: '约战', note: '开房表单留在页内' },
  { page: 'room', dur: 3000, at: '[data-tour="room-start"]', cap: '约战房间', note: '座位图，缺人一眼可见' },
  { page: 'room', overlay: 'confirmClose', dur: 3500, at: '[data-tour="room-close"]', cap: '确认弹窗', note: 'Sheet · sm 档，危险动作才用红' },
  { page: 'servers', dur: 3000, at: '[data-tour="server-enter"]', cap: '服务器', note: '禁用态虚线降饱和' },
  { page: 'assets', dur: 4000, at: '[data-tour="asset-first"]', cap: '资源库', note: '卡片只给封面，文字不压图' },
  { page: 'assets', overlay: 'upload', dur: 3500, at: '[data-tour="asset-upload"]', cap: '上传资源', note: 'Sheet · 表单与拖放区' },
  { page: 'admin', dur: 4000, at: '[data-tour="admin-handle"]', cap: '管理台', note: '紧凑页头，安静舞台' },
  { page: 'channel', dur: 3000, at: '[data-tour="chat-send"]', cap: '频道', note: '单条公开频道，标签留给后续' },
  { page: 'dm', dur: 3000, at: '[data-tour="dm-conv"]', cap: '私聊', note: '自己的气泡用行动色' },
  { page: 'dm', overlay: 'member', dur: 3500, at: '[data-member="yun"]', cap: '成员卡', note: '带锚点 pop，动作常驻' },
  { page: 'plugins', dur: 3000, at: '[data-tour="plugin-switch"]', cap: '插件', note: '开关即状态，不靠颜色' },
  { page: 'lobby', overlay: 'settings', dur: 3500, at: '[data-nav="settings"]', cap: '设置', note: '右抽屉，顶栏第 7 项' },
  { page: 'lobby', overlay: 'releases', dur: 3500, at: '[data-tour="release-link"]', cap: '更新公告', note: 'Sheet · lg 档' }
];

function tourTotal() {
  return TOUR.reduce(function (s, x) { return s + x.dur; }, 0);
}
function tourStarts() {
  let t = 0;
  return TOUR.map(function (s, i) {
    const o = { i: i, start: t, dur: s.dur, page: s.page, overlay: s.overlay || null, cap: s.cap, note: s.note };
    t += s.dur;
    return o;
  });
}

function easeOut(k) { return 1 - Math.pow(1 - k, 3); }

function resolvePoint(sel) {
  if (!sel) return null;
  const el = document.querySelector(sel);
  if (!el) { warn('游标目标未找到：' + sel); return null; }
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function setCursor(pos) {
  const c = document.getElementById('cursor');
  c.hidden = false;
  c.style.left = pos.x.toFixed(1) + 'px';
  c.style.top = pos.y.toFixed(1) + 'px';
}

function setRing(pos, k) {
  let ring = document.getElementById('ring');
  if (!pos) { if (ring) ring.hidden = true; return; }
  if (!ring) {
    ring = document.createElement('div');
    ring.id = 'ring';
    ring.className = 'tour-ring';
    document.body.appendChild(ring);
  }
  ring.hidden = false;
  ring.style.left = pos.x.toFixed(1) + 'px';
  ring.style.top = pos.y.toFixed(1) + 'px';
  ring.style.transform = 'scale(' + (0.55 + k * 0.9).toFixed(3) + ')';
  ring.style.opacity = String(Math.max(0, 1 - k));
}

function setPress(on, sel) {
  if (STATE.pressEl) { STATE.pressEl.classList.remove('tour-press'); STATE.pressEl = null; }
  if (!on || !sel) return;
  const el = document.querySelector(sel);
  if (el) { el.classList.add('tour-press'); STATE.pressEl = el; }
}

function setCaption(i, stop) {
  const c = document.getElementById('caption');
  c.hidden = false;
  const n = (i + 1 < 10 ? '0' : '') + (i + 1);
  c.innerHTML = '<b>' + n + ' · ' + stop.cap + '</b>' + stop.note +
    '<span class="step">' + (i + 1) + '/' + TOUR.length + '</span>';
}

function setProgress(ms) {
  const p = document.getElementById('progress');
  if (!p) return;
  p.hidden = false;
  p.firstElementChild.style.width = (ms / tourTotal() * 100).toFixed(3) + '%';
}

function tourSeek(ms, force) {
  const total = tourTotal();
  let t = Math.min(Math.max(0, ms), total - 1);
  let i = 0;
  while (i < TOUR.length - 1 && t >= TOUR[i].dur) { t -= TOUR[i].dur; i += 1; }
  const stop = TOUR[i];
  if (STATE.tourIndex !== i) {
    STATE.prevCursor = STATE.cursorPos;
    STATE.tourIndex = i;
  }
  /* force：取帧时每帧重绘，DOM 与时间线逐帧对齐；desync 记录两帧之间页面被外部改动过 */
  const desync = STATE.page !== stop.page;
  if (force || desync) render(stop.page);
  const target = resolvePoint(stop.at);
  const from = STATE.prevCursor || { x: window.innerWidth * 0.5, y: window.innerHeight * 0.62 };
  const k = easeOut(Math.min(1, t / 420));
  const pos = target ? { x: from.x + (target.x - from.x) * k, y: from.y + (target.y - from.y) * k } : from;
  STATE.cursorPos = pos;
  setCursor(pos);
  const pressing = t >= 420 && t < 680;
  setPress(pressing, stop.at);
  setRing(pressing ? pos : null, Math.max(0, (t - 420) / 260));
  const want = !!stop.overlay && t >= 680;
  if (want && !STATE.overlayOpen) { openOverlay(stop.overlay, stop.opts || {}); STATE.overlayOpen = !!STATE.overlay; }
  if (!want && STATE.overlayOpen) { closeOverlay(); STATE.overlayOpen = false; }
  if (STATE.overlayOpen) applyEnter(Math.min(1, (t - 680) / 220));
  const fade = document.querySelector('#inner, .login');
  if (fade) fade.style.opacity = String(Math.min(1, 0.2 + (t / 200) * 0.8));
  setCaption(i, stop);
  setProgress(ms);
  const p = ms / total;
  const art = document.getElementById('stageArt');
  art.style.transform = 'translate3d(' + (-p * 18).toFixed(2) + 'px,' + (-p * 10).toFixed(2) + 'px,0) scale(' +
    (STATE.stageZoom * (1.03 + p * 0.03)).toFixed(4) + ')';
  return { i: i, t: t, page: stop.page, domPage: STATE.page, overlay: STATE.overlay, targetOk: !!target, desync: desync };
}

function startTour() {
  const t0 = performance.now();
  const total = tourTotal();
  STATE.tourIndex = -1;
  function frame(now) {
    tourSeek(Math.min((now - t0) % (total + 1500), total - 1));
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

(function boot() {
  const q = new URLSearchParams(window.location.search);
  STATE.fidelity = q.get('fidelity') === 'wire' ? 'wire' : 'full';
  if (STATE.fidelity === 'wire') {
    const w = document.getElementById('wire');
    if (w) w.disabled = false;
  }
  const capture = q.get('capture') === '1';
  if (capture) document.body.classList.add('is-capture');
  /* 截图/取帧时窗口置顶覆盖全屏，外部鼠标键盘事件会落到页面上；巡览不依赖点击，capture 模式不挂输入监听 */
  if (!capture) {
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeOverlay(); });
  }
  render(q.get('page') || 'lobby');
  const ov = q.get('overlay');
  if (ov) openOverlay(ov, parseOpts(q.get('opts')));
  if (q.get('tour') === '1') startTour();
  window.__render = render;
  window.__open = openOverlay;
  window.__close = closeOverlay;
  window.__seek = function (ms) { document.body.classList.add('is-capture'); return tourSeek(ms, true); };
  window.__stops = tourStarts;
  window.__total = tourTotal;
  window.__fidelity = function (f) {
    const w = document.getElementById('wire');
    if (w) w.disabled = f !== 'wire';
    STATE.fidelity = f === 'wire' ? 'wire' : 'full';
  };
  window.__state = function () {
    return { page: STATE.page, overlay: STATE.overlay, fidelity: STATE.fidelity, warnings: STATE.warnings };
  };
  window.__ready = true;
})();
