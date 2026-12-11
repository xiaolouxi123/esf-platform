/**
 * 审核版打包（UI 打磨轮专用，2026-12-12）。
 *
 * 为什么另写一个而不改 scripts/build-review.mjs：
 *   build-review.mjs 由「修隐患任务」在改（要改成按提交号/时间戳出目录），
 *   这一轮不能碰它；而且 2026-12-12 用户拍板桌面整理——审核版一律出到
 *   C:\\Users\\Administrator\\ESF审核版\\ 下按提交号-时间建子目录，
 *   不再往桌面写，也不在桌面创建快捷方式。
 *
 * 产物结构与 build-review.mjs 一致：直接拿 node_modules\\electron\\dist + 源码目录，
 * 跳过 electron-builder（打包阶段很久且审核用）。
 *
 * 用法：node scripts\\build-review-local.cjs
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const here = path.dirname(__filename);
const pkgRoot = path.resolve(here, '..');
const repoRoot = path.resolve(pkgRoot, '..');

// 出包根目录：2026-12-12 用户拍板「桌面只留最后那一个审核版」，
// 任务自己的审核版统一收进这里，按提交号-时间建子目录。
const OUT_ROOT = path.join(process.env.USERPROFILE || 'C:\\Users\\Administrator', 'ESF审核版');

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

function shortSha() {
  try {
    return spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' })
      .stdout.trim() || 'nosha';
  } catch {
    return 'nosha';
  }
}

const TARGET = path.join(OUT_ROOT, `ESF平台-审核版-${shortSha()}-${stamp()}`);
const electronDist = path.join(pkgRoot, 'node_modules', 'electron', 'dist');

const APP_FILES = [
  'main.cjs',
  'preload.js',
  'api.cjs',
  'archive.cjs',
  'store.cjs',
  'launcher-core.cjs',
  'package.json',
  'build/icon.ico',
];

const APP_MODULES = [
  'electron-updater',
  'builder-util-runtime',
  'goldsrc-query',
  'react',
  'react-dom',
  'scheduler',
  'fs-extra',
  'js-yaml',
  'lazy-val',
  'lodash.escaperegexp',
  'lodash.isequal',
  'semver',
  'tiny-typed-emitter',
  'debug',
  'sax',
  'graceful-fs',
  'jsonfile',
  'universalify',
  'argparse',
  'ms',
  'lodash.get',
  'lodash.union',
];

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd: pkgRoot, stdio: 'inherit', shell: true, ...opts });
  if (r.status !== 0) throw new Error(cmd + ' ' + args.join(' ') + ' failed with ' + r.status);
}

function copyInto(src, dest) {
  if (!fs.existsSync(src)) {
    console.log('  ! skip missing ' + path.relative(pkgRoot, src));
    return;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, { recursive: true, dereference: false });
}

console.log('[1/6] vite build');
run('npm run build');

if (!fs.existsSync(path.join(electronDist, 'electron.exe'))) {
  throw new Error('missing electron.exe in ' + electronDist);
}

console.log('[2/6] clean ' + TARGET);
if (!TARGET.includes('ESF')) throw new Error('refuse to delete unexpected path: ' + TARGET);
if (fs.existsSync(TARGET)) fs.rmSync(TARGET, { recursive: true, force: true });

console.log('[3/6] copy electron runtime');
fs.mkdirSync(TARGET, { recursive: true });
fs.cpSync(electronDist, TARGET, { recursive: true, dereference: false });
fs.rmSync(path.join(TARGET, 'resources', 'default_app.asar'), { force: true });

const exe = path.join(TARGET, 'ESF 平台.exe');
fs.renameSync(path.join(TARGET, 'electron.exe'), exe);

console.log('[4/6] stage app sources + runtime deps');
const appDir = path.join(TARGET, 'resources', 'app');
fs.mkdirSync(appDir, { recursive: true });
for (const rel of APP_FILES) copyInto(path.join(pkgRoot, rel), path.join(appDir, rel));
copyInto(path.join(pkgRoot, 'dist'), path.join(appDir, 'dist'));
for (const mod of APP_MODULES) {
  copyInto(path.join(pkgRoot, 'node_modules', mod), path.join(appDir, 'node_modules', mod));
}

console.log('[5/6] design compare assets');
const designSrc = path.resolve(repoRoot, 'design', '2026-12-redesign');
const designDest = path.join(appDir, 'design');
fs.mkdirSync(designDest, { recursive: true });
copyInto(path.join(designSrc, 'shots'), path.join(designDest, 'shots'));
copyInto(path.join(designSrc, 'ia'), path.join(designDest, 'ia'));
copyInto(path.join(pkgRoot, 'design-viewer.cjs'), path.join(appDir, 'design-viewer.cjs'));
for (const rel of ['viewer.html', 'viewer.css', 'viewer.js']) {
  copyInto(path.join(designSrc, 'viewer', rel), path.join(designDest, rel));
}
const mapJson = path.join(designSrc, 'viewer-map.json');
if (fs.existsSync(mapJson)) {
  fs.writeFileSync(
    path.join(designDest, 'map.js'),
    'window.__DESIGN_MAP = ' + fs.readFileSync(mapJson, 'utf8') + ';\n',
    'utf8'
  );
}

console.log('[6/6] verify version + write launch note');
// 版本号必须仍是 0.6.68（这一轮不发版、不改版本）。
const pkg = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8'));
if (pkg.version !== '0.6.68') {
  throw new Error('审核版版本号不对：' + pkg.version + '（应为 0.6.68）');
}
fs.writeFileSync(
  path.join(TARGET, '审核版说明.txt'),
  [
    'ESF 平台 审核版（UI 打磨轮 2026-12-12）',
    '',
    '目录：' + TARGET,
    '版本：' + pkg.version + '（与线上一致，未发版）',
    '启动：ESF 平台.exe --review-build',
    '',
    '说明：这是只读复核用的审核版，不参与自动更新，不写生产数据。',
    '本轮改动：设置宫格状态行与键盘游走、提示条队列与避让、成员栏状态分布、',
    '左轨标签与聚焦态、顶栏导航无障碍、登录/注册主视觉节奏、错误与提示文案收口。',
    '',
    '桌面不再放审核版，也不再创建桌面快捷方式。',
  ].join('\r\n'),
  'utf8'
);

function dirSize(dir) {
  let bytes = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) bytes += dirSize(p);
    else if (e.isFile()) bytes += fs.statSync(p).size;
  }
  return bytes;
}

console.log('');
console.log('DONE');
console.log('  folder  : ' + TARGET);
console.log('  exe     : ' + exe + ' --review-build');
console.log('  version : ' + pkg.version);
console.log('  size    : ' + Math.round(dirSize(TARGET) / 1048576) + ' MB');
