import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 生成审核版：直接拿 node_modules\electron\dist + 源码目录，跳过 electron-builder。
// 原因：本机 electron-builder --dir 在 packaging 阶段会长时间卡死（未解），而审核只需要
// 一个能启动、连正式后端、独立 profile、不参与自更新的窗口。
// 目录结构：ESF平台-审核版\ESF 平台.exe + resources\app\（未打包成 asar，改完源码可再看）。
//
// 输出根目录（用户 2026-12-12 拍板）：一律落在 C:\Users\Administrator\ESF审核版\ 下，
// 每个提交/每次构建一个子目录；桌面只留「各条线合并后由协调侧统一放」的那一个审核版。
// 快捷方式也建在这个根目录里，不再往桌面写。

const here = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(here, '..');
const electronDist = path.join(pkgRoot, 'node_modules', 'electron', 'dist');

const CLI_ARGS = process.argv.slice(2);
function cliValue(flag) {
  const i = CLI_ARGS.indexOf(flag);
  return i >= 0 && CLI_ARGS[i + 1] ? CLI_ARGS[i + 1] : '';
}

// 审核版目录名带上「提交短号 + 时间戳」。
// 旧版固定输出到 桌面\ESF平台-审核版：并行跑第二个会话时，两边都 rmSync 再重建同一个目录，
// 谁后出包谁覆盖谁，验收的人打开的可能是别人的版本，还查不出来。
// 现在默认每个提交/每次构建各占一个目录，互不覆盖。
// --legacy 保留旧固定目录（确实要用时再显式指定），--out <目录> 可自定义。
function gitInfo() {
  const info = { sha: 'nogit', branch: 'unknown' };
  const read = (args) => {
    const res = spawnSync('git', args, { cwd: pkgRoot, encoding: 'utf8', shell: true });
    return res.status === 0 ? String(res.stdout || '').trim() : '';
  };
  const sha = read(['rev-parse', '--short=7', 'HEAD']);
  if (/^[0-9a-f]{7,40}$/.test(sha)) info.sha = sha;
  const branch = read(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (branch) info.branch = branch;
  return info;
}

const git = gitInfo();
function buildStamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

// 审核版统一收在 %USERPROFILE%\ESF审核版\ 下（桌面只保留最终合并版，由协调侧统一放）。
const outputRoot = path.join(os.homedir(), 'ESF审核版');
fs.mkdirSync(outputRoot, { recursive: true });
const legacy = CLI_ARGS.includes('--legacy');
const outDir = cliValue('--out');
const target = outDir
  ? path.resolve(outDir)
  : legacy
    ? path.join(outputRoot, 'ESF平台-审核版')
    : path.join(outputRoot, `ESF平台-审核版-${git.sha}-${buildStamp()}`);
const lnkName = legacy ? 'ESF 平台 - 审核版.lnk' : `ESF 平台 - 审核版(${git.sha}).lnk`;

const APP_FILES = [
  'main.cjs',
  'preload.js',
  'api.cjs',
  'archive.cjs',
  'store.cjs',
  'launcher-core.cjs',
  'package.json',
  'build/icon.ico'
];

// 防止 electron-builder 的 files 清单新增运行期文件、审核版却漏拷。
const pkgJson = JSON.parse(fs.readFileSync(path.join(pkgRoot, 'package.json'), 'utf8'));
const declaredRuntimeFiles = (pkgJson.build?.files || []).filter((rel) => /^[^/]+\.(cjs|js)$/.test(rel));
const missingRuntimeFiles = declaredRuntimeFiles.filter((rel) => !APP_FILES.includes(rel));
if (missingRuntimeFiles.length) {
  throw new Error('build-review APP_FILES 缺少运行期文件: ' + missingRuntimeFiles.join(', '));
}

// 只带运行期依赖，不把 vite / electron-builder 拷进审核版。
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
  'lodash.union'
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

console.log('[2/6] clean ' + target);
if (!target.includes('ESF')) throw new Error('refuse to delete unexpected path: ' + target);
if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });

console.log('[3/6] copy electron runtime');
fs.mkdirSync(target, { recursive: true });
fs.cpSync(electronDist, target, { recursive: true, dereference: false });
fs.rmSync(path.join(target, 'resources', 'default_app.asar'), { force: true });

const exe = path.join(target, 'ESF 平台.exe');
fs.renameSync(path.join(target, 'electron.exe'), exe);

