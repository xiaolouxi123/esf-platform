#!/usr/bin/env node
'use strict';
/*
 * 创意工坊场景素材抽取（2026-12-11）
 *
 * 用途：把 Steam 创意工坊条目里的 PKGV 场景包解出贴图，转成 WebP 供客户端使用。
 * 输入：条目目录（如 .../workshop/content/431960/3751548282）
 * 输出：条目目录同级的 PNG（原始贴图）与 WebP（可直接进前端）
 *
 * 格式说明：scene.pkg 是 Valve 的 PKGV 包，结构为
 *   'PKGV' + 版本(4B) + 条目数(u32) + [条目名长(u32) + 名字 + 数据偏移(u32) + 数据长度(u32)] * N + 数据区
 * 贴图 .tex 里内嵌 PNG（不是 BC 压缩），直接按 PNG 签名切出来即可。
 *
 * WebP 转换借系统里现成的 Chromium（客户端自带的 Electron）跑 canvas.toDataURL，
 * 不引第三方图像库；所以要先把客户端包跑起来并用 CDP 连上。
 *
 * 用法：
 *   node scripts/extract-workshop-scene.cjs <条目目录> [输出目录]
 *   node scripts/extract-workshop-scene.cjs <条目目录> [输出目录] --app=<ESF 平台.exe 路径>
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn, spawnSync } = require('child_process');

const PKG_MAGIC = 'PKGV';
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function parsePkg(buf) {
  if (buf.toString('latin1', 0, 4) !== PKG_MAGIC) throw new Error('不是 PKGV 包');
  let p = 12;
  const count = buf.readUInt32LE(p);
  p += 4;
  const entries = [];
  for (let i = 0; i < count; i += 1) {
    const nl = buf.readUInt32LE(p);
    p += 4;
    const name = buf.subarray(p, p + nl).toString('utf8');
    p += nl;
    const off = buf.readUInt32LE(p);
    p += 4;
    const size = buf.readUInt32LE(p);
    p += 4;
    entries.push({ name: name, off: off, size: size });
  }
  const base = p;
  return {
    entries: entries.map((e) => ({ name: e.name, data: buf.subarray(base + e.off, base + e.off + e.size) })),
    base: base
  };
}

function extractPngs(pkg, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const out = [];
  for (const e of pkg.entries) {
    if (!e.name.endsWith('.tex')) continue;
    const at = e.data.indexOf(PNG_SIG);
    if (at < 0) continue;
    const len = e.data.readUInt32LE(at - 4);
    const png = e.data.subarray(at, at + len);
    const name = path.basename(e.name).replace(/\.tex$/, '.png');
    fs.writeFileSync(path.join(outDir, name), png);
    out.push({ name: name, w: png.readUInt32BE(16), h: png.readUInt32BE(20), bytes: png.length });
  }
  return out;
}

function convertViaChromium(pngDir, outDir, appExe) {
  const PORT = 9396;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const getJson = (p) => new Promise((res, rej) => http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => { let b = ''; r.on('data', (c) => b += c); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } }); }).on('error', rej));
  const child = spawn(appExe, ['--review-build', '--instance=extract', '--remote-debugging-port=' + PORT], { cwd: path.dirname(appExe), stdio: 'ignore', windowsHide: true });
  const stop = () => { try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch (e) {} };
  return (async () => {
    try {
      let page = null;
      for (let i = 0; i < 60 && !page; i += 1) {
        await sleep(500);
        try { const list = await getJson('/json/list'); page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl); } catch (e) {}
      }
      if (!page) throw new Error('没连上 Chromium 调试端口');
      const ws = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
      let seq = 0;
      const pend = new Map();
      ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
      const send = (method, params) => new Promise((res) => { const id = ++seq; pend.set(id, res); ws.send(JSON.stringify({ id: id, method: method, params: params })); });
      const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.result && r.result.exceptionDetails) return null; return r.result && r.result.result ? r.result.result.value : null; };
      const results = [];
      for (const f of fs.readdirSync(pngDir).filter((x) => x.endsWith('.png'))) {
        const fileUrl = 'file:///' + path.join(pngDir, f).replace(/\\/g, '/');
        const expr = "(async () => { const img = new Image(); img.src = " + JSON.stringify(fileUrl) + "; await img.decode(); const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0); return c.toDataURL('image/webp', 0.86); })()";
        const dataUrl = await ev(expr);
        if (!dataUrl || dataUrl.indexOf('data:') !== 0) { process.stdout.write('跳过 ' + f + '\n'); continue; }
        const buf = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
        const outName = f.replace(/\.png$/, '.webp');
        fs.writeFileSync(path.join(outDir, outName), buf);
        results.push({ name: outName, bytes: buf.length });
        process.stdout.write(outName + '  ' + buf.length + ' B\n');
      }
      ws.close();
      return results;
    } finally {
      stop();
    }
  })();
}

async function main() {
  const args = process.argv.slice(2);
  const src = args[0];
  if (!src) { process.stderr.write('用法: extract-workshop-scene.cjs <条目目录> [输出目录] [--app=<exe>]\n'); return 2; }
  const appArg = args.filter((a) => a.indexOf('--app=') === 0)[0];
  const outDir = args.filter((a) => a.indexOf('--app=') !== 0)[1] || path.join(src, 'extracted');
  const appExe = appArg ? appArg.split('=').slice(1).join('=') : 'C:\\Users\\Administrator\\Desktop\\ESF平台-审核版\\ESF 平台.exe';
  const pkgPath = path.join(src, 'scene.pkg');
  if (!fs.existsSync(pkgPath)) { process.stderr.write('没找到 scene.pkg：' + pkgPath + '\n'); return 1; }
  const pkg = parsePkg(fs.readFileSync(pkgPath));
  process.stdout.write('条目 ' + pkg.entries.length + ' 个\n');
  const pngDir = path.join(outDir, 'png');
  const webpDir = path.join(outDir, 'webp');
  const pngs = extractPngs(pkg, pngDir);
  for (const p of pngs) process.stdout.write('PNG ' + p.name + '  ' + p.w + 'x' + p.h + '  ' + p.bytes + ' B\n');
  const scene = pkg.entries.find((e) => e.name === 'scene.json');
  if (scene) fs.writeFileSync(path.join(outDir, 'scene.json'), scene.data);
  await convertViaChromium(pngDir, webpDir, appExe);
  return 0;
}

main().then((code) => { process.exitCode = code; }).catch((err) => { process.stderr.write('出错: ' + ((err && err.stack) || err) + '\n'); process.exitCode = 1; });