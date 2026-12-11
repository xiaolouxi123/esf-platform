#!/usr/bin/env node
'use strict';
/* GIF 帧序反转（字节级无损）—— 见 KB decision/review-hero-gif-2026-12.md */
const fs = require('fs');
const path = require('path');

function parseGif(buf) {
  const sig = buf.toString('latin1', 0, 6);
  if (!/^GIF8[79]a$/.test(sig)) throw new Error('not gif: ' + sig);
  let p = 6;
  const lsdRaw = buf.subarray(p, p + 7);
  const width = lsdRaw.readUInt16LE(0);
  const height = lsdRaw.readUInt16LE(2);
  const packed = lsdRaw[4];
  const bgIndex = lsdRaw[5];
  p += 7;
  let gct = null;
  if (packed & 0x80) {
    const n = 3 * (1 << ((packed & 7) + 1));
    gct = buf.subarray(p, p + n);
    p += n;
  }
  const frames = [];
  let loopExt = null;
  let trailer = null;
  let pendingGce = null;
  let pendingExt = [];
  let droppedExt = 0;
  while (p < buf.length) {
    const marker = buf[p];
    if (marker === 0x21) {
      const label = buf[p + 1];
      const start = p;
      p += 2;
      const subs = [];
      while (p < buf.length) {
        const len = buf[p];
        p += 1;
        if (len === 0) break;
        subs.push(buf.subarray(p, p + len));
        p += len;
      }
      const raw = buf.subarray(start, p);
      if (label === 0xf9) {
        const d = subs[0] || Buffer.alloc(4);
        pendingGce = { raw: raw, disposal: (d[0] >> 2) & 7, transparentFlag: d[0] & 1, delay: d.readUInt16LE(1), transparentIndex: d[3] };
      } else if (label === 0xff) {
        loopExt = { raw: raw, loop: 0 };
        if (subs[1] && subs[1].length >= 3 && subs[1][0] === 1) loopExt.loop = subs[1][1] | (subs[1][2] << 8);
      } else {
        droppedExt += 1;
        pendingExt.push(raw);
      }
    } else if (marker === 0x2c) {
      const left = buf.readUInt16LE(p + 1);
      const top = buf.readUInt16LE(p + 3);
      const fw = buf.readUInt16LE(p + 5);
      const fh = buf.readUInt16LE(p + 7);
      const fpacked = buf[p + 9];
      let q = p + 10;
      let lct = null;
      if (fpacked & 0x80) {
        const n = 3 * (1 << ((fpacked & 7) + 1));
        lct = buf.subarray(q, q + n);
        q += n;
      }
      const minCodeSize = buf[q];
      q += 1;
      const dataSubs = [];
      while (q < buf.length) {
        const len = buf[q];
        q += 1;
        if (len === 0) break;
        dataSubs.push(buf.subarray(q, q + len));
        q += len;
      }
      frames.push({ preExt: pendingExt, gce: pendingGce, imageRaw: buf.subarray(p, q), lct: lct, left: left, top: top, width: fw, height: fh, interlaced: !!(fpacked & 0x40), hasLct: !!(fpacked & 0x80), minCodeSize: minCodeSize, data: Buffer.concat(dataSubs) });
      pendingGce = null;
      pendingExt = [];
      p = q;
    } else if (marker === 0x3b) {
      trailer = buf.subarray(p, p + 1);
      p += 1;
      break;
    } else {
      break;
    }
  }
  return { sig: sig, width: width, height: height, packed: packed, bgIndex: bgIndex, lsdRaw: lsdRaw, gct: gct, frames: frames, loopExt: loopExt, trailer: trailer, tail: buf.subarray(p), bytes: buf.length, droppedExt: droppedExt };
}

