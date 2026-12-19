/**
 * 现状审计截图脚本：用 Electron 渲染真实构建产物（dist）+ 假数据，逐页截图并量测。
 *
 * 用法：
 *   node_modules\.bin\electron scripts/audit-capture.cjs --size=1366x768
 *   node_modules\.bin\electron scripts/audit-capture.cjs --size=1366x768 --only=lobby,ranked
 *
 * 输出：shots/audit/<宽x高>/<场景>.png + shots/audit/<宽x高>/metrics.json
 * 不依赖窗口自动化；点击通过渲染进程内 DOM click 完成。
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { app, BrowserWindow } = require('electron');

const profileDir = path.join(os.tmpdir(), 'esf-audit-' + process.pid);
app.setPath('userData', profileDir);
app.on('will-quit', () => {
  try {
    fs.rmSync(profileDir, { recursive: true, force: true });
  } catch {
    /* 临时目录自己会回收 */
  }
});

function argOf(name, fallback) {
  const hit = process.argv.find((value) => value.startsWith('--' + name + '='));
  return hit ? hit.slice(name.length + 3) : fallback;
}

const [width, height] = argOf('size', '1366x768').split('x').map(Number);
const only = (argOf('only', '') || '').split(',').map((item) => item.trim()).filter(Boolean);
const outRoot = path.join(__dirname, '..', 'shots', 'audit', width + 'x' + height);

app.disableHardwareAcceleration();

