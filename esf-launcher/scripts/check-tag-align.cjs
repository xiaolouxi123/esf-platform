#!/usr/bin/env node
/**
 * 守门：大厅「在线房间」的类别标签与「加入」按钮，必须和服务器列表里的同类元素同色。
 *
 * 起因（2026-12-10）：同一个「比赛服」在大厅是琥珀淡底、在服务器列表是红底，
 * 玩家看着像两个东西；「加入」按钮两边也是一个描边一个实心。
 * 这次用共享令牌（--tag-* / --btn-join-*）把两边拉到同一套值上，
 * 本脚本在真渲染里读计算样式，两边不一致就报错退出。
 *
 * 用法：node scripts/check-tag-align.cjs [--out=shots/local/tag-align] [--port=9345]
 *           [--api-base=http://127.0.0.1:3000]
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

function argValue(name, fallback = '') {
  const prefix = `--${name}=`;
  const hit = process.argv.find((item) => String(item).startsWith(prefix));
  return hit ? String(hit).slice(prefix.length).trim() : fallback;
}

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.isAbsolute(argValue('out', '')) ? argValue('out', '') : path.join(ROOT, argValue('out', 'shots/local/tag-align'));
const PORT = Number(argValue('port', '9345')) || 9345;
/* 可选：把启动器指向别的本地 API（演示库副本等）。
   用法：node scripts/check-tag-align.cjs --api-base=http://127.0.0.1:3020 */
const API_BASE = argValue('api-base', '');
/* 演示账号口令不写在本仓库里（用户 2026-12-09 决定：不记录、不复述任何密码明文）。
   用环境变量传进来：ESF_TEST_USER / ESF_TEST_PASS。 */
const USER = process.env.ESF_TEST_USER || '';
const PASS = process.env.ESF_TEST_PASS || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PROBE = `
(() => {
  const pick = (el) => {
    if (!el) return null;
    const cs = getComputedStyle(el);
    return {
      text: el.textContent.trim().slice(0, 12),
      color: cs.color,
      background: cs.backgroundImage === 'none' ? cs.backgroundColor : cs.backgroundImage,
      borderColor: cs.borderColor,
      boxShadow: cs.boxShadow,
    };
  };
  // 标签是「胶囊 + 色点 + 文字」，色点是 ::before 伪元素：
  // 读它的计算样式，才能验证两边的圆点同样是 6px、同样跟随类别色。
  const pickDot = (el) => {
    if (!el) return null;
    const cs = getComputedStyle(el, '::before');
    if (!cs || cs.content === 'none' || cs.content === 'normal') return null;
    return {
      width: cs.width,
      height: cs.height,
      radius: cs.borderRadius,
      background: cs.backgroundColor,
      boxShadow: cs.boxShadow,
    };
  };
  const tag = (el) => {
    const base = pick(el);
    return base ? Object.assign(base, { dot: pickDot(el) }) : null;
  };
  return {
    lobbyTag: tag(document.querySelector('.lobby-rooms .lobby-room.is-match:not(.is-offline) .lobby-room-kind')),
    lobbyChallengeTag: tag(document.querySelector('.lobby-rooms .lobby-room.is-challenge:not(.is-offline) .lobby-room-kind')),
    lobbyPublicTag: tag(document.querySelector('.lobby-rooms .lobby-room.is-public:not(.is-offline) .lobby-room-kind')),
    lobbyJoin: pick(document.querySelector('.lobby-rooms .lobby-join--match')),
    serverTag: tag(document.querySelector('.room-kind.is-match')),
    serverChallengeTag: tag(document.querySelector('.room-kind.is-challenge')),
    serverPublicTag: tag(document.querySelector('.room-kind.is-public')),
    serverJoin: pick(document.querySelector('.room-join--match')),
  };
})()
`;

function getJson(p) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: PORT, path: p }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