function lzwDecode(data, minCodeSize, pixelCount) {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  const out = Buffer.alloc(pixelCount);
  let codeSize = minCodeSize + 1;
  let next = eoi + 1;
  let dict = [];
  const reset = () => {
    dict = [];
    for (let i = 0; i < clear; i++) dict.push([i]);
    dict.push([]);
    dict.push([]);
  };
  reset();
  let bitPos = 0;
  let o = 0;
  let prev = null;
  const readCode = () => {
    let code = 0;
    for (let i = 0; i < codeSize; i++) {
      const byte = data[bitPos >> 3];
      if (byte === undefined) return eoi;
      code |= ((byte >> (bitPos & 7)) & 1) << i;
      bitPos++;
    }
    return code;
  };
  while (o < pixelCount) {
    const code = readCode();
    if (code === eoi) break;
    if (code === clear) {
      codeSize = minCodeSize + 1;
      next = eoi + 1;
      reset();
      prev = null;
      continue;
    }
    let entry;
    if (code < dict.length && dict[code]) entry = dict[code];
    else if (prev) entry = prev.concat([prev[0]]);
    else break;
    for (let i = 0; i < entry.length && o < pixelCount; i++) out[o++] = entry[i];
    if (prev) {
      dict[next] = prev.concat([entry[0]]);
      next += 1;
      if (next === (1 << codeSize) && codeSize < 12) codeSize += 1;
    }
    prev = entry;
  }
  return out;
}

function paletteOf(gif, frame) {
  const table = frame.hasLct ? frame.lct : gif.gct;
  if (!table) return null;
  const rgb = Buffer.alloc(table.length);
  table.copy(rgb);
  return rgb;
}

function composeFrames(gif) {
  const width = gif.width;
  const height = gif.height;
  const bg = gif.bgIndex;
  const canvas = new Uint8Array(width * height).fill(bg);
  const snapshots = [];
  const stats = [];
  for (const f of gif.frames) {
    const saved = canvas.slice();
    const idx = lzwDecode(f.data, f.minCodeSize, f.width * f.height);
    const trans = f.gce && f.gce.transparentFlag ? f.gce.transparentIndex : -1;
    let drawn = 0;
    for (let y = 0; y < f.height; y++) {
      for (let x = 0; x < f.width; x++) {
        const v = idx[y * f.width + x];
        if (v === trans) continue;
        const px = f.left + x;
        const py = f.top + y;
        if (px < 0 || py < 0 || px >= width || py >= height) continue;
        canvas[py * width + px] = v;
        drawn++;
      }
    }
    snapshots.push(canvas.slice());
    stats.push({ drawnRatio: drawn / (width * height), transparentUsed: trans >= 0 && drawn < width * height, palette: paletteOf(gif, f) });
    const disposal = f.gce ? f.gce.disposal : 0;
    if (disposal === 2) {
      for (let y = 0; y < f.height; y++) {
        for (let x = 0; x < f.width; x++) {
          const px = f.left + x;
          const py = f.top + y;
          if (px >= 0 && py >= 0 && px < width && py < height) canvas[py * width + px] = bg;
        }
      }
    } else if (disposal === 3) {
      canvas.set(saved);
    }
  }
  return { snapshots: snapshots, stats: stats };
}

function canvasDiff(a, b, palA, palB) {
  let sum = 0;
  let max = 0;
  let changed = 0;
  for (let i = 0; i < a.length; i++) {
    const ia = a[i];
    const ib = b[i];
    let d = 0;
    if (palA && palB) {
      d = (Math.abs(palA[ia * 3] - palB[ib * 3]) + Math.abs(palA[ia * 3 + 1] - palB[ib * 3 + 1]) + Math.abs(palA[ia * 3 + 2] - palB[ib * 3 + 2])) / 3;
    } else if (ia !== ib) {
      d = 255;
    }
    sum += d;
    if (d > max) max = d;
    if (d > 12) changed++;
  }
  return { meanDiff: sum / a.length, maxDiff: max, changedRatio: changed / a.length };
}