/* 场景表：name / scenario（决定 mock 数据）/ steps */
const SCENES = [
  { name: 'login', scenario: 'login', state: 'login', steps: [] },
  { name: 'register', scenario: 'login', state: 'login', steps: [{ text: '注册' }] },
  { name: 'login-nogamedir', scenario: 'login-nogamedir', state: 'login', steps: [] },
  { name: 'lobby', scenario: 'dashboard', steps: [] },
  { name: 'radar-open', scenario: 'dashboard', steps: [{ click: '.radar-trigger', wait: 500 }] },
  { name: 'lobby-scrolled', scenario: 'dashboard', steps: [{ scroll: 420 }] },
  { name: 'lobby-queue', scenario: 'lobby-queue', steps: [] },
  { name: 'lobby-join-denied', scenario: 'lobby-join-denied', steps: [{ click: '.lobby-rooms .lobby-join', wait: 700 }] },
  { name: 'lobby-join-denied-probe', scenario: 'lobby-join-denied', steps: [{ eval: "(async()=>{try{await window.electronAPI.launch.join({serverKey:'x',ip:'1.1.1.1',port:1})}catch(e){return {message:e.message,code:e.code,status:e.status,name:e.name,stackHasCode:String(e.stack||'').includes('BAD_REQUEST'),keys:Object.keys(e)}}})()" }] },
  { name: 'lobby-join-denied-object-probe', scenario: 'lobby-join-denied-object', steps: [{ eval: "(async()=>{try{await window.electronAPI.launch.join({serverKey:'x',ip:'1.1.1.1',port:1})}catch(e){return {message:e.message,code:e.code,status:e.status,name:e.name,keys:Object.keys(e)}}})()" }] },
  { name: 'lobby-newbie', scenario: 'lobby-newbie', steps: [] },
  { name: 'lobby-many', scenario: 'lobby-many', steps: [] },
  { name: 'lobby-map-drawer', scenario: 'dashboard', steps: [{ nth: [1, '.game-tile'] }] },
  { name: 'lobby-rail-tip', scenario: 'dashboard', steps: [{ eval: "(() => { const t = document.querySelectorAll('.game-rail .game-tile')[1]; t.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); return t.getAttribute('aria-label'); })()", wait: 600 }] },
  { name: 'lobby-press-fx', scenario: 'dashboard', steps: [{ eval: "(() => { const b = document.querySelector('.center--lobby .hero-cta'); const r = b.getBoundingClientRect(); b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: r.left + r.width * 0.52, clientY: r.top + r.height * 0.5, button: 0, pointerId: 11, pointerType: 'mouse' })); const n = document.querySelectorAll('.lbx-press-fx i').length; setTimeout(() => document.querySelectorAll('.lbx-press-fx i').forEach(i => i.getAnimations().forEach(a => a.pause())), 260); return n; })()", wait: 100 }] },
  { name: 'member-status-picker', scenario: 'dashboard', steps: [{ click: '.member-self-avatar-btn', wait: 500 }] },
  { name: 'member-status-focus', scenario: 'dashboard', steps: [{ click: '.member-self-avatar-btn', wait: 500 }, { click: '.lbx-status-orb[data-presence="focus"]', wait: 500 }] },
  { name: 'member-status-dnd', scenario: 'dashboard', steps: [{ click: '.member-self-avatar-btn', wait: 500 }, { click: '.lbx-status-orb[data-presence="dnd"]', wait: 500 }] },
  { name: 'presence-remote-focus', scenario: 'presence-remote-focus', steps: [] },
  { name: 'presence-remote-dnd', scenario: 'presence-remote-dnd', steps: [] },
  { name: 'presence-legacy-baseline', scenario: 'presence-legacy', steps: [] },
  { name: 'presence-legacy-dnd', scenario: 'presence-legacy', steps: [{ click: '.member-self-avatar-btn', wait: 500 }, { click: '.lbx-status-orb[data-presence="dnd"]', wait: 1800 }] },
  { name: 'presence-legacy-focus', scenario: 'presence-legacy', steps: [{ click: '.member-self-avatar-btn', wait: 500 }, { click: '.lbx-status-orb[data-presence="focus"]', wait: 1800 }] },
  { name: 'lobby-notice-sheet', scenario: 'dashboard', steps: [{ text: '全文' }] },
  { name: 'lobby-release-modal', scenario: 'update', steps: [] },
  { name: 'update-failed', scenario: 'update-failed', steps: [] },
  { name: 'ranked', scenario: 'dashboard', steps: [{ nth: [1, '.nav-item'] }] },
  { name: 'ranked-ready', scenario: 'ranked-ready', steps: [{ nth: [1, '.nav-item'] }] },
  { name: 'ranked-auto-countdown', scenario: 'ranked-auto-live', steps: [] },
  { name: 'ranked-auto-done', scenario: 'ranked-auto-live', steps: [{ eval: "(async () => { await new Promise((r) => setTimeout(r, 1400)); const probe = window.electronAPI.auditProbe(); const count = document.querySelector('.lobby-auto-entry-count'); return JSON.stringify({ calls: probe.launchJoinCalls.length, join: probe.launchJoinCalls, countdown: count ? count.textContent.trim() : null, hero: (document.querySelector('.center--lobby .hero-cta')?.textContent || '').trim().replace(/\\s+/g, ' '), toasts: [...document.querySelectorAll('.toast-text')].map((n) => n.textContent.trim()) }); })()", wait: 100 }] },
  { name: 'ranked-auto-cross', scenario: 'ranked-auto-live', steps: [{ eval: "(async () => { const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const snap = () => { const p = window.electronAPI.auditProbe(); return { t: Date.now(), calls: p.launchJoinCalls.length, lobbyCount: (document.querySelector('.lobby-auto-entry-count')?.textContent || '').trim() || null, ring: (document.querySelector('.rank-countdown-ring')?.textContent || '').trim() || null, h2: (document.querySelector('.rank-countdown h2')?.textContent || '').trim() || null }; }; const out = [snap()]; document.querySelectorAll('.nav-item')[1].click(); await sleep(300); out.push(snap()); await sleep(900); out.push(snap()); await sleep(1300); out.push(snap()); document.querySelectorAll('.nav-item')[0].click(); await sleep(500); out.push(snap()); await sleep(3200); out.push(snap()); return JSON.stringify(out); })()", wait: 100 }] },
  { name: 'ranked-auto-failed', scenario: 'ranked-auto-live-fail', steps: [{ eval: "(async () => { await new Promise((r) => setTimeout(r, 1900)); const p = window.electronAPI.auditProbe(); return JSON.stringify({ calls: p.launchJoinCalls.length, alertText: (document.querySelector('.lobby-auto-entry-error')?.textContent || '').trim(), errorToasts: [...document.querySelectorAll('.toast--error .toast-text')].map((n) => n.textContent.trim()) }); })()", wait: 100 }] },
  { name: 'ranked-queue', scenario: 'ranked-queue', steps: [{ nth: [1, '.nav-item'] }] },
  { name: 'ranked-history', scenario: 'dashboard', steps: [{ nth: [1, '.nav-item'] }, { text: '战绩' }] },
  { name: 'ranked-codex', scenario: 'dashboard', steps: [{ nth: [1, '.nav-item'] }, { click: '.rk-current-card', wait: 600 }] },
  { name: 'ranked-codex-select', scenario: 'dashboard', steps: [{ nth: [1, '.nav-item'] }, { click: '.rk-current-card', wait: 600 }, { click: '.rk-codex-node[data-codex-tier="6"]', wait: 500 }] },
  { name: 'ranked-2v2', scenario: 'dashboard', steps: [{ nth: [1, '.nav-item'] }, { click: '.rank-mode-switch .rank-mode-btn:nth-child(2)', wait: 900 }] },
  { name: 'ranked-rules', scenario: 'dashboard', steps: [{ nth: [1, '.nav-item'] }, { click: '.rank-board-rules', wait: 500 }] },
  { name: 'ranked-top8', scenario: 'dashboard', steps: [{ nth: [1, '.nav-item'] }, { click: '.rank-board-more', wait: 500 }] },
  { name: 'ranked-promotion-mid', scenario: 'ranked-result', steps: [{ nth: [1, '.nav-item'] }, { text: '返回排位大厅', wait: 500 }] },
  { name: 'ranked-promotion-settled', scenario: 'ranked-result', steps: [{ nth: [1, '.nav-item'] }, { text: '返回排位大厅', wait: 2300 }] },
  { name: 'challenges', scenario: 'dashboard', steps: [{ nth: [2, '.nav-item'] }] },
  { name: 'challenge-room', scenario: 'challenge-room', steps: [{ nth: [2, '.nav-item'] }] },
  { name: 'challenge-invite', scenario: 'challenge-invite', steps: [{ nth: [2, '.nav-item'] }] },
  { name: 'servers', scenario: 'dashboard', steps: [{ nth: [3, '.nav-item'] }] },
  { name: 'a11y-settings-debug', scenario: 'dashboard', steps: [{ nth: [6, '.nav-item'] }, { eval: "(() => { const tile=document.querySelector('.settings-grid-card'); tile.focus(); window.__beforeActive=document.activeElement===tile ? 'tile-focused' : 'not-tile'; tile.click(); return 'opened'; })()", wait: 300 }, { eval: "(async () => {\n  await new Promise((r) => setTimeout(r, 500));\n  const dialog = document.querySelector('.modal[role=\"dialog\"], .sheet[role=\"dialog\"]');\n  const els = dialog ? Array.from(dialog.querySelectorAll('input,select,textarea,button,[tabindex]')).slice(0, 24).map((e) => ({ tag: e.tagName, type: e.type || '', cls: String(e.className || '').slice(0, 30), rects: e.getClientRects().length, display: getComputedStyle(e).display, disabled: !!e.disabled, tab: e.tabIndex, label: e.getAttribute('aria-label') || e.getAttribute('placeholder') || '' })) : [];\n  const active = document.activeElement;\n  return JSON.stringify({ beforeActive: window.__beforeActive || '', active: { tag: active.tagName, cls: String(active.className).slice(0, 60), text: (active.textContent || '').trim().slice(0, 30), inside: !!dialog?.contains(active) }, els, inertEls: Array.from(document.querySelectorAll('[inert]')).map((e) => e.tagName + '.' + String(e.className).split(' ').slice(0, 2).join('.')).slice(0, 20) });\n})()" }] },
  { name: 'a11y-overlay-inspect', scenario: 'dashboard', steps: [{ eval: "JSON.stringify([...document.querySelectorAll('button')].map(b=>b.getAttribute('aria-label')||b.textContent.trim().slice(0,16)).filter(Boolean).slice(0,120))", wait: 50 }] },
  { name: 'a11y-settings-tab-probe', scenario: 'dashboard', steps: [{ eval: "(() => { const nav=document.querySelectorAll('.nav-item')[6]; nav.focus(); nav.click(); return 'opened'; })()", wait: 200 }, { eval: "(async () => { await new Promise(r=>setTimeout(r,600)); const d=document.querySelector('.modal[role=\"dialog\"]'); const f=[...d.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]):not([type=\"hidden\"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex=\"-1\"])')].filter(e=>e.getClientRects().length>0 && e.getAttribute('aria-hidden')!=='true'); const first=f[0], last=f[f.length-1]; last.focus(); document.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true})); const wrapToFirst=document.activeElement===first; first.focus(); document.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true,shiftKey:true})); const wrapToLast=document.activeElement===last; return JSON.stringify({count:f.length, first:(first.textContent||'').trim().slice(0,20), last:(last.textContent||'').trim().slice(0,20), wrapToFirst, wrapToLast, inDialog:d.contains(document.activeElement)}); })()", wait: 50 }] },
  { name: 'a11y-settings-probe', scenario: 'dashboard', steps: [{ eval: "(() => { const nav=document.querySelectorAll('.nav-item')[6]; nav.focus(); nav.click(); return 'opened-from-focused-settings-nav'; })()", wait: 200 }, { eval: "(async () => { await new Promise((r)=>setTimeout(r,600)); const dialog=document.querySelector('.modal[role=\"dialog\"]'); const active=document.activeElement; return JSON.stringify({ dialog:!!dialog, inDialog:!!dialog?.contains(active), activeClass:String(active.className).slice(0,60), activeText:(active.textContent||'').trim().slice(0,30), inertTargets:[...document.querySelectorAll('[inert]')].slice(0,6).map(e=>e.tagName+'.'+String(e.className).split(' ')[0]), workspaceInert:!!document.querySelector('.workspace')?.inert, appShellInert:!!document.querySelector('.app-shell')?.inert }); })()", wait: 50 }, { eval: "(() => { window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})); return 'escape'; })()", wait: 50 }, { eval: "(async () => { await new Promise((r)=>setTimeout(r,800)); const nav=document.querySelectorAll('.nav-item')[6]; return JSON.stringify({ dialogGone:!document.querySelector('.modal[role=\"dialog\"]'), focusOnSettingsNav: document.activeElement===nav, inertCount:document.querySelectorAll('[inert]').length }); })()" }] },
  { name: 'a11y-asset-sheet-probe', scenario: 'dashboard', steps: [{ nth: [4, '.nav-item'] }, { eval: "(() => { const card=document.querySelector(\".res-card\"); card.focus(); card.click(); return \"opened\"; })()", wait: 300 }, { eval: "(async () => {\n  await new Promise((r) => setTimeout(r, 600));\n  const dialog = document.querySelector('.sheet[role=\"dialog\"]');\n  const active = document.activeElement;\n  const getFocusables = () => Array.from(dialog.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type=\"hidden\"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex=\"-1\"])')).filter((el) => el.getClientRects().length > 0);\n  const items = getFocusables();\n  const first = items[0], last = items[items.length - 1];\n  const start = { activeTag: active?.tagName, inDialog: !!dialog?.contains(active), placeholder: active?.getAttribute?.('placeholder') || active?.getAttribute?.('aria-label') || '', inert: !!document.querySelector('.app-shell')?.inert, inertCount: document.querySelectorAll('[inert]').length, focusableCount: items.length };\n  last?.focus(); const e1 = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }); document.activeElement.dispatchEvent(e1);\n  const wrapsToFirst = document.activeElement === first && e1.defaultPrevented;\n  first?.focus(); const e2 = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true, shiftKey: true }); document.activeElement.dispatchEvent(e2);\n  const wrapsToLast = document.activeElement === last && e2.defaultPrevented;\n  return JSON.stringify({ ...start, wrapsToFirst, wrapsToLast });\n})()", wait: 100 }, { eval: "(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); return 'escape-dispatched'; })()", wait: 100 }, { eval: "(async () => { await new Promise((r) => setTimeout(r, 900)); return JSON.stringify({ dialogGone: !document.querySelector('.modal[role=\"dialog\"], .sheet[role=\"dialog\"]'), focusRestored: document.activeElement?.classList?.contains('settings-grid-card') || document.activeElement?.classList?.contains('res-card'), activeClass: document.activeElement?.className, inertCount: document.querySelectorAll('[inert]').length }); })()", wait: 100 }] },
  { name: 'assets', scenario: 'dashboard', steps: [{ nth: [4, '.nav-item'] }] },
  { name: 'assets-gallery-wheel', scenario: 'dashboard', steps: [{ nth: [4, '.nav-item'] }, { eval: "(() => { const g=document.querySelector('.res-grid'); const p=document.querySelector('.assets-v2.res-gallery-page'); const before={left:g.scrollLeft,top:p.scrollTop,sw:g.scrollWidth,cw:g.clientWidth,cards:g.children.length,cardW:Math.round(g.firstElementChild.getBoundingClientRect().width)}; const e=new WheelEvent('wheel',{deltaY:260,bubbles:true,cancelable:true}); const notCancelled=g.dispatchEvent(e); return JSON.stringify({before,prevented:e.defaultPrevented,didCancel:notCancelled===false,after:g.scrollLeft,pageTop:p.scrollTop}); })()", wait: 300 }] },
  { name: 'assets-gallery-probe', scenario: 'dashboard', steps: [{ nth: [4, '.nav-item'] }, { eval: "(() => { const P=document.querySelector('.res-gallery-page'); if(!P)return 'no-gallery'; const R=(s)=>{const e=P.querySelector(s); if(!e)return null; const r=e.getBoundingClientRect(); return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)};}; return JSON.stringify({page:R('.res-gallery-page'),sh:P.scrollHeight,ch:P.clientHeight,top:R('.res-masthead'),controls:R('.res-controls'),spot:R('.res-spot'),grid:R('.res-grid'),card:R('.res-card'),foot:R('.res-feed-foot'),cards:P.querySelectorAll('.res-card').length,scrolls:[...P.querySelectorAll('*')].filter(e=>e.scrollWidth>e.clientWidth+1).slice(0,5).map(e=>e.className),heading:document.querySelector('.res-masthead h1')?.textContent}); })()", wait: 100 }] },
  { name: 'assets-gallery-detail-probe', scenario: 'dashboard', steps: [{ nth: [4, '.nav-item'] }, { click: '.res-card', wait: 700 }, { eval: "(() => { const d=document.querySelector('.res-detail-modal'); if(!d)return 'no-dialog'; const r=d.getBoundingClientRect(); const over=document.querySelector('.sheet-overlay'); return JSON.stringify({rect:{x:r.x,y:r.y,w:r.width,h:r.height},overlay:!!over,title:d.querySelector('.res-detail__intro h2')?.textContent,desc:d.querySelector('.res-detail__intro p')?.textContent,extras:!!d.querySelector('.asset-extras'),bodyScroll:d.querySelector('.sheet-body')?.scrollHeight,bodyClient:d.querySelector('.sheet-body')?.clientHeight,scroll:d.querySelector('.sheet-body')?.scrollTop}); })()", wait: 100 }] },
  { name: 'assets-gallery-detail', scenario: 'dashboard', steps: [{ nth: [4, '.nav-item'] }, { click: '.res-card', wait: 700 }] },
  { name: 'assets-techniques', scenario: 'dashboard', steps: [{ nth: [4, '.nav-item'] }, { text: '格斗技巧', wait: 500 }] },
  { name: 'assets-techniques-interact', scenario: 'dashboard', steps: [{ nth: [4, '.nav-item'] }, { text: '格斗技巧', wait: 500 }, { eval: "JSON.stringify({title:document.querySelector('.tech-story__title').textContent,caption:document.querySelector('.tech-gallery__caption').textContent,count:document.querySelector('.tech-gallery__count').textContent})", wait: 100 }, { click: '.tech-gallery__arrow:not(.tech-gallery__arrow--prev)', wait: 250 }, { eval: "JSON.stringify({title:document.querySelector('.tech-story__title').textContent,caption:document.querySelector('.tech-gallery__caption').textContent,count:document.querySelector('.tech-gallery__count').textContent,active:document.querySelector('.tech-index__item.is-active .tech-index__name').textContent})", wait: 100 }, { nth: [1, '.tech-index__item'], wait: 250 }, { eval: "JSON.stringify({title:document.querySelector('.tech-story__title').textContent,caption:document.querySelector('.tech-gallery__caption').textContent,count:document.querySelector('.tech-gallery__count').textContent,active:document.querySelector('.tech-index__item.is-active .tech-index__name').textContent})", wait: 100 }] },
  { name: 'assets-techniques-bottom', scenario: 'dashboard', steps: [{ nth: [4, '.nav-item'] }, { text: '格斗技巧', wait: 500 }, { eval: "(() => { const p=document.querySelector('.assets-v2--techniques'); p.scrollTop=9999; return JSON.stringify({scrolled:p.scrollTop,max:p.scrollHeight-p.clientHeight}); })()", wait: 200 }] },
  { name: 'assets-techniques-probe', scenario: 'dashboard', steps: [{ nth: [4, '.nav-item'] }, { text: '格斗技巧', wait: 500 }, { eval: "(() => { const P=document.querySelector('.assets-v2--techniques'); const R=(sel)=>{const e=document.querySelector(sel); if(!e)return null; const r=e.getBoundingClientRect(); return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)};}; const st=P.querySelector('.tech-story'); return JSON.stringify({page:R('.assets-v2--techniques'), sh:P.scrollHeight, ch:P.clientHeight, rootOverflow:getComputedStyle(P).overflowY, hero:R('.tech-hero'), index:R('.tech-index'), showcase:R('.tech-showcase'), gallery:R('.tech-gallery__frame'), caption:R('.tech-gallery__caption'), story:R('.tech-story'), title:R('.tech-story__title'), steps:R('.tech-steps'), cue:R('.tech-cue'), action:R('.tech-video-link'), footnote:R('.tech-footnote'), lastBottom:Math.round(P.querySelector('.tech-footnote').getBoundingClientRect().bottom), storyScrollW:st.scrollWidth, storyClientW:st.clientWidth, frameScrollW:document.querySelector('.tech-gallery__frame').scrollWidth, h1:document.querySelector('.tech-hero__title').textContent, tabs:[...document.querySelectorAll('.asset-viewtab')].map(x=>x.textContent.trim()+(x.classList.contains('is-active')?'*':''))}); })()", wait: 100 }] },
  { name: 'asset-detail', scenario: 'dashboard', steps: [{ nth: [4, '.nav-item'] }, { click: '.res-card', wait: 700 }] },
  { name: 'asset-upload', scenario: 'dashboard', steps: [{ nth: [4, '.nav-item'] }, { text: '上传' }] },
  { name: 'asset-upload-kind', scenario: 'dashboard', steps: [{ nth: [4, '.nav-item'] }, { text: '上传' }, { click: '.asset-upload-kind .select-menu-trigger', wait: 400 }] },
  { name: 'assets-fallback-probe', scenario: 'dashboard', steps: [{"nth":[4,".nav-item"]},{"eval":"(() => { const cards = Array.from(document.querySelectorAll('.res-card')); return JSON.stringify(cards.map((card) => ({ name: card.querySelector('.res-card__name')?.textContent?.trim() || '', img: Boolean(card.querySelector('img.asset-cover-img')), imgLoaded: (() => { const img = card.querySelector('img.asset-cover-img'); return img ? img.complete && img.naturalWidth > 0 : false; })(), poster: card.querySelector('.asset-poster')?.className || '', kind: card.querySelector('.res-card__kind')?.textContent?.trim() || '', flag: card.querySelector('.res-card__flag')?.textContent?.trim() || '', installed: card.querySelector('.res-card__installed')?.textContent?.trim() || '', meta: card.querySelector('.res-card__meta')?.textContent?.trim() || '' }))); })()","wait":100}] },
  { name: 'assets-mine-probe', scenario: 'dashboard', steps: [{"nth":[4,".nav-item"]},{"text":"我的投稿","wait":700},{"eval":"(() => { const P = document.querySelector('.res-gallery-page'); return JSON.stringify({ heading: P?.querySelector('.res-masthead h1')?.textContent?.trim(), cards: P?.querySelectorAll('.res-card').length, names: [...P.querySelectorAll('.res-card__name')].map((n) => n.textContent.trim()), status: [...P.querySelectorAll('.res-card__status')].map((n) => n.textContent.trim()), flag: [...P.querySelectorAll('.res-card__flag')].map((n) => n.textContent.trim()), activeTab: P?.querySelector('.asset-viewtab.is-active')?.textContent?.trim() }); })()","wait":100}] },
  { name: 'assets-installed-probe', scenario: 'dashboard', steps: [{"nth":[4,".nav-item"]},{"text":"已安装","wait":700},{"eval":"(() => { const P = document.querySelector('.res-gallery-page'); return JSON.stringify({ heading: P?.querySelector('.res-masthead h1')?.textContent?.trim(), cards: P?.querySelectorAll('.res-card').length, names: [...P.querySelectorAll('.res-card__name')].map((n) => n.textContent.trim()), installed: [...P.querySelectorAll('.res-card__installed')].map((n) => n.textContent.trim()), spotlight: Boolean(P?.querySelector('.res-spot')) }); })()","wait":100}] },
  { name: 'assets-collection', scenario: 'dashboard', steps: [{"nth":[4,".nav-item"]},{"click":".res-collections .res-chip","wait":700},{"eval":"(() => { const P = document.querySelector('.res-gallery-page'); return JSON.stringify({ heading: P?.querySelector('.res-masthead h1')?.textContent?.trim(), cards: P?.querySelectorAll('.res-card').length, names: [...P.querySelectorAll('.res-card__name')].map((n) => n.textContent.trim()), activeTab: P?.querySelector('.asset-viewtab.is-active')?.textContent?.trim() }); })()","wait":100}] },
  { name: 'assets-featured-empty', scenario: 'dashboard', steps: [{"nth":[4,".nav-item"]},{"text":"精选","wait":700},{"eval":"(() => { const P = document.querySelector('.res-gallery-page'); return JSON.stringify({ heading: P?.querySelector('.res-masthead h1')?.textContent?.trim(), cards: P?.querySelectorAll('.res-card').length, empty: P?.querySelector('.res-empty')?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 160) || '' }); })()","wait":100}] },
  { name: 'assets-comments', scenario: 'dashboard', steps: [{"nth":[4,".nav-item"]},{"nth":[2,".res-card"],"wait":800},{"text":"评论","wait":500}] },
  { name: 'assets-comments-probe', scenario: 'dashboard', steps: [{"nth":[4,".nav-item"]},{"nth":[2,".res-card"],"wait":800},{"text":"评论","wait":500},{"eval":"(() => JSON.stringify({ before: document.querySelectorAll('.asset-comment').length, more: document.querySelector('.asset-comment-more')?.textContent?.trim() || null, tab: document.querySelector('.asset-tab.is-active')?.textContent?.trim() }))()","wait":100},{"click":".asset-comment-more","wait":600},{"eval":"(() => JSON.stringify({ after: document.querySelectorAll('.asset-comment').length, moreGone: !document.querySelector('.asset-comment-more'), firstUser: document.querySelector('.asset-comment b')?.textContent?.trim() || '' }))()","wait":100}] },
  { name: 'assets-edit-sheet', scenario: 'dashboard', steps: [{"nth":[4,".nav-item"]},{"click":".res-card","wait":900},{"text":"编辑信息","wait":500},{"eval":"(() => { const modal = document.querySelector('.asset-edit-modal') || [...document.querySelectorAll('.sheet[role=\"dialog\"]')].pop(); return JSON.stringify({ modal: Boolean(modal), title: modal?.querySelector('.sheet-title')?.textContent?.trim() || '', name: modal?.querySelector('.asset-edit-grid input')?.value || '', desc: modal?.querySelector('.asset-edit-grid textarea')?.value || '', note: modal?.querySelector('.sheet-note')?.textContent?.trim().slice(0, 100) || '', buttons: [...(modal?.querySelectorAll('button') || [])].map((b) => b.textContent.trim()).filter(Boolean).slice(-4) }); })()","wait":100}] },
  { name: 'admin', scenario: 'dashboard', steps: [{ nth: [5, '.nav-item'] }] },
  { name: 'admin-reports', scenario: 'dashboard', steps: [{ nth: [5, '.nav-item'] }, { text: '举报' }] },
  { name: 'admin-occupancy', scenario: 'dashboard', steps: [{ nth: [5, '.nav-item'] }, { text: '占用' }] },
  { name: 'channel', scenario: 'dashboard', steps: [{ nth: [2, '.game-tile'] }] },
  { name: 'dm', scenario: 'dashboard', steps: [{ nth: [3, '.game-tile'] }] },
  { name: 'plugins', scenario: 'dashboard', steps: [{ nth: [4, '.game-tile'] }] },
  { name: 'settings', scenario: 'dashboard', steps: [{ nth: [6, '.nav-item'] }] },
  { name: 'settings-look', scenario: 'dashboard', steps: [{ nth: [6, '.nav-item'] }, { text: '外观' }] },
  { name: 'settings-game', scenario: 'dashboard', steps: [{ nth: [6, '.nav-item'] }, { click: '.settings-grid-card', wait: 500 }] },
  { name: 'member-profile', scenario: 'dashboard', steps: [{ click: '.rail--members .member-row' }] },
  { name: 'member-profile-hit', scenario: 'dashboard', steps: [{ click: '.rail--members .member-row', wait: 300 }, { eval: "(() => { const b=document.querySelector('.member-card-close'); if(!b) return {missing:true}; const r=b.getBoundingClientRect(); const p=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2); return {rect:{x:r.x,y:r.y,w:r.width,h:r.height}, hit:p?.className||p?.tagName,isButton:!!p?.closest('.member-card-close')}; })()" }] },
  { name: 'member-profile-close', scenario: 'dashboard', steps: [{ click: '.rail--members .member-row', wait: 300 }, { click: '.member-card-close', wait: 300 }] },
  { name: 'member-menu', scenario: 'dashboard', steps: [{ click: '.rail--members .member-row-more', wait: 500 }] },
  { name: 'member-menu-other', scenario: 'dashboard', steps: [{ nth: [1, '.rail--members .member-row-more'], wait: 500 }] },
  { name: 'member-manage-other', scenario: 'dashboard', steps: [{ nth: [1, '.rail--members .member-row'], wait: 300 }, { text: '管理成员', wait: 500 }] },
  { name: 'member-manage-menu', scenario: 'dashboard', steps: [{ click: '.rail--members .member-row', wait: 300 }, { text: '管理成员', wait: 500 }] },
  { name: 'challenge-result', scenario: 'challenge-result', steps: [] },
  { name: 'ranked-result', scenario: 'ranked-result', steps: [{ nth: [1, '.nav-item'] }] },
  { name: 'dialog-confirm', scenario: 'dashboard', steps: [{ nth: [2, '.game-tile'] }, { text: '举报' }] },
  { name: 'releases-modal', scenario: 'dashboard', steps: [{ text: '版本记录' }] },
];
for (let tierIndex = 1; tierIndex <= 9; tierIndex += 1) {
  SCENES.push({ name: 'ranked-tier-' + tierIndex, scenario: 'ranked-tier-' + tierIndex, steps: [{ nth: [1, '.nav-item'] }] });
}