console.log('[4/6] stage app sources + runtime deps');
const appDir = path.join(target, 'resources', 'app');
fs.mkdirSync(appDir, { recursive: true });
for (const rel of APP_FILES) copyInto(path.join(pkgRoot, rel), path.join(appDir, rel));
copyInto(path.join(pkgRoot, 'dist'), path.join(appDir, 'dist'));
for (const mod of APP_MODULES) {
  copyInto(path.join(pkgRoot, 'node_modules', mod), path.join(appDir, 'node_modules', mod));
}
// electron-updater 的依赖在它自己的 node_modules 里，整包已经带上了。

// 设计对照（仅审核版）：骨架稿 / 设计稿 / IA 图 + 查看器本体 + 映射数据。
// 发版包不带这些；main.cjs 只在 --review-build 下才 require design-viewer.cjs。
console.log('[5/6] design compare assets');
const designSrc = path.resolve(pkgRoot, '..', 'design', '2026-12-redesign');
const designDest = path.join(appDir, 'design');
fs.mkdirSync(designDest, { recursive: true });
copyInto(path.join(designSrc, 'shots'), path.join(designDest, 'shots'));
copyInto(path.join(designSrc, 'ia'), path.join(designDest, 'ia'));
copyInto(path.join(pkgRoot, 'design-viewer.cjs'), path.join(appDir, 'design-viewer.cjs'));
for (const rel of ['viewer.html', 'viewer.css', 'viewer.js']) {
  copyInto(path.join(designSrc, 'viewer', rel), path.join(designDest, rel));
}
const mapJson = path.join(designSrc, 'viewer-map.json');
if (!fs.existsSync(mapJson)) {
  throw new Error('缺少 design/2026-12-redesign/viewer-map.json（先跑 node design/2026-12-redesign/viewer/build-map.cjs）');
}
// file:// 下不能 fetch JSON，所以把映射写成 map.js 交给 viewer.html 直接 <script> 引入。
fs.writeFileSync(path.join(designDest, 'map.js'), 'window.__DESIGN_MAP = ' + fs.readFileSync(mapJson, 'utf8') + ';\n', 'utf8');

// 审核版自证信息：验收的人先看这个文件，就知道自己跑的是哪一版。
const buildInfo = [
  'ESF 平台 · 审核版构建信息',
  '',
  '构建时间: ' + new Date().toLocaleString('zh-CN'),
  '版本: ' + (pkgJson.version || 'unknown'),
  '提交: ' + git.sha,
  '分支: ' + git.branch,
  '目录: ' + target,
  '',
  '怎么确认自己跑的是这一版：',
  '1. 用「' + outputRoot + '」里的快捷方式「' + lnkName + '」启动（每个提交一个，指向各自的目录）。',
  '2. 本目录名带提交号，与其它审核版目录并存，互不覆盖；审核版不再往桌面写。',
  '3. 前端产物在 resources\\app\\dist\\，主进程代码在 resources\\app\\ 下的 *.cjs。',
  ''
].join('\r\n');
fs.writeFileSync(path.join(target, '构建信息.txt'), buildInfo, 'utf8');

console.log('[6/6] shortcut (--review-build)');
const lnk = path.join(outputRoot, lnkName);
const ps = [
  '$s=(New-Object -ComObject WScript.Shell).CreateShortcut(' + JSON.stringify(lnk) + ');',
  '$s.TargetPath=' + JSON.stringify(exe) + ';',
  '$s.Arguments="--review-build";',
  '$s.WorkingDirectory=' + JSON.stringify(target) + ';',
  '$s.IconLocation=' + JSON.stringify(path.join(appDir, 'build', 'icon.ico') + ',0') + ';',
  '$s.Description="ESF Platform review build";',
  '$s.Save();'
].join(' ');
const enc = Buffer.from(ps, 'utf16le').toString('base64');
run('powershell', ['-NoProfile', '-EncodedCommand', enc]);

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
console.log('  folder  : ' + target);
console.log('  commit  : ' + git.sha + ' (' + git.branch + ')');
console.log('  exe     : ' + exe + ' --review-build');
console.log('  shortcut: ' + lnk);
console.log('  info    : ' + path.join(target, '构建信息.txt'));
console.log('  size    : ' + Math.round(dirSize(target) / 1048576) + ' MB');