function analyze(file) {
  const buf = fs.readFileSync(file);
  const gif = parseGif(buf);
  const comp = composeFrames(gif);
  const n = gif.frames.length;
  const delays = gif.frames.map((f) => (f.gce ? f.gce.delay : 0));
  const hist = {};
  for (const d of delays) hist[d] = (hist[d] || 0) + 1;
  const report = {
    file: file,
    bytes: gif.bytes,
    size: gif.width + 'x' + gif.height,
    globalPalette: gif.gct ? gif.gct.length / 3 : 0,
    loop: gif.loopExt ? gif.loopExt.loop : null,
    frames: n,
    totalMs: delays.reduce((a, b) => a + b, 0) * 10,
    delayHistogram: hist,
    fullCanvasFrames: gif.frames.filter((f) => f.left === 0 && f.top === 0 && f.width === gif.width && f.height === gif.height).length,
    transparentFrames: comp.stats.filter((s) => s.transparentUsed).length,
    disposalHistogram: gif.frames.reduce((m, f) => { const d = f.gce ? f.gce.disposal : 0; m[d] = (m[d] || 0) + 1; return m; }, {}),
    interlaced: gif.frames.filter((f) => f.interlaced).length,
    framesWithLct: gif.frames.filter((f) => f.hasLct).length,
    droppedExt: gif.droppedExt,
    delays: delays
  };
  report.avgDelayMs = n ? Math.round((report.totalMs / n) * 100) / 100 : 0;
  if (n >= 1) {
    const palA = comp.stats[0].palette;
    const palB = comp.stats[n - 1].palette;
    report.seam = canvasDiff(comp.snapshots[0], comp.snapshots[n - 1], palA, palB);
    report.loopStep = canvasDiff(comp.snapshots[n - 1], comp.snapshots[0], palB, palA);
    report.innerSteps = [];
    for (let i = 1; i < n; i++) {
      report.innerSteps.push(canvasDiff(comp.snapshots[i - 1], comp.snapshots[i], comp.stats[i - 1].palette, comp.stats[i].palette).meanDiff);
    }
    report.innerStepMax = report.innerSteps.length ? Math.max.apply(null, report.innerSteps) : 0;
    report.innerStepMean = report.innerSteps.length ? report.innerSteps.reduce((a, b) => a + b, 0) / report.innerSteps.length : 0;
  }
  return { gif: gif, report: report };
}

function writeGif(gif, frames, outFile) {
  const parts = [];
  parts.push(Buffer.from(gif.sig, 'latin1'));
  parts.push(gif.lsdRaw);
  if (gif.gct) parts.push(gif.gct);
  if (gif.loopExt) parts.push(gif.loopExt.raw);
  for (const f of frames) {
    for (const ext of f.preExt || []) parts.push(ext);
    if (f.gce) parts.push(f.gce.raw);
    parts.push(f.imageRaw);
  }
  if (gif.trailer) parts.push(gif.trailer);
  if (gif.tail && gif.tail.length) parts.push(gif.tail);
  const out = Buffer.concat(parts);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, out);
  return out.length;
}