const METRICS = `
(() => {
  const round = (n) => Math.round(n);
  const rect = (el) => { const r = el.getBoundingClientRect(); return { x: round(r.left), y: round(r.top), w: round(r.width), h: round(r.height) }; };
  const sizes = new Map();
  let under11 = 0;
  let textNodes = 0;
  for (const el of document.querySelectorAll('body *')) {
    if (!el.offsetParent && el.tagName !== 'BODY') continue;
    const hasText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!hasText) continue;
    textNodes += 1;
    const px = Math.round(parseFloat(getComputedStyle(el).fontSize) * 10) / 10;
    sizes.set(px, (sizes.get(px) || 0) + 1);
    if (px < 11) under11 += 1;
  }
  const dialogs = Array.from(document.querySelectorAll('[role="dialog"], .modal, [class*="modal"], [class*="drawer"], [class*="popover"], .toast'))
    .filter((el) => el.offsetParent !== null)
    .slice(0, 12)
    .map((el) => ({ cls: String(el.className).slice(0, 70), role: el.getAttribute('role') || '', rect: rect(el) }));
  const unnamedButtons = Array.from(document.querySelectorAll('button')).filter((el) => el.offsetParent !== null && !el.textContent.trim() && !el.getAttribute('aria-label') && !el.getAttribute('title')).length;
  const unnamedInputs = Array.from(document.querySelectorAll('input, textarea, select')).filter((el) => el.offsetParent !== null && !el.getAttribute('aria-label') && !el.getAttribute('placeholder') && !el.id).length;
  const center = document.querySelector('.center') || document.querySelector('.workspace');
  const authCard = document.querySelector('.auth-card');
  const authPanel = document.querySelector('.auth-panel');
  const doc = document.documentElement;
  return {
    viewport: { w: innerWidth, h: innerHeight },
    doc: { scrollW: doc.scrollWidth, scrollH: doc.scrollHeight, overflowX: doc.scrollWidth > innerWidth },
    center: center ? { clientH: center.clientHeight, scrollH: center.scrollHeight, scrollTop: round(center.scrollTop) } : null,
    auth: authCard ? { rect: rect(authCard), bottomGap: round(innerHeight - authCard.getBoundingClientRect().bottom), panelOverflow: authPanel ? authPanel.scrollHeight > authPanel.clientHeight : null } : null,
    text: { elements: textNodes, under11px: under11, sizes: Array.from(sizes.entries()).sort((a, b) => a[0] - b[0]).map(([px, n]) => px + 'px×' + n) },
    dialogs,
    a11y: { unnamedButtons, unnamedInputs },
    active: document.querySelector('.nav-item.is-active')?.textContent?.trim() || null,
    heading: (document.querySelector('.hero-title, .workspace h1, .ranked-hero h1')?.textContent || '').trim().slice(0, 40),
  };
})()
`;