async function main() {
  const electronBin = path.join(ROOT, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
  const electronArgs = ['.', '--test-profile', `--remote-debugging-port=${PORT}`];
  if (API_BASE) electronArgs.push(`--api-base=${API_BASE}`);
  const child = spawn(electronBin, electronArgs, { cwd: ROOT, stdio: 'ignore', windowsHide: true });
  const pid = child.pid;
  const stop = () => { if (pid) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); };
  try {
    let target = null;
    for (let i = 0; i < 120 && !target; i += 1) {
      await sleep(400);
      try {
        const list = await getJson('/json');
        target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      } catch { /* 还没起来 */ }
    }
    if (!target) throw new Error('等 CDP page target 超时');
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let seq = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    };
    const send = (method, params = {}) => new Promise((resolve) => {
      const id = ++seq; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression) => {
      const out = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (out.result?.exceptionDetails) throw new Error(JSON.stringify(out.result.exceptionDetails).slice(0, 300));
      return out.result?.result?.value;
    };
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1320, height: 900, deviceScaleFactor: 1, mobile: false });

    for (let i = 0; i < 100; i += 1) {
      const ok = await evaluate("Boolean(document.querySelector('.auth-shell, .auth-card, .center--lobby, .game-rail'))");
      if (ok) break;
      await sleep(400);
    }
    await sleep(1500);
    const hasAuth = await evaluate("Boolean(document.querySelector('.auth-card input'))");
    if (hasAuth) {
      if (!USER || !PASS) throw new Error('需要 ESF_TEST_USER / ESF_TEST_PASS 环境变量（演示账号口令不写进仓库）');
      await evaluate(`(() => {
        const inputs = document.querySelectorAll('.auth-card input');
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        const put = (el, val) => { setter.call(el, val); el.dispatchEvent(new Event('input', { bubbles: true })); };
        put(inputs[0], ${JSON.stringify(USER)});
        put(inputs[1], ${JSON.stringify(PASS)});
        const b = document.querySelector('.auth-card button[type=submit]');
        if (b) b.click();
        return true;
      })()`);
      for (let i = 0; i < 60; i += 1) {
        const inLobby = await evaluate("Boolean(document.querySelector('.game-rail')) && !document.querySelector('.auth-card')");
        if (inLobby) break;
        await sleep(500);
      }
      await sleep(2000);
    }

    const shot = async (name) => {
      const data = await send('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync(OUT_DIR, { recursive: true });
      const file = path.join(OUT_DIR, name + '.png');
      fs.writeFileSync(file, Buffer.from(data.result.data, 'base64'));
      return file;
    };
    const clickNav = async (index) => {
      await evaluate(`(() => { const el = document.querySelectorAll('.nav-item')[${index}]; if (el) el.click(); return Boolean(el); })()`);
      await sleep(1800);
    };

    // 大厅
    await clickNav(0);
    const lobbyFile = await shot('lobby');
    const lobbyProbe = await evaluate(PROBE);

    // 服务器列表
    await clickNav(3);
    const serversFile = await shot('servers');
    const serverProbe = await evaluate(PROBE);

    const report = { lobbyFile, serversFile, lobby: lobbyProbe, servers: serverProbe };
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUT_DIR, 'probe.json'), JSON.stringify(report, null, 2));

    const same = (a, b) => a && b && a.color === b.color && a.background === b.background;
    // 圆点：大小、圆角、底色、光晕都要一致（颜色跟随类别，所以两边必须一样）
    const sameDot = (a, b) => {
      const x = a && a.dot;
      const y = b && b.dot;
      return Boolean(x && y)
        && x.width === y.width
        && x.height === y.height
        && x.radius === y.radius
        && x.background === y.background
        && x.boxShadow === y.boxShadow;
    };
    const checks = [
      ['比赛服标签', same(lobbyProbe.lobbyTag, serverProbe.serverTag)],
      ['约战服标签', same(lobbyProbe.lobbyChallengeTag, serverProbe.serverChallengeTag)],
      ['公开服标签', same(lobbyProbe.lobbyPublicTag, serverProbe.serverPublicTag)],
      ['加入按钮', same(lobbyProbe.lobbyJoin, serverProbe.serverJoin)],
      ['比赛服色点', sameDot(lobbyProbe.lobbyTag, serverProbe.serverTag)],
      ['约战服色点', sameDot(lobbyProbe.lobbyChallengeTag, serverProbe.serverChallengeTag)],
      ['公开服色点', sameDot(lobbyProbe.lobbyPublicTag, serverProbe.serverPublicTag)],
    ];
    let ok = true;
    for (const [name, pass] of checks) {
      if (!pass) ok = false;
      console.log((pass ? 'PASS' : 'FAIL') + '  ' + name);
    }
    console.log(JSON.stringify({ lobby: lobbyProbe, servers: serverProbe }, null, 2));
    ws.close();
    if (!ok) { console.error('标签/按钮两处颜色不一致'); process.exitCode = 1; }
  } finally {
    stop();
  }
}

main().catch((err) => {
  console.error('check-tag-align 失败：', err && err.message);
  process.exit(1);
});