function main(argv) {
  const cmd = argv[0];
  if (cmd === 'analyze') {
    const a = analyze(argv[1]);
    const r = a.report;
    const lines = [
      'file           : ' + r.file,
      'bytes          : ' + r.bytes,
      'size           : ' + r.size,
      'globalPalette  : ' + r.globalPalette,
      'loop           : ' + r.loop,
      'frames         : ' + r.frames,
      'totalDuration  : ' + r.totalMs + ' ms',
      'avgDelay       : ' + r.avgDelayMs + ' ms',
      'delayHistogram : ' + JSON.stringify(r.delayHistogram),
      'fullCanvas     : ' + r.fullCanvasFrames,
      'transparent    : ' + r.transparentFrames,
      'disposal       : ' + JSON.stringify(r.disposalHistogram),
      'interlaced     : ' + r.interlaced,
      'framesWithLCT  : ' + r.framesWithLct,
      'droppedExt     : ' + r.droppedExt,
      'loopStep mean  : ' + (r.loopStep ? r.loopStep.meanDiff.toFixed(2) : '-') + '  max=' + (r.loopStep ? r.loopStep.maxDiff.toFixed(0) : '-'),
      'innerStep mean : ' + (r.innerStepMean || 0).toFixed(2) + '  max=' + (r.innerStepMax || 0).toFixed(2),
      'seam mean      : ' + (r.seam ? r.seam.meanDiff.toFixed(2) : '-') + '  max=' + (r.seam ? r.seam.maxDiff.toFixed(0) : '-') + '  changed=' + (r.seam ? (r.seam.changedRatio * 100).toFixed(2) : '-') + '%'
    ];
    process.stdout.write(lines.join('\n') + '\n');
    return 0;
  }
  if (cmd === 'reverse') {
    const a = analyze(argv[1]);
    const reversed = a.gif.frames.slice().reverse();
    const bytes = writeGif(a.gif, reversed, argv[2]);
    process.stdout.write('写出 ' + argv[2] + ' (' + bytes + ' bytes)\n');
    return 0;
  }
  if (cmd === 'build') {
    const blendArg = argv.filter((x) => x.indexOf('--blend=') === 0)[0];
    const blend = blendArg ? parseInt(blendArg.split('=')[1], 10) : 0;
    const delayArg = argv.filter((x) => x.indexOf('--delay=') === 0)[0];
    const delayMs = delayArg ? parseInt(delayArg.split('=')[1], 10) : 0;
    const mirror = argv.includes('--mirror');
    const res = buildReversed(argv[1], argv[2], blend, delayMs, mirror);
    process.stdout.write('写出 ' + argv[2] + ' (' + res.bytes + ' bytes)，帧数 ' + res.frames + '（原 ' + res.srcFrames + '，接缝溶解 +' + res.blendAdded + '，透明索引 ' + res.transparent + '，空帧 ' + res.emptyFrames + '）\n');
    return 0;
  }
  if (cmd === 'roundtrip') {
    const a = analyze(argv[1]);
    const gif = a.gif;
    const vis = visibleFrames(gif);
    const minCodeSize = Math.max(2, Math.min(8, Math.round(Math.log2(gif.gct.length / 3))));
    let worst = 0;
    for (let i = 0; i < Math.min(3, vis.length); i++) {
      const enc = lzwEncode(vis[i], minCodeSize);
      const dec = lzwDecode(enc, minCodeSize, vis[i].length);
      let diff = 0;
      for (let k = 0; k < vis[i].length; k++) if (vis[i][k] !== dec[k]) diff++;
      if (diff > worst) worst = diff;
    }
    process.stdout.write('编码器自检：前 3 帧 round-trip 像素差异最大 = ' + worst + '\n');
    return worst === 0 ? 0 : 1;
  }
  if (cmd === 'compare') {
    const a = analyze(argv[1]);
    const b = analyze(argv[2]);
    const A = visibleFrames(a.gif);
    const B = visibleFrames(b.gif);
    let maxMean = 0;
    let sum = 0;
    for (let i = 0; i < B.length; i++) {
      const j = a.report.frames - 1 - i;
      if (j < 0) break;
      const d = canvasDiff(B[i], A[j], b.gif.gct, a.gif.gct);
      sum += d.meanDiff;
      if (d.meanDiff > maxMean) maxMean = d.meanDiff;
    }
    process.stdout.write('视觉对比：反转后第 i 帧 vs 原第 n-1-i 帧，最大帧间 mean 差 = ' + maxMean.toFixed(3) + '，平均 = ' + (sum / B.length).toFixed(3) + '\n');
    return maxMean < 3 ? 0 : 1;
  }
  if (cmd === 'verify') {
    const a = analyze(argv[1]);
    const b = analyze(argv[2]);
    const n = a.report.frames;
    const rows = [
      ['帧数一致', a.report.frames === b.report.frames],
      ['尺寸一致', a.report.size === b.report.size],
      ['循环次数一致', a.report.loop === b.report.loop],
      ['帧间隔已反转且逐帧相等', a.report.delays.every((d, i) => d === b.report.delays[n - 1 - i])],
      ['每帧图像数据逐字节未重编码', a.gif.frames.every((f, i) => f.imageRaw.equals(b.gif.frames[n - 1 - i].imageRaw))],
      ['全局调色板未改', !!(a.gif.gct && b.gif.gct && a.gif.gct.equals(b.gif.gct))],
      ['总时长不变', a.report.totalMs === b.report.totalMs]
    ];
    let ok = true;
    for (const row of rows) {
      if (!row[1]) ok = false;
      process.stdout.write((row[1] ? '[PASS] ' : '[FAIL] ') + row[0] + '\n');
    }
    process.stdout.write('原文件 loopStep mean=' + (a.report.loopStep ? a.report.loopStep.meanDiff.toFixed(2) : '-') +
      '  反转后 loopStep mean=' + (b.report.loopStep ? b.report.loopStep.meanDiff.toFixed(2) : '-') + '\n');
    process.stdout.write('原文件 innerStep max=' + (a.report.innerStepMax || 0).toFixed(2) +
      '  反转后 innerStep max=' + (b.report.innerStepMax || 0).toFixed(2) + '\n');
    return ok ? 0 : 1;
  }
  process.stderr.write('用法: gif-reverse.cjs analyze|reverse|verify ...\n');
  return 2;
}