async function runStep(win, step) {
  const js = (expr) => win.webContents.executeJavaScript(expr);
  if (step.click) {
    const res = await js(`(() => { const el = document.querySelector(${JSON.stringify(step.click)}); if (!el) return 'missing'; el.click(); return 'ok'; })()`);
    console.log('  click', step.click, '=', res);
  } else if (step.nth) {
    const [index, selector] = step.nth;
    const res = await js(`(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${Number(index)}]; if (!el) return 'missing'; el.click(); return 'ok'; })()`);
    console.log('  nth', index, selector, '=', res);
  } else if (step.text) {
    const res = await js(`(() => {
      const needle = ${JSON.stringify(step.text)};
      const candidates = Array.from(document.querySelectorAll('button, a, [role="button"], [role="tab"], .nav-item, .game-tile, .member-row, .asset-row-main, .admin-section, .challenge-row, .server-row, li'));
      const hit = candidates.find((el) => el.offsetParent !== null && (el.textContent || '').includes(needle));
      if (!hit) return 'missing';
      hit.click();
      return 'ok:' + (hit.className || hit.tagName).toString().slice(0, 40);
    })()`);
    console.log('  text', step.text, '=', res);
  } else if (step.scroll != null) {
    await js(`(() => { const el = document.querySelector('.center') || document.querySelector('.workspace') || document.scrollingElement; if (el) el.scrollTop = ${Number(step.scroll)}; return el ? el.scrollTop : -1; })()`);
  } else if (step.eval) {
    const res = await js(step.eval);
    console.log('  eval =', JSON.stringify(res));
  }
  await new Promise((resolve) => setTimeout(resolve, step.wait || 650));
}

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
      preload: path.join(__dirname, 'audit-preload.cjs'),
      contextIsolation: true,
      sandbox: false,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.moveTop();
  win.webContents.on('console-message', (_event, level, message) => {
    if (level >= 2) logs.push(message.slice(0, 160));
  });
  return win;
}

