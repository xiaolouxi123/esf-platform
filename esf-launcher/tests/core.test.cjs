'use strict';

// 临时自测：直接加载 launcher-core.cjs（跑的就是线上代码，不是复制品）
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const core = require('../launcher-core.cjs');

let passed = 0;
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log('  PASS  ' + name);
  } catch (e) {
    console.log('  FAIL  ' + name + ' -> ' + e.message);
    process.exitCode = 1;
  }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'esf-core-'));

console.log('== 1. Token 生成 ==');
check('22 位且每次不同', () => {
  const a = core.createToken();
  const b = core.createToken();
  assert.strictEqual(a.length, 22);
  assert.notStrictEqual(a, b);
  assert.match(a, /^[A-Za-z0-9_-]+$/);
});

console.log('== 2. userinfo 清洗 ==');
check('去掉引号/反斜杠/分号', () => {
  const out = core.sanitizeInfoValue('he"ll\\o;wo', 'fb');
  assert.ok(!/["\\;]/.test(out), '危险字符必须消失: ' + out);
  assert.strictEqual(out, 'hellowo');
});
check('去掉换行、双斜杠，不产生 cfg 注入', () => {
  const out = core.sanitizeInfoValue('a\nb//c', 'fb');
  assert.ok(!/[\r\n]/.test(out), '不能残留换行');
  assert.ok(!out.includes('//'), '不能残留注释符');
  assert.strictEqual(out, 'a bc');
});
check('空值回退到 fallback', () => {
  assert.strictEqual(core.sanitizeInfoValue('   ', 'Player_x'), 'Player_x');
  assert.strictEqual(core.sanitizeInfoValue(null, 'Player_x'), 'Player_x');
});
check('中文名保留', () => {
  assert.strictEqual(core.sanitizeInfoValue('悟空'), '悟空');
});
check('地图名防注入但保留中文', () => {
  assert.strictEqual(core.sanitizeMapName('esf_arena'), 'esf_arena');
  assert.strictEqual(core.sanitizeMapName('地图"1\n'), '地图1');
  assert.strictEqual(core.sanitizeMapName('has space'), '');
});

console.log('== 3. launcher.cfg 内容 ==');
check('只含 setinfo，不含 connect/map', () => {
  const cfg = core.buildLauncherCfg('TOKEN123', '悟空');
  assert.ok(cfg.includes('setinfo "_platform_token" "TOKEN123"'));
  assert.ok(cfg.includes('setinfo "_platform_user" "悟空"'));
  assert.ok(!/connect/i.test(cfg), 'cfg 里不应再有 connect');
  assert.ok(!/^map\s/m.test(cfg), 'cfg 里不应再有 map');
});

console.log('== 4. 清理残留 Token ==');
const mod = path.join(tmp, 'esf');
fs.mkdirSync(mod, { recursive: true });

// 模拟真实 config.cfg：UTF-8 中文名 + 旧的平台字段 + 其他 setinfo
const configLines = [
  'unbindall',
  'name "啊"',
  'setinfo "_platform_token" "STALE_TOKEN_OLD"',
  'setinfo "_platform_user" "admin"',
  'setinfo "_platform_boss" "omega"',
  'setinfo "_platform_map" "old_map"',
  'setinfo "_pw" "23"',
  'exec userconfig.cfg',
  '',
];
fs.writeFileSync(path.join(mod, 'config.cfg'), configLines.join('\r\n'), 'utf8');
fs.writeFileSync(path.join(mod, 'autoexec.cfg'), 'sv_lan "0"\r\nsetinfo _platform_token "OLD2"\r\n', 'utf8');
fs.writeFileSync(path.join(mod, 'userconfig.cfg'), 'cam_snapto "1"\r\n', 'utf8');

const before = fs.readFileSync(path.join(mod, 'config.cfg'));
const result = core.stripStalePlatformInfo(mod);
const after = fs.readFileSync(path.join(mod, 'config.cfg'));

check('识别到需要清理的文件', () => {
  assert.deepStrictEqual(result.cleaned.sort(), ['autoexec.cfg', 'config.cfg']);
  assert.strictEqual(result.failed.length, 0);
});
check('旧 Token 行已删除', () => {
  const text = after.toString('utf8');
  assert.ok(!text.includes('_platform_token'));
  assert.ok(!text.includes('_platform_user'));
  assert.ok(!text.includes('_platform_boss'));
  assert.ok(!text.includes('_platform_map'));
});
check('其他行与中文名字节完全保留', () => {
  const text = after.toString('utf8');
  assert.ok(text.includes('name "啊"'));
  assert.ok(text.includes('setinfo "_pw" "23"'));
  assert.ok(text.includes('exec userconfig.cfg'));
  // 逐字节校验：只少了旧平台字段
  const expected = Buffer.from(
    ['unbindall', 'name "啊"', 'setinfo "_pw" "23"', 'exec userconfig.cfg', ''].join('\r\n'),
    'utf8'
  );
  assert.strictEqual(Buffer.compare(after, expected), 0);
  assert.ok(before.length > after.length);
});
check('清理是幂等的（第二次不再改动）', () => {
  const again = core.stripStalePlatformInfo(mod);
  assert.deepStrictEqual(again.cleaned, []);
  assert.strictEqual(Buffer.compare(fs.readFileSync(path.join(mod, 'config.cfg')), after), 0);
});

check('三个配置文件都只清理完整平台键，保留 BOM、混合换行和相似键', () => {
  const files = ['config.cfg', 'autoexec.cfg', 'userconfig.cfg'];
  const keep = 'name "玩家"\r\nsetinfo "_platform_map-extra" "keep"\n// setinfo _platform_user old\r\n';
  for (const file of files) {
    fs.writeFileSync(path.join(mod, file),
      '\uFEFFsetinfo "_platform_boss" "old"\n' + keep
      + '\tSETINFO _PLATFORM_MAP old\r\nsetinfo _platform_map old2\nsetinfo "_platform_spectator" "1"');
  }
  assert.deepStrictEqual(core.stripStalePlatformInfo(mod), { cleaned: files, failed: [] });
  for (const file of files) {
    assert.deepStrictEqual(fs.readFileSync(path.join(mod, file)), Buffer.from('\uFEFF' + keep));
  }
  assert.deepStrictEqual(core.stripStalePlatformInfo(mod), { cleaned: [], failed: [] });
});

console.log('== 5. 启动参数顺序 ==');
check('连服和本地开图对非空凭证使用相同的格式检查', () => {
  for (const bad of ['bad', 'A'.repeat(32), '0'.repeat(33)]) {
    assert.throws(() => core.buildJoinArgs('esf', '1.2.3.4:27015', 'launcher.cfg', bad), /凭证格式/);
    assert.throws(() => core.buildLocalArgs('esf', 'esf_cell', 'team', 'launcher.cfg', bad), /凭证格式/);
  }
});
check('带身份启动参数与日志脱敏', () => {
  const token = 'abcdef0123456789abcdef0123456789';
  const args = core.buildJoinArgs('esf', '1.2.3.4:27015', 'launcher.cfg', token, '测试玩家');
  assert.deepStrictEqual(args, [
    '-game', 'esf', '+setinfo', '_platform_token', token,
    '+setinfo', '_platform_user', '测试玩家', '+exec', 'launcher.cfg',
    '+connect', '1.2.3.4:27015',
  ]);
  assert.ok(!core.formatCommand('hl.exe', core.redactLaunchArgs(args)).includes(token));
  assert.ok(core.redactLaunchArgs(args).includes('<redacted>'));
});

check('连服：+exec 在 +connect 之前，且 -game 用真实目录名', () => {
  const args = core.buildJoinArgs('esf', '1.2.3.4:27015');
  assert.deepStrictEqual(args, ['-game', 'esf', '+exec', 'launcher.cfg', '+connect', '1.2.3.4:27015']);
  assert.ok(args.indexOf('+exec') < args.indexOf('+connect'));
});
check('本地开图参数', () => {
  assert.deepStrictEqual(
    core.buildLocalArgs('esf', 'esf_cell'),
    [
      '-game', 'esf', '+exec', 'launcher.cfg', '+map', 'esf_cell',
      '+maxplayers', '10', '+sv_lan', '1', '+mp_gamemode', '2',
    ]
  );
  assert.equal(core.buildLocalArgs('esf', 'esf_cell', 'deathmatch').at(-1), '0');
});
check('启动前写入 game.cfg 的模式', () => {
  fs.writeFileSync(path.join(mod, 'game.cfg'), '"mp_gamemode" "2"\r\n', 'latin1');
  const result = core.applyLocalGameMode(mod, 'deathmatch');
  const text = fs.readFileSync(path.join(mod, 'game.cfg'), 'latin1');
  assert.equal(result.mode, 0);
  assert.match(text, /"mp_gamemode" "0"/);
  assert.match(text, /esf_force_gamemode "0"/);

  core.applyLocalGameMode(mod, 'team');
  assert.match(fs.readFileSync(path.join(mod, 'game.cfg'), 'latin1'), /"mp_gamemode" "2"/);
});
check('命令格式化会加引号', () => {
  assert.strictEqual(
    core.formatCommand('C:\\a b\\hl.exe', ['-game', 'esf']),
    '"C:\\a b\\hl.exe" -game esf'
  );
});

console.log('== 6. 目录识别 ==');
check('esf 目录优先', () => {
  fs.mkdirSync(path.join(mod, 'maps'), { recursive: true });
  fs.writeFileSync(path.join(mod, 'maps', 'a.bsp'), '');
  assert.strictEqual(core.findModDir(tmp), mod);
});
check('选中根目录能解析出 hl.exe + modDir', () => {
  fs.writeFileSync(path.join(tmp, 'HL.EXE'), ''); // 大小写混写，验证不区分大小写
  const r = core.resolveGameFiles(tmp);
  assert.strictEqual(r.hlPath, path.join(tmp, 'HL.EXE'));
  assert.strictEqual(r.modDir, mod);
});
check('直接选中 esf 文件夹也能解析', () => {
  const r = core.resolveGameFiles(mod);
  assert.strictEqual(r.hlPath, path.join(tmp, 'HL.EXE'));
  assert.strictEqual(r.modDir, mod);
});
check('整合包改了模组名也能认出来（不写死 esf）', () => {
  const other = path.join(tmp, 'fcx');
  fs.mkdirSync(path.join(other, 'maps'), { recursive: true });
  fs.writeFileSync(path.join(other, 'liblist.gam'), '');
  // 删掉 esf 以模拟没有 esf 目录的整合包
  fs.rmSync(mod, { recursive: true, force: true });
  assert.strictEqual(core.findModDir(tmp), other);
  assert.strictEqual(core.resolveGameFiles(tmp).modDir, other);
});
check('无效目录返回空', () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'esf-none-'));
  assert.deepStrictEqual(core.resolveGameFiles(empty), { hlPath: '', modDir: '', root: empty });
  fs.rmSync(empty, { recursive: true, force: true });
});

console.log('== 7. 日志写入 ==');
check('写日志且超限自动清空', () => {
  const ldir = fs.mkdtempSync(path.join(os.tmpdir(), 'esf-log-'));
  core.appendLog(ldir, 'hello');
  assert.ok(fs.readFileSync(path.join(ldir, core.LOG_NAME), 'utf8').includes('hello'));
  fs.writeFileSync(path.join(ldir, core.LOG_NAME), 'x'.repeat(core.MAX_LOG_BYTES ? 300 * 1024 : 0));
  core.appendLog(ldir, 'after-rotate');
  const text = fs.readFileSync(path.join(ldir, core.LOG_NAME), 'utf8');
  assert.strictEqual(text, 'after-rotate\r\n');
  fs.rmSync(ldir, { recursive: true, force: true });
});

console.log('== 8. 自动寻找游戏目录 ==');

/** 造一个能被认出来的整合包目录（hl.exe + esf 模组） */
function makePack(dir) {
  fs.mkdirSync(path.join(dir, 'esf'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'hl.exe'), '');
  return dir;
}

check('启动器同目录优先命中（社区整包最常见）', () => {
  const pack = fs.mkdtempSync(path.join(os.tmpdir(), 'esf-pack-'));
  makePack(pack);
  const found = core.detectGameDir({ launcherDir: pack, drives: [], budgetMs: 2000 });
  assert.ok(found, '应当找到整包');
  assert.strictEqual(path.resolve(found.root), path.resolve(pack));
  assert.strictEqual(path.resolve(found.modDir), path.resolve(pack, 'esf'));
  fs.rmSync(pack, { recursive: true, force: true });
});

check('启动器在子目录、游戏在上一级也能找到', () => {
  const pack = fs.mkdtempSync(path.join(os.tmpdir(), 'esf-pack2-'));
  makePack(pack);
  const launcherDir = path.join(pack, 'ESF Platform');
  fs.mkdirSync(launcherDir, { recursive: true });
  const found = core.detectGameDir({ launcherDir, drives: [], budgetMs: 2000 });
  assert.ok(found, '上一级应当被看到');
  assert.strictEqual(path.resolve(found.root), path.resolve(pack));
  fs.rmSync(pack, { recursive: true, force: true });
});

check('目录名带 FCX 的文件夹会被扫到（不依赖 Steam）', () => {
  const drive = fs.mkdtempSync(path.join(os.tmpdir(), 'esf-drv-'));
  const pack = makePack(path.join(drive, 'FCX整合包'));
  const found = core.detectGameDir({
    launcherDir: path.join(drive, 'no-launcher-here'),
    drives: [drive],
    budgetMs: 3000,
  });
  assert.ok(found, 'FCX 目录应当命中');
  assert.strictEqual(path.resolve(found.root), path.resolve(pack));
  fs.rmSync(drive, { recursive: true, force: true });
});

check('没有任何线索时返回 null，不抛异常', () => {
  const drive = fs.mkdtempSync(path.join(os.tmpdir(), 'esf-drv-empty-'));
  const found = core.detectGameDir({ launcherDir: path.join(drive, 'missing'), drives: [drive], budgetMs: 1500 });
  assert.strictEqual(found, null);
  fs.rmSync(drive, { recursive: true, force: true });
});

check('就地更新脚本：/D= 用裸参数拼接，路径里的空格不加引号', () => {
  const script = core.buildApplyUpdateScript({
    installer: 'C:\\tmp\\ESF-Platform-Setup-0.6.52.exe',
    appDir: 'C:\\FCX\\ESF平台 0.62',
    exeName: 'ESF 平台.exe',
    pid: 4321,
  });
  // NSIS 只认未加引号的 /D=，所以必须是 "$psi.Arguments = "/S /D=" + $appDir"
  assert.ok(script.includes('$psi.Arguments = "/S /D=" + $appDir'), '缺少裸 /D 拼接');
  assert.ok(!script.includes('"/D=' + 'C:'), '不能把路径直接塞进带引号的 /D');
  assert.ok(script.includes("$appDir = 'C:\\FCX\\ESF平台 0.62'"), '安装目录未写入脚本');
  assert.ok(script.includes('$targetPid = 4321'), '缺少等待进程号');
  assert.ok(script.includes('Start-Sleep -Milliseconds 700'), '缺少等待循环');
  assert.ok(script.includes('relaunch'), '缺少重启步骤');
  assert.ok(script.endsWith('\r\n'), '批处理/PS 脚本行尾必须是 CRLF');
});

check('就地更新脚本：单引号路径按 PowerShell 规则转义成两个单引号', () => {
  const script = core.buildApplyUpdateScript({
    installer: "C:\\tmp\\it's here\\setup.exe",
    appDir: "C:\\O'Brien\\ESF",
    exeName: 'ESF 平台.exe',
    pid: 1,
  });
  assert.ok(script.includes("$appDir = 'C:\\O''Brien\\ESF'"), '目录单引号未转义');
  assert.ok(script.includes("$installer = 'C:\\tmp\\it''s here\\setup.exe'"), '安装包单引号未转义');
});

check('就地更新脚本：先写 ready 标记，启动器等它才退出', () => {
  const script = core.buildApplyUpdateScript({
    installer: 'C:\\tmp\\setup.exe',
    appDir: 'C:\\FCX\\ESF平台 0.62',
    exeName: 'ESF 平台.exe',
    pid: 99,
    readyFile: 'C:\\Temp\\esf-update-1\\ready.txt',
  });
  const readyAt = script.indexOf("$readyFile = 'C:\\Temp\\esf-update-1\\ready.txt'");
  assert.ok(readyAt > 0, '缺少 ready 文件路径');
  const waitAt = script.indexOf('$targetPid = 99');
  const markerAt = script.indexOf('Set-Content -LiteralPath $readyFile');
  assert.ok(markerAt > waitAt, 'ready 标记要在等待循环之前写');
  assert.ok(script.indexOf('while ($targetPid') > markerAt, 'ready 标记要先于等待循环');
  // 没有传 readyFile 时不能写出空路径赋值给 Set-Content 报错
  const noReady = core.buildApplyUpdateScript({ installer: 'a.exe', appDir: 'C:\\a', exeName: 'a.exe', pid: 1 });
  assert.ok(noReady.includes("$readyFile = ''"), '缺省 readyFile 应为空串');
});

check('就地更新脚本：装前备份、装后校验版本、失败还原，顺序不能乱', () => {
  const script = core.buildApplyUpdateScript({
    installer: 'C:\\tmp\\setup.exe',
    appDir: 'C:\\FCX\\ESF平台 0.62',
    exeName: 'ESF 平台.exe',
    pid: 7,
    readyFile: 'C:\\Temp\\esf-update-1\\ready.txt',
    targetVersion: '0.6.62',
    backupDir: 'C:\\Users\\x\\AppData\\Roaming\\esf-launcher\\update-backup',
    failureMarker: 'C:\\Users\\x\\AppData\\Roaming\\esf-launcher\\update-failed.json',
  });
  assert.ok(script.includes("$targetVersion = '0.6.62'"), '缺少目标版本');
  assert.ok(script.includes("foreach ($rel in @('resources\\app.asar'"), '缺少 app.asar 备份');
  assert.ok(script.includes("Copy-Item -LiteralPath (Join-Path $appDir $exeName) -Destination (Join-Path $backupDir $exeName)"), '缺少 exe 备份');
  assert.ok(script.includes('Set-Content -LiteralPath $failureMarker'), '缺少失败标记写入');
  assert.ok(script.includes('Restore-EsfApp | Out-Null'), '缺少还原调用');
  const backupAt = script.indexOf('$backupOk = Backup-EsfApp');
  const installAt = script.indexOf('$psi.FileName = $installer');
  const verifyAt = script.indexOf('verify ok=');
  const restoreAt = script.indexOf('Restore-EsfApp | Out-Null');
  const relaunchAt = script.indexOf('relaunch $exePath');
  assert.ok(backupAt > 0 && backupAt < installAt, '备份必须早于安装');
  assert.ok(verifyAt > installAt && verifyAt < restoreAt, '校验必须晚于安装、早于还原');
  assert.ok(restoreAt < relaunchAt, '先还原再重启，否则又会拉起坏掉的 exe');
});

check('就地更新脚本：装成功也要看能不能启动，20 秒内退出就回滚', () => {
  const script = core.buildApplyUpdateScript({
    installer: 'C:\\tmp\\setup.exe',
    appDir: 'C:\\FCX\\ESF平台 0.62',
    exeName: 'ESF 平台.exe',
    pid: 7,
    readyFile: 'C:\\Temp\\esf-update-1\\ready.txt',
    targetVersion: '0.6.63',
    backupDir: 'C:\\Users\\x\\AppData\\Roaming\\esf-launcher\\update-backup',
    failureMarker: 'C:\\Users\\x\\AppData\\Roaming\\esf-launcher\\update-failed.json',
  });
  const startAt = script.indexOf('$newProc = Start-Process -FilePath $exePath -PassThru');
  const waitAt = script.indexOf('Start-Sleep -Seconds 20');
  const aliveAt = script.indexOf('$alive = -not $newProc.HasExited');
  const crashAt = script.indexOf('new version crashed on start');
  assert.ok(startAt > 0, '启动新版本必须带 -PassThru 才能观察存活');
  assert.ok(waitAt > startAt, '启动后要等一段时间再判断');
  assert.ok(aliveAt > waitAt, '等待之后才取存活状态');
  assert.ok(crashAt > aliveAt, '确认退出后才走回滚分支');
  assert.ok(script.includes("reason = 'start-crash'"), '启动即崩的标记要说明原因');
  const removeAt = script.indexOf('Remove-Item -LiteralPath $backupDir -Recurse -Force');
  assert.ok(removeAt > aliveAt, '备份只能在新版本存活确认后再删，否则没法回滚');
});

check('就地更新脚本：版本号只比前三段数字，0.6.62.0 与 0.6.62 等价', () => {
  const script = core.buildApplyUpdateScript({
    installer: 'a.exe',
    appDir: 'C:\\a',
    exeName: 'a.exe',
    pid: 1,
    targetVersion: '0.6.62',
  });
  assert.ok(script.includes('function Get-EsfVersion($value)'), '缺少版本归一化函数');
  assert.ok(script.includes("$parts[0..2] -join '.'"), '版本比较必须只取前三段');
  assert.ok(script.includes("while ($parts.Count -lt 3) { $parts += 0 }"), '缺段要补 0');
  assert.ok(script.includes('$verifyOk = ($gotVersion -eq $wantVersion)'), '缺少版本比对');
  assert.ok(script.includes('$info.ProductVersion'), '优先读 ProductVersion');
});

check('就地更新脚本：不传回滚参数时降级为「exe 还在就算成功」，不能崩', () => {
  const script = core.buildApplyUpdateScript({ installer: 'a.exe', appDir: 'C:\\a', exeName: 'a.exe', pid: 1 });
  assert.ok(script.includes("$targetVersion = ''"), '缺省 targetVersion 应为空串');
  assert.ok(script.includes("$backupDir = ''"), '缺省 backupDir 应为空串');
  assert.ok(script.includes("$failureMarker = ''"), '缺省 failureMarker 应为空串');
  assert.ok(script.includes('if (-not $backupDir) { return $false }'), '没有备份目录要直接跳过');
  assert.ok(script.includes('elseif (-not (Test-Path -LiteralPath $exePath)) { $verifyOk = $false }'), '没版本号时退化为 exe 存在性检查');
  assert.ok(script.endsWith('\r\n'), '行尾必须是 CRLF');
});

check('三开：连服参数可指定独立 cfg，避免共用目录时互相覆盖 token', () => {
  const args = core.buildJoinArgs('esf', '1.2.3.4:27015', 'launcher_b.cfg');
  assert.deepStrictEqual(args, ['-game', 'esf', '+exec', 'launcher_b.cfg', '+connect', '1.2.3.4:27015']);
  assert.ok(args.indexOf('+exec') < args.indexOf('+connect'));
});

check('三开：本地开图参数同样可指定独立 cfg', () => {
  const args = core.buildLocalArgs('esf', 'esf_cell', 'team', 'launcher_c.cfg');
  assert.ok(args.includes('launcher_c.cfg'), '必须用传入的 cfg 名');
  assert.ok(!args.includes('launcher.cfg'), '不能仍写默认 cfg 名');
});

check('三开：writeLauncherCfg 按给定文件名落盘，内容仍是 setinfo', () => {
  const dir = path.join(tmp, 'multi-cfg');
  fs.mkdirSync(dir, { recursive: true });
  const file = core.writeLauncherCfg(dir, 'tok-123', 'Player_A', 'launcher_a.cfg');
  assert.strictEqual(path.basename(file), 'launcher_a.cfg');
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.includes('setinfo "_platform_token" "tok-123"') || text.includes('tok-123'), '要写入 token');
  assert.ok(fs.existsSync(path.join(dir, 'launcher.cfg')) === false, '不能顺带写默认 cfg');
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n通过 ${passed} 项检查${process.exitCode ? '（存在失败）' : ''}`);