if (require.main === module) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write('错误: ' + (err && err.stack ? err.stack : err) + '\n');
    process.exitCode = 1;
  }
}


/* ---------------------------------------------------- LZW 编码（重建帧） */

function lzwEncode(pixels, minCodeSize) {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  let codeSize = minCodeSize + 1;
  let next = eoi + 1;
  let table = new Map();
  const bytes = [];
  let bitBuf = 0;
  let bitCount = 0;
  const emit = (code) => {
    bitBuf |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      bytes.push(bitBuf & 0xff);
      bitBuf = Math.floor(bitBuf / 256);
      bitCount -= 8;
    }
  };
  emit(clear);
  let curCode = -1;
  for (let i = 0; i < pixels.length; i++) {
    const k = pixels[i];
    if (curCode < 0) { curCode = k; continue; }
    const key = curCode * 4096 + k;
    const found = table.get(key);
    if (found !== undefined) { curCode = found; continue; }
    emit(curCode);
    if (next === 4096) {
      emit(clear);
      table = new Map();
      next = eoi + 1;
      codeSize = minCodeSize + 1;
    } else {
      if (next >= (1 << codeSize) && codeSize < 12) codeSize++;
      table.set(key, next);
      next++;
    }
    curCode = k;
  }
  if (curCode >= 0) emit(curCode);
  emit(eoi);
  if (bitCount > 0) bytes.push(bitBuf & 0xff);
  return Buffer.from(bytes);
}

function nearestIndex(pal, r, g, b) {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < pal.length / 3; i++) {
    const dr = pal[i * 3] - r;
    const dg = pal[i * 3 + 1] - g;
    const db = pal[i * 3 + 2] - b;
    const d = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

/** 两帧全画布索引按 t 混合（t=0 取 a，t=1 取 b），结果量化回原调色板 */
function blendFrames(gif, a, b, t, pal) {
  const out = new Uint8Array(a.length);
  const outR = Buffer.alloc(a.length * 3);
  const outG = Buffer.alloc(a.length * 3);
  const outB = Buffer.alloc(a.length * 3);
  for (let i = 0; i < a.length; i++) {
    const ia = a[i] * 3;
    const ib = b[i] * 3;
    outR[i] = Math.round(pal[ia] * (1 - t) + pal[ib] * t);
    outG[i] = Math.round(pal[ia + 1] * (1 - t) + pal[ib + 1] * t);
    outB[i] = Math.round(pal[ia + 2] * (1 - t) + pal[ib + 2] * t);
  }
  for (let i = 0; i < a.length; i++) out[i] = nearestIndex(pal, outR[i], outG[i], outB[i]);
  return out;
}

/** 用整帧（全画布）重编码一个 GIF：调色板 / 尺寸 / 帧间隔保持不变 */
function encodeFullFrames(gif, frames, outFile, extraDelayMs) {
  const pal = gif.gct;
  const minCodeSize = Math.max(2, Math.min(8, Math.round(Math.log2(pal.length / 3))));
  const parts = [];
  parts.push(Buffer.from(gif.sig, 'latin1'));
  parts.push(gif.lsdRaw);
  parts.push(gif.gct);
  if (gif.loopExt) parts.push(gif.loopExt.raw);
  for (const fr of frames) {
    const delay = Math.max(0, Math.round(fr.delay / 10));
    const gce = Buffer.from([0x21, 0xf9, 0x04, 0x04, delay & 0xff, (delay >> 8) & 0xff, 0x00, 0x00]);
    parts.push(gce);
    const desc = Buffer.alloc(10);
    desc[0] = 0x2c;
    desc.writeUInt16LE(0, 1);
    desc.writeUInt16LE(0, 3);
    desc.writeUInt16LE(gif.width, 5);
    desc.writeUInt16LE(gif.height, 7);
    desc[9] = 0x00;
    parts.push(desc);
    parts.push(Buffer.from([minCodeSize]));
    const data = lzwEncode(fr.pixels, minCodeSize);
    for (let off = 0; off < data.length; off += 255) {
      const chunk = data.subarray(off, Math.min(off + 255, data.length));
      parts.push(Buffer.from([chunk.length]));
      parts.push(chunk);
    }
    parts.push(Buffer.from([0x00]));
  }
  parts.push(Buffer.from([0x3b]));
  const out = Buffer.concat(parts);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, out);
  return out.length;
}

/** 合成帧取「上一帧画布 + 本帧内容」，即用户真正看到的画面 */
function visibleFrames(gif) {
  const comp = composeFrames(gif);
  return comp.snapshots;
}


/* --------------------------------- 差分编码（整帧 + 透明跳过未变化像素） */

/** 在调色板里找一个「任何可见画面都没用过」的索引当透明色 */
function pickTransparentIndex(gif, visible) {
  const used = new Uint8Array(256);
  for (const f of visible) {
    for (let i = 0; i < f.length; i++) {
      const v = f[i];
      if (v < 256) used[v] = 1;
    }
  }
  const gceTransparent = gif.frames.map((f) => (f.gce && f.gce.transparentFlag ? f.gce.transparentIndex : -1))
    .filter((x) => x >= 0);
  const prefer = gceTransparent.find((x) => x < 256 && !used[x]);
  if (prefer !== undefined) return prefer;
  for (let i = 0; i < 256; i++) if (!used[i]) return i;
  return -1;
}

function encodeDeltaFrames(gif, frames, outFile, outWidth) {
  const pal = gif.gct;
  const minCodeSize = Math.max(2, Math.min(8, Math.round(Math.log2(pal.length / 3))));
  const w = outWidth || gif.width;
  const h = gif.height;
  const transparent = pickTransparentIndex(gif, frames.map((f) => f.pixels));
  const canvas = new Uint8Array(w * h).fill(gif.bgIndex);
  const parts = [];
  parts.push(Buffer.from(gif.sig, 'latin1'));
  parts.push(gif.lsdRaw);
  parts.push(gif.gct);
  if (gif.loopExt) parts.push(gif.loopExt.raw);
  let emptyFrames = 0;
  for (let fi = 0; fi < frames.length; fi++) {
    const cur = frames[fi].pixels;
    const delay = Math.max(0, Math.round(frames[fi].delay / 10));
    let x0 = 0;
    let y0 = 0;
    let rw = w;
    let rh = h;
    let useTransparent = fi > 0 && transparent >= 0;
    if (useTransparent) {
      let minX = w;
      let minY = h;
      let maxX = -1;
      let maxY = -1;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (cur[y * w + x] !== canvas[y * w + x]) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < 0) {
        rw = 1;
        rh = 1;
        emptyFrames++;
      } else {
        x0 = minX;
        y0 = minY;
        rw = maxX - minX + 1;
        rh = maxY - minY + 1;
      }
    }
    const packed = useTransparent ? 0x05 : 0x04;
    const gce = Buffer.from([0x21, 0xf9, 0x04, packed, delay & 0xff, (delay >> 8) & 0xff, transparent >= 0 ? transparent : 0x00, 0x00]);
    parts.push(gce);
    const desc = Buffer.alloc(10);
    desc[0] = 0x2c;
    desc.writeUInt16LE(x0, 1);
    desc.writeUInt16LE(y0, 3);
    desc.writeUInt16LE(rw, 5);
    desc.writeUInt16LE(rh, 7);
    desc[9] = 0x00;
    parts.push(desc);
    parts.push(Buffer.from([minCodeSize]));
    const pixels = Buffer.alloc(rw * rh);
    if (useTransparent) {
      for (let y = 0; y < rh; y++) {
        for (let x = 0; x < rw; x++) {
          const p = (y0 + y) * w + (x0 + x);
          const cv = cur[p];
          pixels[y * rw + x] = cv === canvas[p] ? transparent : cv;
        }
      }
    } else {
      for (let y = 0; y < rh; y++) {
        for (let x = 0; x < rw; x++) pixels[y * rw + x] = cur[(y0 + y) * w + (x0 + x)];
      }
    }
    const data = lzwEncode(pixels, minCodeSize);
    for (let off = 0; off < data.length; off += 255) {
      const chunk = data.subarray(off, Math.min(off + 255, data.length));
      parts.push(Buffer.from([chunk.length]));
      parts.push(chunk);
    }
    parts.push(Buffer.from([0x00]));
    canvas.set(cur);
  }
  parts.push(Buffer.from([0x3b]));
  const out = Buffer.concat(parts);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, out);
  return { bytes: out.length, transparent: transparent, emptyFrames: emptyFrames };
}
/** 水平镜像拼接成无缝平铺单元：[X | flip(X)]，左右边缘一致，循环处无可见接缝 */
function mirrorTile(gif, pixels) {
  const w = gif.width;
  const h = gif.height;
  const out = new Uint8Array(w * 2 * h);
  for (let y = 0; y < h; y += 1) {
    const rowIn = y * w;
    const rowOut = y * (w * 2);
    for (let x = 0; x < w; x += 1) {
      out[rowOut + x] = pixels[rowIn + x];
      out[rowOut + w + x] = pixels[rowIn + (w - 1 - x)];
    }
  }
  return out;
}