async function captureScene(scene) {
  ensureWindow();
  logs = [];

  const target = path.join(__dirname, '..', 'dist', 'index.html');
  const search = '?audit=' + encodeURIComponent(scene.scenario || 'dashboard') + '&state=' + encodeURIComponent(scene.state || 'dashboard');
  await win.loadFile(target, { search });
  await new Promise((resolve) => setTimeout(resolve, 1900));

  for (const step of scene.steps) await runStep(win, step);
  await new Promise((resolve) => setTimeout(resolve, 350));

  win.webContents.invalidate();
  await win.webContents.capturePage();
  await new Promise((resolve) => setTimeout(resolve, 300));

  const image = await win.webContents.capturePage();
  fs.mkdirSync(outRoot, { recursive: true });
  const file = path.join(outRoot, scene.name + '.png');
  fs.writeFileSync(file, image.toPNG());

  let metrics = null;
  try {
    metrics = await win.webContents.executeJavaScript(METRICS);
  } catch (err) {
    metrics = { error: String(err.message || err) };
  }
  metrics.console = logs.slice(0, 12);
  console.log('saved', scene.name, logs.length ? '(console ' + logs.length + ')' : '');
  return metrics;
}

app.whenReady().then(async () => {
  const all = {};
  const list = only.length ? SCENES.filter((scene) => only.includes(scene.name)) : SCENES;
  for (const scene of list) {
    try {
      all[scene.name] = await captureScene(scene);
    } catch (err) {
      all[scene.name] = { error: String(err && err.message ? err.message : err) };
      console.log('FAILED', scene.name, all[scene.name].error);
    }
  }
  const metricsFile = path.join(outRoot, only.length ? 'metrics-' + only.join('_').slice(0, 80) + '.json' : 'metrics.json');
  fs.writeFileSync(metricsFile, JSON.stringify(all, null, 2));
  console.log('metrics', metricsFile);
  setTimeout(() => process.exit(0), 80);
});
