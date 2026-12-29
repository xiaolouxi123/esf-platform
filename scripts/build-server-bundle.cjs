#!/usr/bin/env node
/* Equivalent of build-server-bundle.py for hosts without Python.
   Rebuilds deploy/esf-server-bundle.zip from server/ + admin-web/dist and its manifest.
   Run 'npm run build' in admin-web first. The tree should be clean so the manifest can
   record the exact source commit that produced the bundle. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'server');
const ADMIN_WEB = path.join(ROOT, 'admin-web', 'dist');
const OUT_DIR = path.join(ROOT, 'deploy');
const ZIP_PATH = path.join(OUT_DIR, 'esf-server-bundle.zip');
const MANIFEST_PATH = path.join(OUT_DIR, 'esf-server-bundle.manifest.json');
const TOP_FILES = ['package.json', 'package-lock.json', '.env.example', 'README.md'];
const INCLUDE_DIRS = ['src', 'sql'];
const EXCLUDE = new Set(['acceptance-sim.cjs']);
const SENSITIVE = ['PASSWORD', 'SECRET', 'TOKEN', '_KEY', 'CREDENTIAL'];
const NON_SECRET = ['TTL', 'SECONDS', 'MINUTES', 'MAX', 'HOST', 'PORT', 'USER', 'URL', 'DIR', 'SIZE'];

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else out.push(p);
  }
}
function rel(p) { return path.relative(SRC, p).split(path.sep).join('/'); }
function sha256(buffer) { return crypto.createHash('sha256').update(buffer).digest('hex'); }
function git(args) {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('git ' + args.join(' ') + ' failed: ' + (r.stderr || '').trim());
  return String(r.stdout || '');
}

// server/ entries keep the historical layout: zip root == C:\esf\server.
const serverFiles = [];
for (const name of TOP_FILES) {
  const p = path.join(SRC, name);
  if (fs.existsSync(p) && fs.statSync(p).isFile()) serverFiles.push({ src: p, arc: name });
}
for (const dir of INCLUDE_DIRS) {
  const base = path.join(SRC, dir);
  if (!fs.existsSync(base)) continue;
  const all = [];
  walk(base, all);
  for (const p of all) {
    if (['.js', '.cjs', '.sql', '.json'].includes(path.extname(p))) serverFiles.push({ src: p, arc: rel(p) });
  }
}
const scriptsDir = path.join(SRC, 'scripts');
if (fs.existsSync(scriptsDir)) {
  for (const name of fs.readdirSync(scriptsDir).sort()) {
    const p = path.join(scriptsDir, name);
    if (fs.statSync(p).isFile() && ['.js', '.cjs'].includes(path.extname(p)) && !EXCLUDE.has(name)) {
      serverFiles.push({ src: p, arc: 'scripts/' + name });
    }
  }
}
if (!serverFiles.length) throw new Error('no source files found');
if (serverFiles.some((f) => path.basename(f.src) === '.env')) throw new Error('refusing to bundle server/.env');

// admin-web production build: zip entries carry the admin-web/dist/ prefix so the
// deploy script can extract them to C:\esf\admin-web without touching server source.
if (!fs.existsSync(path.join(ADMIN_WEB, 'index.html'))) {
  throw new Error('admin-web/dist/index.html missing: run npm run build in admin-web first');
}
const adminAll = [];
walk(ADMIN_WEB, adminAll);
const adminFiles = adminAll
  .filter((p) => !path.basename(p).startsWith('.'))
  .map((p) => {
    const relPath = path.relative(ADMIN_WEB, p).split(path.sep).join('/');
    const buf = fs.readFileSync(p);
    return { src: p, arc: 'admin-web/dist/' + relPath, path: relPath, size: buf.length, sha256: sha256(buf) };
  })
  .sort((a, b) => a.path.localeCompare(b.path));
if (!adminFiles.some((f) => f.path === 'index.html')) throw new Error('admin-web/dist/index.html missing');
const adminWebHash = sha256(adminFiles.map((f) => f.path + '\t' + f.sha256 + '\n').join(''));
const adminWebSize = adminFiles.reduce((sum, f) => sum + f.size, 0);

const files = serverFiles.concat(adminFiles.map((f) => ({ src: f.src, arc: f.arc })));

for (const line of fs.readFileSync(path.join(SRC, '.env.example'), 'utf8').split(/\r?\n/)) {
  const text = line.trim();
  if (!text || text.startsWith('#') || !text.includes('=')) continue;
  const [key, ...rest] = text.split('=');
  const upper = key.toUpperCase();
  if (!SENSITIVE.some((part) => upper.includes(part))) continue;
  if (NON_SECRET.some((part) => upper.includes(part))) continue;
  const value = rest.join('=');
  if (value && !value.startsWith('CHANGE_ME')) throw new Error('refusing to bundle .env.example: ' + key + ' has a non-placeholder value');
}

const migrate = fs.readFileSync(path.join(SRC, 'scripts', 'migrate.js'), 'utf8');
const sqlCount = fs.readdirSync(path.join(SRC, 'sql')).filter((n) => n.endsWith('.sql')).length;
const routeCount = fs.readdirSync(path.join(SRC, 'src', 'routes')).filter((n) => n.endsWith('.js')).length;
const envVars = fs.readFileSync(path.join(SRC, '.env.example'), 'utf8').split(/\r?\n/)
  .filter((line) => line && !line.startsWith('#') && line.includes('=')).length;

const sourceCommit = git(['rev-parse', 'HEAD']).trim();
const sourceDirty = git(['status', '--porcelain']).trim().length > 0;

fs.mkdirSync(OUT_DIR, { recursive: true });
const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'esf-bundle-'));
const listPath = path.join(OUT_DIR, '.bundle-files.txt');
try {
  for (const f of files) {
    const dest = path.join(stage, f.arc);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(f.src, dest);
  }
  fs.writeFileSync(listPath, files.map((f) => f.arc).join('\n') + '\n', 'utf8');
  const tar = spawnSync('tar.exe', ['-a', '-c', '-f', ZIP_PATH, '-C', stage, '-T', listPath], { stdio: 'inherit' });
  if (tar.status !== 0) throw new Error('tar failed: ' + tar.status);
} finally {
  fs.rmSync(listPath, { force: true });
  fs.rmSync(stage, { recursive: true, force: true });
}

const digest = sha256(fs.readFileSync(ZIP_PATH));
const launcherVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'esf-launcher', 'package.json'), 'utf8')).version;
const serverVersion = JSON.parse(fs.readFileSync(path.join(SRC, 'package.json'), 'utf8')).version;
const manifest = {
  launcherVersion,
  serverVersion,
  sourceCommit,
  sourceDirty,
  sha256: digest,
  size: fs.statSync(ZIP_PATH).size,
  fileCount: files.length,
  serverFileCount: serverFiles.length,
  sqlCount,
  routeCount,
  envTemplateVars: envVars,
  hasSettlementProcedures: migrate.includes('settle_ranked_match') && migrate.includes('settle_challenge_match'),
  adminWeb: {
    root: 'admin-web/dist',
    fileCount: adminFiles.length,
    size: adminWebSize,
    sha256: adminWebHash,
    files: adminFiles.map((f) => ({ path: f.path, size: f.size, sha256: f.sha256 })),
  },
  builtAt: new Date().toISOString(),
};
fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log('zip      : ' + ZIP_PATH + ' (' + manifest.size + ' bytes, ' + files.length + ' files)');
console.log('sha256   : ' + digest);
console.log('manifest : ' + MANIFEST_PATH);
console.log('source   : ' + sourceCommit + ' dirty=' + sourceDirty);
console.log('adminWeb : ' + adminFiles.length + ' files, ' + adminWebSize + ' bytes, sha256=' + adminWebHash);
console.log('sql=' + sqlCount + ' routes=' + routeCount + ' envVars=' + envVars + ' settlement=' + manifest.hasSettlementProcedures);
