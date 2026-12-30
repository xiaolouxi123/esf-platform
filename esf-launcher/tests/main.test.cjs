'use strict';

/**
 * 启动器主进程集成测试。
 *
 * 只把 electron / child_process / fetch 换成桩：
 *   - 不会真的开窗口
 *   - 不会真的拉起 hl.exe
 *   - 不会碰真实的安装目录（settings 与 session 都写在临时 userData 里）
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const Module = require('module');
const EventEmitter = require('events');

const handlers = new Map();
const spawned = [];
const openedPaths = [];
const presencePosts = [];
const launchReports = [];

// 2026-12-30（P0）：启动观察（参数投递校验 / 连接判定）默认按真实秒数跑，
// 单测里整体缩到 1/5，行为路径不变。
process.env.ESF_LAUNCH_SCALE = '0.2';

// 进程探针桩：让「真进程命令行缺参 / 参数齐全」两种情形可复现
let probeProcs = [];
// tasklist 桩：在线状态依赖它，置空表示「游戏没在跑」
let tasklistOutput = '';
const spectatorToken = '1234567890abcdef1234567890abcdef';
let launchToken = 'abcdef0123456789abcdef0123456789';
let dialogResult = { canceled: true, filePaths: [] };

const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'esf-userdata-'));
const gameRoot = path.join(tmpUserData, 'FCX7.02 融合版');
const modDir = path.join(gameRoot, 'esf');
const hlPath = path.join(gameRoot, 'hl.exe');

// ---------- 假的游戏目录 ----------
fs.mkdirSync(path.join(modDir, 'maps'), { recursive: true });
fs.writeFileSync(hlPath, '');
fs.writeFileSync(path.join(modDir, 'maps', 'esf_cell.bsp'), '');
fs.writeFileSync(path.join(modDir, 'maps', 'ape_ocean.bsp'), '');
fs.writeFileSync(
  path.join(modDir, 'config.cfg'),
  'name "啊"\r\nsetinfo "_platform_token" "STALE_TOKEN"\r\nsetinfo "_platform_user" "admin"\r\n'
    + 'setinfo "_platform_spectator" "1"\r\nsetinfo "_platform_boss" "omega"\r\n'
    + 'setinfo "_platform_map" "old_map"\r\nsetinfo "_pw" "23"\r\n',
  'utf8'
);

// ---------- 临时 userData：设置 + 登录态 ----------
const fakeUser = { id: 2, username: 'demo', gameName: '测试玩家', role: 'owner' };
// 模拟"改资料后在服务端生效"
const profileState = { avatar: '', gameName: fakeUser.gameName };

fs.writeFileSync(
  path.join(tmpUserData, 'settings.json'),
  JSON.stringify(
    {
      hlPath,
      esfModDir: modDir,
      apiBaseUrl: 'http://127.0.0.1:3000',
      localServerKey: 'fcx-1v1-1',
    },
    null,
    2
  ),
  'utf8'
);
fs.writeFileSync(
  path.join(tmpUserData, 'session.bin'),
  JSON.stringify({ token: 'test-jwt', user: fakeUser }),
  'utf8'
);

// ---------- 桩模块 ----------
const electronStub = {
  app: {
    isPackaged: false,
    getVersion: () => '0.1.0',
    getPath: () => tmpUserData,
    requestSingleInstanceLock: () => true,
    on: () => {},
    whenReady: () => new Promise(() => {}), // 永不 resolve：不创建窗口
    quit: () => {},
  },
  BrowserWindow: class {},
  dialog: {
    showOpenDialog: async () => dialogResult,
    // 选「关闭」：单测里不点任何会真的再拉一次游戏的按钮
    showMessageBox: async () => ({ response: 2 }),
    showErrorBox: () => {},
  },
  ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
  Menu: { setApplicationMenu: () => {} },
  shell: {
    openPath: async (target) => {
      openedPaths.push(target);
      return '';
    },
  },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value) => Buffer.from(value, 'utf8'),
    decryptString: (buffer) => buffer.toString('utf8'),
  },
};

const cpStub = {
  spawnSync(cmd, args) {
    const script = (args || []).join(' ');
    if (/Win32_Process/.test(script)) {
      return { stdout: probeProcs.map((item) => JSON.stringify(item)).join('\n'), status: 0 };
    }
    if (/taskkill/i.test(String(cmd || ''))) {
      // 杀掉之后 tasklist 就不该再报这个进程，否则 stopGameForSwitch 会一直等
      tasklistOutput = '';
      return { stdout: '', status: 0 };
    }
    if (/tasklist/i.test(String(cmd || ''))) {
      return { stdout: tasklistOutput, status: 0 };
    }
    return { stdout: '', status: 0 };
  },
  spawn(exe, args, options) {
    spawned.push({ exe, args, options });
    const child = new EventEmitter();
    child.pid = 4321;
    child.unref = () => {};
    setImmediate(() => child.emit('spawn'));
    return child;
  },
};

const originalLoad = Module._load;
Module._load = function patched(request, parent, isMain) {
  if (request === 'electron') return electronStub;
  if (request === 'child_process') return cpStub;
  return originalLoad.call(this, request, parent, isMain);
};

// ---------- 假后端 ----------
const assetBytes = Buffer.from('FAKE ASSET BYTES');
const assetSha = crypto.createHash('sha256').update(assetBytes).digest('hex');

global.fetch = async (url, options = {}) => {
  const { pathname } = new URL(url);
  const body = options.body ? JSON.parse(options.body) : null;
  const method = (options.method || 'GET').toUpperCase();

  const ok = (data) => ({ ok: true, status: 200, json: async () => ({ ok: true, data }) });
  const binary = (buffer) => ({ ok: true, status: 200, arrayBuffer: async () => buffer });
  const fail = (status, code, message) => ({
    ok: false,
    status,
    json: async () => ({ ok: false, code, message }),
  });

  if (pathname === '/api/me' && method === 'PATCH') {
    if (body.avatar !== undefined) profileState.avatar = body.avatar;
    if (body.gameName) profileState.gameName = body.gameName;
    return ok({ updated: true });
  }
  if (pathname === '/api/me') return ok({ user: { ...fakeUser, ...profileState } });
  if (pathname === '/api/me/stats') return ok({ sessions: 3, totalSeconds: 5400, lastPlayedAt: null });

  if (pathname === '/api/admin/overview') {
    return ok({
      users: { total: 2, active: 2, banned: 0, admins: 1, gms: 0 },
      assets: { pending: 1, approved: 0 },
      servers: { total: 1, enabled: 1, online: 1 },
      sessions: { total: 3, today: 1 },
      tokens: { today: 1 },
    });
  }
  if (pathname === '/api/admin/users') {
    return ok({
      users: [
        {
          id: 2,
          username: 'demo',
          gameName: '测试玩家',
          role: 'admin',
          status: 'active',
          sessions: 3,
          totalSeconds: 5400,
          lastLoginAt: null,
        },
      ],
      total: 1,
    });
  }
  if (/^\/api\/admin\/users\/\d+$/.test(pathname) && method === 'PATCH') {
    return ok({ user: { id: 3, username: 'x', gameName: 'x', role: body.role || 'user', status: body.status || 'active' } });
  }
  if (/^\/api\/admin\/users\/\d+\/kick$/.test(pathname)) return ok({ kicked: true });
  if (pathname === '/api/admin/assets') return ok({ assets: [] });
  if (pathname === '/api/admin/audit') {
    return ok({
      total: 2,
      logs: [
        {
          id: 2,
          actorName: 'demo',
          action: 'user.role',
          targetType: 'user',
          targetId: 3,
          detail: { from: { role: 'user' }, to: { role: 'ops' } },
          ip: '127.0.0.1',
          createdAt: new Date().toISOString(),
        },
        {
          id: 1,
          actorName: 'cli',
          action: 'server.add',
          targetType: 'server',
          targetId: 1,
          detail: { serverKey: 'fcx-1v1-1' },
          ip: 'cli',
          createdAt: new Date().toISOString(),
        },
      ],
    });
  }
  if (pathname === '/api/admin/owner/transfer') return ok({ owner: 'yun' });

  if (pathname === '/api/assets') {
    return ok({ assets: [{ id: 7, kind: 'sound', name: '测试音效', version: '1.0.0', targetPath: 'sound/test/beep.wav' }], total: 1 });
  }
  if (/^\/api\/assets\/\d+\/status$/.test(pathname) && method === 'PATCH') {
    return ok({ asset: { id: 7, status: body.status } });
  }
  if (/^\/api\/assets\/7$/.test(pathname)) {
    return ok({
      asset: {
        id: 7,
        slug: 'test-beep',
        name: '测试音效',
        version: '1.0.0',
        targetPath: 'sound/test/beep.wav',
        fileSize: assetBytes.length,
        files: [{ id: 0, path: 'sound/test/beep.wav', size: assetBytes.length, sha256: assetSha }],
      },
    });
  }
  if (/^\/api\/assets\/9$/.test(pathname)) {
    return ok({
      asset: {
        id: 9,
        slug: 'multi-pack',
        name: '整包资源',
        version: '1.0.0',
        targetPath: 'sound/test/multi-a.wav',
        fileSize: assetBytes.length,
        files: [
          { id: 1, path: 'sound/test/multi-a.wav', size: assetBytes.length, sha256: assetSha },
          { id: 2, path: 'sound/test/multi-b.txt', size: assetBytes.length, sha256: assetSha },
        ],
      },
    });
  }
  if (/^\/api\/assets\/9\/files\/\d+$/.test(pathname)) return binary(assetBytes);
  if (/^\/api\/assets\/8$/.test(pathname)) {
    // 故意给一个越界路径，验证客户端也会拦
    return ok({
      asset: {
        id: 8,
        name: '越界资源',
        version: '1.0.0',
        files: [{ id: 0, path: '../../evil.wav', size: assetBytes.length, sha256: assetSha }],
      },
    });
  }
  if (/^\/api\/assets\/\d+\/download$/.test(pathname)) return binary(assetBytes);

  if (pathname === '/api/servers/lookup') {
    const address = new URL(url).searchParams.get('address');
    return ok({
      server: {
        address,
        ip: '114.132.84.150',
        port: 27016,
        registered: true,
        serverKey: 'fcx-1v1-1',
        registryName: '[ESF-FCX]单挑房[1]',
        online: true,
        name: '[ESF-FCX]单挑房[1]',
        map: 'ape_ocean',
        players: 3,
        maxPlayers: 12,
        ping: 20,
      },
    });
  }
  if (pathname === '/api/servers') {
    return ok({
      servers: [
        {
          serverKey: 'fcx-1v1-1',
          name: '[ESF-FCX]单挑房[1]',
          ip: '114.132.84.150',
          port: 27016,
          online: true,
          players: 3,
          maxPlayers: 12,
          ping: 18,
          map: 'ape_ocean',
        },
      ],
    });
  }
  if (pathname === '/api/launch-token') {
    if (!body || !body.serverKey) return fail(400, 'VALIDATION_FAILED', '缺少 serverKey');
    return ok({
      token: body.purpose === 'spectate' ? spectatorToken : launchToken,
      serverKey: body.serverKey,
      expiresAt: '2026-01-01T00:00:00.000Z',
      reused: false,
    });
  }
  if (pathname === '/api/config') return ok({ version: '0.1.0', latestVersion: '9.9.9', db: 'up', notice: '', releaseNotes: '测试版本说明', downloadUrl: 'https://example.com/dl', apiVersion: 2 });
  if (pathname === '/api/launch-report' && method === 'POST') {
    launchReports.push(body || {});
    return ok({ id: launchReports.length });
  }
  if (pathname === '/api/presence' && method === 'POST') {
    presencePosts.push(body || {});
    return ok({ state: body?.state || 'lobby', serverKey: body?.serverKey || null, presenceMode: body?.presenceMode || undefined });
  }
  if (pathname === '/api/presence') {
    return ok({
      online: [
        { id: 2, username: 'demo', gameName: '测试玩家', avatar: '🐉', role: 'admin', state: 'lobby' },
        { id: 6, username: 'yun', gameName: 'yun', avatar: '', role: 'admin', state: 'ingame', serverKey: 'fcx-1v1-1' },
      ],
    });
  }
  if (pathname === '/api/chat' && method === 'POST') {
    return ok({
      message: { id: 12, body: body.body, createdAt: new Date().toISOString(), user: fakeUser },
    });
  }
  if (pathname === '/api/chat') {
    return ok({
      messages: [{ id: 11, body: '历史消息', createdAt: new Date().toISOString(), user: fakeUser }],
    });
  }
  if (pathname === '/api/auth/logout') return ok({ loggedOut: true });
  if (pathname === '/api/auth/login') return ok({ accessToken: 'new-jwt', expiresIn: 60, user: fakeUser });
  if (pathname === '/api/health') return ok({ db: 'up' });

  return fail(404, 'NOT_FOUND', `没有桩: ${pathname}`);
};

// ---------- 断言辅助 ----------
let passed = 0;
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log('  PASS  ' + name);
  } catch (err) {
    console.log('  FAIL  ' + name + ' -> ' + err.message);
    process.exitCode = 1;
  }
}

function ipc(channel, payload) {
  const handler = handlers.get(channel);
  assert.ok(handler, `IPC 未注册: ${channel}`);
  return handler({}, payload);
}

(async () => {
  require(path.join(__dirname, '..', 'main.cjs'));

  console.log('== 1. IPC 全部注册 ==');
  check('主进程接口齐全', () => {
    const expected = [
      'app:info', 'config:get', 'settings:get', 'settings:update', 'dialog:pick-game-dir',
      'dialog:auto-find-game-dir',
      'auth:login', 'auth:register', 'auth:me', 'auth:logout',
      'stats:get', 'servers:list', 'maps:scan',
      'launch:token', 'launch:join', 'launch:spectate', 'launch:local',
      'shell:open-data-dir', 'shell:open-game-dir',
      'window:minimize', 'window:close',
    ];
    for (const channel of expected) assert.ok(handlers.has(channel), '缺少 ' + channel);
  });

  console.log('== 2. 基础信息 / 设置 / 地图 ==');
  const info = await ipc('app:info');
  check('app:info 返回版本与数据目录', () => {
    assert.equal(info.ok, true);
    assert.equal(info.data.version, '0.1.0');
    assert.equal(info.data.userDataDir, tmpUserData);
  });

  const settings = await ipc('settings:get');
  check('设置来自 userData 而非安装目录', () => {
    assert.equal(settings.data.hlPath, hlPath);
    assert.equal(settings.data.esfModDir, modDir);
  });

  const maps = await ipc('maps:scan');
  check('扫描地图', () => {
    assert.deepEqual(maps.data, ['ape_ocean', 'esf_cell']);
  });

  console.log('== 3. 账号态 ==');
  const me = await ipc('auth:me');
  check('auth:me 走真实接口并返回用户', () => {
    assert.equal(me.ok, true);
    assert.equal(me.data.user.username, 'demo');
    assert.equal(me.data.user.gameName, '测试玩家');
  });

  const stats = await ipc('stats:get');
  check('个人战绩', () => {
    assert.equal(stats.data.sessions, 3);
  });

  console.log('== 4. 服务器与连服（核心） ==');
  const servers = await ipc('servers:list');
  check('服务器列表来自后端', () => {
    assert.equal(servers.ok, true);
    assert.equal(servers.data.servers[0].serverKey, 'fcx-1v1-1');
  });

  const lookup = await ipc('servers:lookup', { address: '114.132.84.150:27016' });
  check('直连查询返回在线信息与登记状态', () => {
    assert.equal(lookup.ok, true, JSON.stringify(lookup));
    assert.equal(lookup.data.online, true);
    assert.equal(lookup.data.registered, true);
    assert.equal(lookup.data.serverKey, 'fcx-1v1-1');
    assert.equal(lookup.data.address, '114.132.84.150:27016');
  });

  const lookupEmpty = await ipc('servers:lookup', { address: '   ' });
  check('空地址被拒绝', () => assert.equal(lookupEmpty.ok, false));

  const join = await ipc('launch:join', { serverKey: 'fcx-1v1-1', ip: '114.132.84.150', port: 27016 });
  check('连服成功并返回地址', () => {
    assert.equal(join.ok, true, JSON.stringify(join));
    assert.deepStrictEqual(join.data, {
      address: '114.132.84.150:27016', maskedToken: 'abcdef…', switched: false,
    });
  });

  check('启动参数：身份凭证随本实例传入，且连接参数顺序正确', () => {
    const last = spawned[spawned.length - 1];
    // 2026-12-30（P0）：末尾多一个 -condebug —— 连接判定 S1 要读引擎控制台日志。
    // 凭证、setinfo 顺序、+connect 目标这些回归点一个都没变。
    assert.deepEqual(last.args, [
      '-game', 'esf', '+setinfo', '_platform_token', 'abcdef0123456789abcdef0123456789',
      '+setinfo', '_platform_user', '测试玩家', '+exec', 'launcher.cfg',
      '+connect', '114.132.84.150:27016', '-condebug',
    ]);
    assert.equal(last.exe, hlPath);
    assert.equal(last.options.cwd, gameRoot);
  });

  check('引擎调试开关 -condebug 只在启动层追加，不进 buildJoinArgs 的输出', () => {
    assert.ok(spawned.every((row) => row.args.includes('-condebug')), '每个启动都要带 -condebug');
    const core = require(path.join(__dirname, '..', 'launcher-core.cjs'));
    const joined = core.buildJoinArgs('esf', '1.2.3.4:27015', 'launcher.cfg', 'a'.repeat(32), 'p');
    assert.ok(!joined.includes('-condebug'), 'buildJoinArgs 的输出契约不变');
    assert.ok(!core.buildLocalArgs('esf', 'esf_cell').includes('-condebug'), 'buildLocalArgs 的输出契约不变');
  });

  check('正常启动用可见窗口方式拉起，不设置 windowsHide', () => {
    const last = spawned[spawned.length - 1];
    assert.equal(last.options.windowsHide, false);
  });

  check('launcher.cfg 用的是后端签发的 Token', () => {
    const cfg = fs.readFileSync(path.join(modDir, 'launcher.cfg'), 'utf8');
    assert.ok(cfg.includes('setinfo "_platform_token" "abcdef0123456789abcdef0123456789"'), cfg);
    assert.ok(cfg.includes('setinfo "_platform_user" "测试玩家"'), cfg);
    assert.ok(!/connect/i.test(cfg));
  });

  check('连服清理旧配置的五类平台字段，保留玩家设置', () => {
    const cfg = fs.readFileSync(path.join(modDir, 'config.cfg'), 'utf8');
    assert.equal(cfg, 'name "啊"\r\nsetinfo "_pw" "23"\r\n');
  });

  const target = { serverKey: 'fcx-1v1-1', ip: '114.132.84.150', port: 27016 };
  const spectate = await ipc('launch:spectate', target);
  check('观战单独签发，返回地址、观战标记、脱敏凭证和切换状态', () => {
    assert.equal(spectate.ok, true);
    assert.deepStrictEqual(spectate.data, {
      address: '114.132.84.150:27016', spectator: true, maskedToken: '123456…', switched: false,
    });
    const args = spawned.at(-1).args;
    assert.equal(args[args.indexOf('_platform_token') + 1], spectatorToken);
    const connectAt = args.indexOf('+connect');
    assert.deepStrictEqual(args.slice(connectAt, connectAt + 2), ['+connect', spectate.data.address]);
    assert.ok(fs.readFileSync(path.join(modDir, 'launcher.cfg'), 'utf8').includes(spectatorToken));
  });

  console.log('== 5. 本地开图 ==');
  const local = await ipc('launch:local', { map: 'esf_cell' });
  check('本地开图参数包含同一实例的平台凭证', () => {
    assert.equal(local.ok, true, JSON.stringify(local));
    assert.equal(local.data.map, 'esf_cell');
    assert.equal(local.data.maskedToken, 'abcdef…');
    assert.deepEqual(spawned[spawned.length - 1].args, [
      '-game', 'esf', '+setinfo', '_platform_token', 'abcdef0123456789abcdef0123456789',
      '+setinfo', '_platform_user', '测试玩家', '+exec', 'launcher.cfg', '+map', 'esf_cell',
      '+maxplayers', '10', '+sv_lan', '1', '+mp_gamemode', '2', '-condebug',
    ]);
  });

  check('本地开图同样不隐藏游戏窗口', () => {
    const last = spawned[spawned.length - 1];
    assert.equal(last.options.windowsHide, false);
  });

  const badMap = await ipc('launch:local', { map: '' });
  check('空地图被拒绝', () => assert.equal(badMap.ok, false));

  const engineCfg = path.join(gameRoot, 'engine', 'engine.cfg');
  fs.mkdirSync(path.dirname(engineCfg));
  fs.writeFileSync(engineCfg, 'Launcher=-game esf\r\n');
  fs.writeFileSync(path.join(gameRoot, 'ESF_mp.exe'), '');
  const engineResult = await ipc('launch:spectate', target);
  check('新引擎经 engine.cfg 接收观战凭证', () => {
    assert.equal(engineResult.ok, true);
    assert.deepStrictEqual(spawned.at(-1).args, []);
    const launcher = fs.readFileSync(engineCfg, 'utf8');
    assert.ok(launcher.includes('+setinfo _platform_token ' + spectatorToken));
    assert.ok(launcher.includes('+setinfo _platform_user 测试玩家'));
    assert.ok(launcher.includes('+connect 114.132.84.150:27016'));
  });
  check('普通与新引擎启动后，用户目录和模组目录的日志均无完整凭证', () => {
    for (const file of [path.join(tmpUserData, 'launcher.log'), path.join(modDir, 'esf_launcher.log')]) {
      const log = fs.readFileSync(file, 'utf8');
      assert.ok(log.includes('<redacted>'));
      assert.ok(!log.includes(launchToken));
      assert.ok(!log.includes(spectatorToken));
    }
  });

  const beforeInvalid = fs.readFileSync(path.join(modDir, 'launcher.cfg'));
  const spawnCount = spawned.length;
  launchToken = 'invalid';
  const invalidJoin = await ipc('launch:join', target);
  const invalidLocal = await ipc('launch:local', { map: 'esf_cell' });
  check('签发异常时不写坏上次配置，也不启动游戏', () => {
    assert.equal(invalidJoin.ok, false);
    assert.equal(invalidLocal.ok, false);
    assert.equal(spawned.length, spawnCount);
    assert.deepStrictEqual(fs.readFileSync(path.join(modDir, 'launcher.cfg')), beforeInvalid);
  });

  console.log('== 6. 在线状态 / 大厅频道 / 版本更新 ==');
  const ping = await ipc('presence:ping');
  check('心跳返回大厅状态（测试环境没有游戏进程）', () => {
    assert.equal(ping.ok, true, JSON.stringify(ping));
    assert.equal(ping.data.state, 'lobby');
  });

  // 2026-12-30（P0）：presence 三态
  // 上一段把后端签发的凭证改成 'invalid' 验证失败分支，这里恢复成合法凭证
  launchToken = 'abcdef0123456789abcdef0123456789';
  probeProcs = [];
  await ipc('launch:join', { serverKey: 'fcx-1v1-1', ip: '114.132.84.150', port: 27016 });
  tasklistOutput = '"no_hl.exe","4321","Console","1","10,000 K"';
  await new Promise((resolve) => setTimeout(resolve, 900));
  const starting = await ipc('presence:ping');
  check('游戏在跑但参数还没确认送达 → starting，且不带 serverKey', () => {
    assert.equal(starting.ok, true, JSON.stringify(starting));
    assert.equal(presencePosts.at(-1).state, 'starting');
    assert.equal('serverKey' in presencePosts.at(-1), false);
  });

  probeProcs = [{
    pid: 4321,
    ppid: 100,
    name: 'no_hl.exe',
    exePath: path.join(gameRoot, 'no_hl.exe'),
    cmdline: 'no_hl.exe -game esf +setinfo _platform_token ' + launchToken
      + ' +exec launcher.cfg +connect 114.132.84.150:27016',
  }];
  await ipc('launch:join', { serverKey: 'fcx-1v1-1', ip: '114.132.84.150', port: 27016 });
  tasklistOutput = '"no_hl.exe","4321","Console","1","10,000 K"';
  await new Promise((resolve) => setTimeout(resolve, 900));
  const ingame = await ipc('presence:ping');
  check('参数确认送达 → ingame，并带上 serverKey', () => {
    assert.equal(ingame.ok, true, JSON.stringify(ingame));
    assert.equal(presencePosts.at(-1).state, 'ingame');
    assert.equal(presencePosts.at(-1).serverKey, 'fcx-1v1-1');
  });

  check('上报体与日志里都没有完整凭证', () => {
    for (const report of launchReports) {
      assert.ok(!JSON.stringify(report).includes(launchToken), '上报体不能带凭证明文');
      assert.ok(!JSON.stringify(report).includes(spectatorToken), '上报体不能带观战凭证明文');
    }
    const logs = [
      fs.readFileSync(path.join(tmpUserData, 'launcher.log'), 'utf8'),
      fs.readFileSync(path.join(modDir, 'esf_launcher.log'), 'utf8'),
    ];
    for (const text of logs) {
      assert.ok(!text.includes(launchToken), '启动日志不能带凭证明文');
      assert.ok(!text.includes(spectatorToken), '启动日志不能带观战凭证明文');
    }
  });

  check('旧心跳不带 presenceMode，不会把已有状态冲掉', () => {
    assert.equal('presenceMode' in presencePosts.at(-1), false);
  });
  for (const mode of ['focus', 'dnd', 'online']) {
    const changed = await ipc('presence:ping', { presenceMode: mode });
    check('presence:ping 把 ' + mode + ' 发给后端', () => {
      assert.equal(changed.ok, true, JSON.stringify(changed));
      assert.equal(presencePosts.at(-1).presenceMode, mode);
    });
  }
  const badMode = await ipc('presence:ping', { presenceMode: 'busy' });
  check('无效 presenceMode 被过滤，不污染后端', () => {
    assert.equal(badMode.ok, true, JSON.stringify(badMode));
    assert.equal('presenceMode' in presencePosts.at(-1), false);
  });

  const online = await ipc('presence:list');
  check('在线列表返回两名玩家', () => {
    assert.equal(online.data.online.length, 2);
    assert.ok(online.data.online.some((item) => item.state === 'ingame'));
  });

  const chatList = await ipc('chat:list', {});
  check('拉取大厅消息', () => {
    assert.equal(chatList.data.messages[0].body, '历史消息');
  });

  const sent = await ipc('chat:send', { body: '你好' });
  check('发送大厅消息', () => {
    assert.equal(sent.ok, true, JSON.stringify(sent));
    assert.equal(sent.data.message.body, '你好');
  });

  const emptyChat = await ipc('chat:send', { body: '   ' });
  check('空消息被拒绝', () => assert.equal(emptyChat.ok, false));

  const update = await ipc('update:check');
  check('检查更新识别到新版本', () => {
    assert.equal(update.data.hasUpdate, true);
    assert.equal(update.data.latest, '9.9.9');
    assert.equal(update.data.current, '0.1.0');
  });

  const profile = await ipc('auth:update-profile', { avatar: '🔥' });
  check('修改头像', () => {
    assert.equal(profile.ok, true, JSON.stringify(profile));
    assert.equal(profile.data.user.avatar, '🔥');
  });

  console.log('== 7. 目录选择 ==');
  dialogResult = { canceled: false, filePaths: [gameRoot] };
  const picked = await ipc('dialog:pick-game-dir');
  check('选择根目录能解析出 esf', () => {
    assert.equal(picked.ok, true, JSON.stringify(picked));
    assert.equal(picked.data.hlPath, hlPath);
    assert.equal(picked.data.modDir, modDir);
  });

  dialogResult = { canceled: true, filePaths: [] };
  const canceled = await ipc('dialog:pick-game-dir');
  check('取消选择返回 CANCELED', () => {
    assert.equal(canceled.ok, false);
    assert.equal(canceled.code, 'CANCELED');
  });

  console.log('== 8. 打开目录 / 窗口 ==');
  await ipc('shell:open-data-dir');
  await ipc('shell:open-game-dir');
  check('openPath 只打开受控目录', () => {
    assert.deepEqual(openedPaths, [tmpUserData, modDir]);
  });

  const min = await ipc('window:minimize');
  check('最小化不报错', () => assert.equal(min.ok, true));

  console.log('== 9. 管理台 ==');
  const overview = await ipc('admin:overview');
  check('管理台概览', () => {
    assert.equal(overview.ok, true, JSON.stringify(overview));
    assert.equal(overview.data.users.total, 2);
    assert.equal(overview.data.assets.pending, 1);
  });

  const userList = await ipc('admin:users', { q: 'demo' });
  check('玩家列表', () => {
    assert.equal(userList.ok, true);
    assert.equal(userList.data.users[0].username, 'demo');
  });

  const updated = await ipc('admin:update-user', { id: 3, role: 'ops' });
  check('修改权限', () => {
    assert.equal(updated.ok, true);
    assert.equal(updated.data.user.role, 'ops');
  });

  const kicked = await ipc('admin:kick-user', { id: 3 });
  check('强制下线', () => assert.equal(kicked.data.kicked, true));

  const audit = await ipc('admin:audit', { limit: 10 });
  check('审计日志', () => {
    assert.equal(audit.ok, true, JSON.stringify(audit));
    assert.ok(audit.data.logs.length >= 1);
    assert.equal(audit.data.logs[0].action, 'user.role');
  });

  const transfer = await ipc('admin:transfer-owner', { userId: 6 });
  check('转让所有权', () => {
    assert.equal(transfer.ok, true, JSON.stringify(transfer));
    assert.equal(transfer.data.owner, 'yun');
  });

  console.log('== 10. 资源库 ==');
  const list = await ipc('assets:list', { kind: 'sound' });
  check('资源列表', () => {
    assert.equal(list.ok, true);
    assert.equal(list.data.assets[0].id, 7);
  });

  const installedPath = path.join(modDir, 'sound', 'test', 'beep.wav');
  fs.mkdirSync(path.dirname(installedPath), { recursive: true });
  fs.writeFileSync(installedPath, 'ORIGINAL BYTES');

  const install = await ipc('assets:install', { id: 7 });
  check('安装资源：写文件并校验 sha256', () => {
    assert.equal(install.ok, true, JSON.stringify(install));
    assert.equal(install.data.files[0].path, 'sound/test/beep.wav');
    assert.ok(fs.existsSync(installedPath), '文件应写入模组目录');
    assert.equal(fs.readFileSync(installedPath, 'utf8'), 'FAKE ASSET BYTES');
  });

  const receipts = await ipc('assets:receipts');
  check('安装回执：已安装且可恢复', () => {
    assert.equal(receipts.ok, true, JSON.stringify(receipts));
    const receipt = receipts.data.receipts.find((row) => row.id === 7);
    assert.ok(receipt, '应有 id=7 的安装回执');
    assert.equal(receipt.exists, true);
    assert.equal(receipt.backedUp, true);
    assert.equal(receipt.backupAvailable, true);
  });

  const restore = await ipc('assets:restore', { id: 7 });
  check('恢复安装前原文件', () => {
    assert.equal(restore.ok, true, JSON.stringify(restore));
    assert.equal(fs.readFileSync(installedPath, 'utf8'), 'ORIGINAL BYTES');
  });

  const multiA = path.join(modDir, 'sound', 'test', 'multi-a.wav');
  const multiB = path.join(modDir, 'sound', 'test', 'multi-b.txt');
  fs.mkdirSync(path.dirname(multiA), { recursive: true });
  fs.writeFileSync(multiA, 'ORIGINAL MULTI');
  if (fs.existsSync(multiB)) fs.rmSync(multiB);

  const multi = await ipc('assets:install', { id: 9 });
  check('整包安装：逐文件写入并备份', () => {
    assert.equal(multi.ok, true, JSON.stringify(multi));
    assert.equal(multi.data.files.length, 2);
    assert.equal(fs.readFileSync(multiA, 'utf8'), 'FAKE ASSET BYTES');
    assert.equal(fs.readFileSync(multiB, 'utf8'), 'FAKE ASSET BYTES');
    assert.equal(multi.data.files.find((file) => file.path.endsWith('multi-a.wav')).existed, true);
    assert.equal(multi.data.files.find((file) => file.path.endsWith('multi-b.txt')).existed, false);
  });

  const multiReceipts = await ipc('assets:receipts');
  check('整包回执：两个文件都可恢复', () => {
    const receipt = multiReceipts.data.receipts.find((row) => row.id === 9);
    assert.ok(receipt, '应有 id=9 的安装回执');
    assert.equal(receipt.files.length, 2);
    assert.equal(receipt.files.find((file) => file.path.endsWith('multi-a.wav')).backupAvailable, true);
  });

  const uninstall = await ipc('assets:uninstall', { id: 9 });
  check('整包卸载：恢复备份并删除新增文件', () => {
    assert.equal(uninstall.ok, true, JSON.stringify(uninstall));
    assert.equal(fs.readFileSync(multiA, 'utf8'), 'ORIGINAL MULTI');
    assert.equal(fs.existsSync(multiB), false);
  });

  const evil = await ipc('assets:install', { id: 8 });
  check('越界落地路径被客户端拒绝', () => {
    assert.equal(evil.ok, false);
    assert.ok(!fs.existsSync(path.join(tmpUserData, 'evil.wav')), '不应写到模组目录之外');
  });

  const devtools = await ipc('devtools:open');
  check('开发者工具接口可用（仅 staff）', () => assert.equal(devtools.ok, true));

  console.log('== 11. 退出登录 ==');
  const logout = await ipc('auth:logout');
  check('退出返回成功', () => assert.equal(logout.ok, true));

  const meAfter = await ipc('auth:me');
  check('退出后 auth:me 返回 AUTH_REQUIRED', () => {
    assert.equal(meAfter.ok, false);
    assert.equal(meAfter.code, 'AUTH_REQUIRED');
  });

  const joinAfter = await ipc('launch:join', { serverKey: 'fcx-1v1-1', ip: '1.2.3.4', port: 27015 });
  check('未登录不能连服', () => {
    assert.equal(joinAfter.ok, false);
    assert.equal(joinAfter.code, 'AUTH_REQUIRED');
  });

  fs.rmSync(tmpUserData, { recursive: true, force: true });
  console.log(`\n通过 ${passed} 项检查${process.exitCode ? '（存在失败）' : ''}`);
})();
