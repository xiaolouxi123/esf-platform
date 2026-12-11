/**
 * 顶栏神龙动画专项验证（真 Electron + 真本地 API）。
 *  1. 动画是否真的在播：currentTime 两次采样是否前进、paused/loop/muted；
 *  2. 宽度是否避开导航：video 右缘 vs nav 左缘；
 *  3. 文字可读性：把品牌文字设透明后截它外接框，得到「字实际压着的底色」（含龙），
 *     与文字自身计算色算 WCAG 对比度；
 *  4. 相隔 1.2 秒拍两张，证明画面在动。
 * 像素解码走 ffmpeg（不依赖 sharp）。
 */
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { readCredentials } = require('./credentials.cjs');

const ROOT = path.resolve(__dirname, '..');
const FFMPEG = path.join(ROOT, 'node_modules', 'ffmpeg-static', 'ffmpeg.exe');
const PORT = Number(process.argv.find((a) => a.startsWith('--port='))?.split('=')[1]) || 9410;
const [W, H] = (process.argv.find((a) => a.startsWith('--size='))?.split('=')[1] || '1320x900').split('x').map(Number);
const OUT = path.join(ROOT, 'shots', 'local', 'dragon-2026-12');
const { user: USER, pass: PASS } = readCredentials();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function getJson(p){return new Promise((res,rej)=>{http.get({host:'127.0.0.1',port:PORT,path:p},r=>{let b='';r.on('data',c=>b+=c);r.on('end',()=>{try{res(JSON.parse(b))}catch(e){rej(e)}})}).on('error',rej)})}
function srgb(c){c/=255;return c<=0.03928?c/12.92:Math.pow((c+0.055)/1.055,2.4)}
function lum(r,g,b){return 0.2126*srgb(r)+0.7152*srgb(g)+0.0722*srgb(b)}
function ratio(a,b){const x=Math.max(a,b),y=Math.min(a,b);return (x+0.05)/(y+0.05)}

function rawRgb(pngBuffer) {
  const tmp = path.join(os.tmpdir(), 'cc-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.png');
  fs.writeFileSync(tmp, pngBuffer);
  const r = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', tmp, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 64 * 1024 * 1024 });
  try { fs.unlinkSync(tmp); } catch {}
  if (r.status !== 0) throw new Error('ffmpeg 解码失败: ' + String(r.stderr || '').slice(0, 200));
  return r.stdout;
}
function avgColor(pngBuffer) {
  const raw = rawRgb(pngBuffer);
  let r = 0, g = 0, b = 0;
  const n = Math.floor(raw.length / 3);
  for (let i = 0; i < n; i += 1) { r += raw[i*3]; g += raw[i*3+1]; b += raw[i*3+2]; }
  return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
}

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
  const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300)); return r.result?.result?.value; };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  for (let i = 0; i < 60; i += 1) { if (await ev("Boolean(document.querySelector('.auth-card input, .game-rail'))")) break; await sleep(400); }
  await ev('(async () => { try { await window.electronAPI?.auth?.logout?.(); } catch (e) {} return true; })()');
  await send('Page.reload', { ignoreCache: false });
  await sleep(1800);
  for (let i = 0; i < 60; i += 1) { if (await ev("Boolean(document.querySelector('.auth-card input'))")) break; await sleep(400); }
  await ev(`(() => { const inputs = document.querySelectorAll('.auth-card input'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; const put = (el, v) => { setter.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); }; put(inputs[0], ${JSON.stringify(USER)}); put(inputs[1], ${JSON.stringify(PASS)}); document.querySelector('.auth-card button[type=submit]').click(); return true; })()`);
  for (let i = 0; i < 60; i += 1) { if (await ev("Boolean(document.querySelector('.game-rail')) && !document.querySelector('.auth-card')")) break; await sleep(500); }
  await sleep(1500);

  const probe = `(() => {
    const v = document.querySelector('.brand-dragon');
    const nav = document.querySelector('.nav');
    const mark = document.querySelector('.brand-mark');
    if (!v) return { missing: true };
    const r = v.getBoundingClientRect();
    const n = nav ? nav.getBoundingClientRect() : null;
    const m = mark ? mark.getBoundingClientRect() : null;
    return {
      tag: v.tagName, src: String(v.currentSrc || v.src).split('/').pop(),
      videoWidth: v.videoWidth || null, videoHeight: v.videoHeight || null,
      duration: v.duration || null, paused: v.paused, loop: v.loop, muted: v.muted,
      readyState: v.readyState, currentTime: v.currentTime,
      box: { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), height: Math.round(r.height) },
      markRight: m ? Math.round(m.right) : null,
      navLeft: n ? Math.round(n.left) : null,
      gapToNav: n ? Math.round(n.left - r.right) : null,
      blend: getComputedStyle(v).mixBlendMode, objectFit: getComputedStyle(v).objectFit,
    };
  })()`;
  const first = await ev(probe);
  const shotA = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 300, height: 70, scale: 1 } });
  await sleep(1200);
  const second = await ev(probe);
  const shotB = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 300, height: 70, scale: 1 } });
  fs.mkdirSync(OUT, { recursive: true });
  const bufA = Buffer.from(shotA.result.data, 'base64');
  const bufB = Buffer.from(shotB.result.data, 'base64');
  fs.writeFileSync(path.join(OUT, 'motion-a-' + W + 'x' + H + '.png'), bufA);
  fs.writeFileSync(path.join(OUT, 'motion-b-' + W + 'x' + H + '.png'), bufB);

  const contrast = [];
  for (const sel of ['.brand-text b', '.brand-text small']) {
    const info = await ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), color: cs.color, fontSize: cs.fontSize }; })()`);
    if (!info) continue;
    await ev("(() => { const st = document.createElement('style'); st.dataset.cc = '1'; st.textContent = '.brand-text, .brand-text * { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; }'; document.head.appendChild(st); return true; })()");
    await sleep(180);
    const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: info.x, y: info.y, width: info.w, height: info.h, scale: 1 } });
    await ev("(() => { document.querySelectorAll('[data-cc]').forEach((el) => el.remove()); return true; })()");
    const bg = avgColor(Buffer.from(shot.result.data, 'base64'));
    const fg = String(info.color).match(/[\d.]+/g).map(Number);
    contrast.push({ sel, fontSize: info.fontSize, color: info.color, bg, ratio: Math.round(ratio(lum(fg[0], fg[1], fg[2]), lum(bg[0], bg[1], bg[2])) * 100) / 100 });
  }

  const A = rawRgb(bufA);
  const B = rawRgb(bufB);
  let changed = 0;
  for (let i = 0; i < A.length; i += 1) { if (Math.abs(A[i] - B[i]) > 6) changed += 1; }
  const motionChangedPct = Math.round(changed / A.length * 10000) / 100;

  console.log(JSON.stringify({ size: W + 'x' + H, first, second, currentTimeAdvanced: Math.round((second.currentTime - first.currentTime) * 1000) / 1000, motionChangedPct, contrast }, null, 2));
  ws.close(); stop(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });