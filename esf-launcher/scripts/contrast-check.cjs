/**
 * 可读性实测（真实 Electron 渲染）。
 * 手法：把目标元素及其子元素的文字设为透明（保留它自己的底色/背景层），
 * 再截该元素外接框的像素 —— 得到的平均色就是「字实际压着的底色」；
 * 然后用元素自身的计算色当前景色，算 WCAG 对比度。
 * 像素解码走 ffmpeg（不依赖 sharp）。
 */
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const FFMPEG = path.join(ROOT, 'node_modules', 'ffmpeg-static', 'ffmpeg.exe');
const PORT = Number(process.argv.find((a) => a.startsWith('--port='))?.split('=')[1]) || 9350;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function getJson(p){return new Promise((res,rej)=>{http.get({host:'127.0.0.1',port:PORT,path:p},r=>{let b='';r.on('data',c=>b+=c);r.on('end',()=>{try{res(JSON.parse(b))}catch(e){rej(e)}})}).on('error',rej)})}
function srgb(c){c/=255;return c<=0.03928?c/12.92:Math.pow((c+0.055)/1.055,2.4)}
function lum(r,g,b){return 0.2126*srgb(r)+0.7152*srgb(g)+0.0722*srgb(b)}
function ratio(a,b){const x=Math.max(a,b),y=Math.min(a,b);return (x+0.05)/(y+0.05)}
function avgColor(pngBuffer) {
  const tmp = path.join(os.tmpdir(), 'cc-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.png');
  fs.writeFileSync(tmp, pngBuffer);
  const r = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', tmp, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 64 * 1024 * 1024 });
  try { fs.unlinkSync(tmp); } catch {}
  if (r.status !== 0) throw new Error('ffmpeg 解码失败: ' + String(r.stderr || '').slice(0, 200));
  const raw = r.stdout;
  let rr = 0, gg = 0, bb = 0;
  const n = Math.floor(raw.length / 3);
  for (let i = 0; i < n; i += 1) { rr += raw[i*3]; gg += raw[i*3+1]; bb += raw[i*3+2]; }
  return [Math.round(rr / n), Math.round(gg / n), Math.round(bb / n)];
}

const TARGETS = [
  { sel: '.auth--login .auth-visual h1', name: '登录页大标题' },
  { sel: '.auth--login .auth-visual p', name: '登录页说明文字' },
  { sel: '.auth--login .auth-points li span', name: '登录页卖点条目' },
  { sel: '.auth--login .auth-caption', name: '登录页底部版权行' },
  { sel: '.auth--login .field-label', name: '登录页表单标签' },
  { sel: '.auth--login .field-input', name: '登录页输入框底' },
  { sel: '.auth--login .field-input input', name: '登录页输入框内文字' },
  { sel: '.auth--login .btn-primary', name: '登录页主按钮' },
  { sel: '.auth--login .btn-ghost', name: '登录页次按钮' },
  { sel: '.auth--login .auth-switch', name: '登录页切换行' },
  { sel: '.auth--login .notice-strip', name: '登录页公告条' },
  { sel: '.auth--login .auth-card-head h2', name: '登录卡标题' },
  { sel: '.auth--login .auth-eyebrow', name: '登录页 eyebrow' },
];

(async () => {
  const exe = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
  const child = spawn(exe, ['.', '--test-profile', '--remote-debugging-port=' + PORT], { cwd: ROOT, stdio: 'ignore', windowsHide: true });
  const stop = () => { try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {} };
  let target = null;
  for (let i = 0; i < 100 && !target; i += 1) { await sleep(400); try { const list = await getJson('/json'); target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl); } catch {} }
  if (!target) { stop(); throw new Error('等 CDP page target 超时'); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pend = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400)); return r.result?.result?.value; };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1320, height: 900, deviceScaleFactor: 1, mobile: false });
  for (let i = 0; i < 60; i += 1) { if (await ev("Boolean(document.querySelector('.auth-card input, .game-rail'))")) break; await sleep(400); }
  await ev('(async () => { try { await window.electronAPI?.auth?.logout?.(); } catch (e) {} return true; })()');
  await send('Page.reload', { ignoreCache: false });
  await sleep(1800);
  for (let i = 0; i < 60; i += 1) { if (await ev("Boolean(document.querySelector('.auth-card input'))")) break; await sleep(400); }
  await sleep(1200);

  const report = [];
  for (const t of TARGETS) {
    const info = await ev(`(() => { const el = document.querySelector(${JSON.stringify(t.sel)}); if (!el) return null; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), color: cs.color, fontSize: cs.fontSize }; })()`);
    if (!info || info.w < 2 || info.h < 2) { report.push({ name: t.name, sel: t.sel, error: 'not found' }); continue; }
    await ev(`(() => { const el = document.querySelector(${JSON.stringify(t.sel)}); if (!el) return false; el.dataset.ccHide = '1'; const st = document.createElement('style'); st.dataset.ccStyle = '1'; st.textContent = '[data-cc-hide], [data-cc-hide] * { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; }'; document.head.appendChild(st); return true; })()`);
    await sleep(180);
    const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: info.x, y: info.y, width: info.w, height: info.h, scale: 1 } });
    await ev("(() => { document.querySelectorAll('[data-cc-style]').forEach((el) => el.remove()); document.querySelectorAll('[data-cc-hide]').forEach((el) => delete el.dataset.ccHide); return true; })()");
    const bg = avgColor(Buffer.from(shot.result.data, 'base64'));
    const fg = String(info.color || '').match(/[\d.]+/g).map(Number);
    report.push({ name: t.name, color: info.color, fontSize: info.fontSize, bg, ratio: Math.round(ratio(lum(fg[0], fg[1], fg[2]), lum(bg[0], bg[1], bg[2])) * 100) / 100 });
  }

  const focusInfo = await ev(`(() => { const input = document.querySelector('.auth--login .field-input input'); if (!input) return null; input.focus(); const wrap = input.closest('.field-input'); const cs = getComputedStyle(wrap); const ci = getComputedStyle(input); const ph = getComputedStyle(input, '::placeholder'); return { wrapBorderColor: cs.borderColor, wrapBoxShadow: cs.boxShadow, inputOutlineColor: ci.outlineColor, inputBorderColor: ci.borderColor, inputBoxShadow: ci.boxShadow, placeholderColor: ph.color }; })()`);
  const actionColors = await ev(`(() => { const out = []; for (const el of document.querySelectorAll('.btn, button, a')) { if (!el.offsetParent) continue; const cs = getComputedStyle(el); const bg = cs.backgroundColor; const img = cs.backgroundImage; const m = bg.match(/rgba?\\(([^)]+)\\)/); const p = m ? m[1].split(',').map(Number) : null; const solid = p && p.length >= 4 && p[3] >= 0.5 ? bg : null; const gradient = img && img !== 'none' ? img : null; if (!solid && !gradient) continue; out.push({ cls: String(el.className).slice(0, 70), solid, gradient: gradient ? gradient.slice(0, 160) : null }); } return out; })()`);

  console.log(JSON.stringify({ report, focusInfo, actionColors }, null, 2));
  ws.close(); stop(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });