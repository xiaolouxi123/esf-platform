/**
 * 生成 data-gen.js：把原型里的地图表与版本记录直接取自真实源码，避免手抄漂移。
 *
 * 用法：node gen-data.cjs
 * 来源：esf-launcher/src/lib/maps.js、esf-launcher/src/data/releases.json
 */
const fs = require('fs');
const path = require('path');

const srcRoot = path.resolve(__dirname, '..', '..', '..', 'esf-launcher', 'src');
const mapsSource = fs.readFileSync(path.join(srcRoot, 'lib', 'maps.js'), 'utf8');
const releases = JSON.parse(fs.readFileSync(path.join(srcRoot, 'data', 'releases.json'), 'utf8'));

/* ---- 地图：解析 maps.js 里的 MAPS 对象 ---- */
const CATEGORY_LABEL = { versus: '对战', survival: '生存', story: '剧情', other: '其他' };
const body = mapsSource.split('const MAPS = {')[1].split('\n};')[0];
const entry = /^\s*'?([A-Za-z0-9_-]+)'?:\s*\[\s*'([^']*)'\s*,\s*'(\w+)'\s*\]/gm;
const maps = [];
let hit = null;
while ((hit = entry.exec(body))) {
  maps.push([hit[1], hit[2], CATEGORY_LABEL[hit[3]] || '其他']);
}

/* ---- 版本记录：按版本号倒序，与 ReleasesModal.jsx 的 SORTED 一致 ---- */
const compareVersion = (a, b) => {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
};
const sorted = [...releases].sort((a, b) => compareVersion(b.version, a.version));

const out = [];
out.push('/* 自动生成，请勿手改：node gen-data.cjs（来源 src/lib/maps.js、src/data/releases.json） */');
out.push('const MAPS = ' + JSON.stringify(maps) + ';');
out.push("const MAP_CATEGORIES = ['全部', '对战', '生存', '剧情', '收藏'];");
out.push('const RELEASES = ' + JSON.stringify(sorted.map((r, i) => ({
  v: r.version,
  date: r.date,
  summary: r.summary || '',
  items: r.items || [],
  cur: i === 0
})), null, 2) + ';');

const target = path.join(__dirname, 'data-gen.js');
fs.writeFileSync(target, out.join('\n') + '\n', 'utf8');
console.log('maps', maps.length, 'releases', sorted.length, '->', target);