function buildReversed(srcFile, outFile, blendCount, delayOverrideMs, mirror) {
  const a = analyze(srcFile);
  const gif = a.gif;
  const vis = visibleFrames(gif);
  const n = vis.length;
  const pal = gif.gct;
  const frames = [];
  for (let i = n - 1; i >= 0; i--) {
    frames.push({ pixels: mirror ? mirrorTile(gif, vis[i]) : vis[i], delay: a.report.delays[i] * 10 });
  }
  let blendAdded = 0;
  if (blendCount > 0 && n >= 2) {
    const from = vis[0];
    const to = vis[n - 1];
    for (let k = 1; k <= blendCount; k++) {
      const t = k / (blendCount + 1);
      const blended = blendFrames(gif, from, to, t, pal);
      frames.push({ pixels: mirror ? mirrorTile(gif, blended) : blended, delay: delayOverrideMs || (a.report.delays[0] * 10) });
      blendAdded++;
    }
  }
  const outWidth = mirror ? gif.width * 2 : gif.width;
  const lsd = Buffer.from(gif.lsdRaw);
  lsd.writeUInt16LE(outWidth, 0);
  const gifOut = { sig: gif.sig, lsdRaw: lsd, gct: gif.gct, loopExt: gif.loopExt, width: outWidth, height: gif.height, bgIndex: gif.bgIndex, frames: gif.frames };
  const enc = encodeDeltaFrames(gifOut, frames, outFile, outWidth);
  return { bytes: enc.bytes, frames: frames.length, blendAdded: blendAdded, srcFrames: n, transparent: enc.transparent, emptyFrames: enc.emptyFrames, outWidth: outWidth };
}

module.exports = { parseGif: parseGif, lzwDecode: lzwDecode, lzwEncode: lzwEncode, composeFrames: composeFrames, analyze: analyze, writeGif: writeGif, mirrorTile: mirrorTile };
