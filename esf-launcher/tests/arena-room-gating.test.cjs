'use strict';

/**
 * 房间门控与失败提示回归（2026-12-21）。
 * 钉住：观战/排队票不算参赛者、观战 4 人上限、两个房间组件统一消费 helper、
 * 锁服按钮文案区分、以及失败 toast 3 秒去重。
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const srcRoot = path.join(__dirname, '..', 'src');
const spectateUrl = pathToFileURL(path.join(srcRoot, 'lib', 'spectate.js')).href;
const dedupeUrl = pathToFileURL(path.join(srcRoot, 'lib', 'toastDedupe.js')).href;

let spec = null;
let dedupe = null;
before(async () => {
  spec = await import(spectateUrl);
  dedupe = await import(dedupeUrl);
});

const base = (extra) => ({ online: true, canSpectate: true, ...extra });

test('isArenaParticipant：观战/排队标记永远不算参赛者', () => {
  const { isArenaParticipant } = spec;
  assert.equal(isArenaParticipant(null), false);
  assert.equal(isArenaParticipant(base({})), false);
  assert.equal(isArenaParticipant(base({ arena: { participant: false } })), false);
  assert.equal(isArenaParticipant(base({ arena: { participant: true } })), true);
  assert.equal(
    isArenaParticipant(base({ arena: { participant: true, spectating: true } })),
    false,
    '观战票即使被误标 participant 也不算参赛者'
  );
  assert.equal(
    isArenaParticipant(base({ arena: { participant: true, queued: true } })),
    false,
    '排队票即使被误标 participant 也不算参赛者'
  );
});

test('isArenaSpectating / isArenaQueued：角色互斥', () => {
  const { isArenaParticipant, isArenaSpectating, isArenaQueued } = spec;
  const spectating = base({ arena: { participant: false, spectating: true } });
  assert.equal(isArenaParticipant(spectating), false);
  assert.equal(isArenaSpectating(spectating), true);
  assert.equal(isArenaQueued(spectating), false);

  const queued = base({ arena: { participant: false, queued: true } });
  assert.equal(isArenaParticipant(queued), false);
  assert.equal(isArenaQueued(queued), true);
  assert.equal(isArenaSpectating(queued), false);

  const player = base({ arena: { participant: true } });
  assert.equal(isArenaSpectating(player), false);
  assert.equal(isArenaQueued(player), false);
});

test('arenaSpectateOpen：只认当前局席位与 joinMode，满 4 人即关闭', () => {
  const { arenaSpectateOpen } = spec;
  assert.equal(arenaSpectateOpen(null), false);
  assert.equal(arenaSpectateOpen(base({ arena: { phase: 'idle' } })), false);
  assert.equal(arenaSpectateOpen(base({ arena: { phase: 'live', participant: true } })), false);
  assert.equal(
    arenaSpectateOpen(base({ arena: { phase: 'live', spectating: true, joinMode: 'queue' } })),
    true,
    '已在观战席的人仍可保持观战'
  );
  assert.equal(
    arenaSpectateOpen(
      base({ arena: { phase: 'waiting', joinMode: 'spectate', spectatorCount: 3, spectatorLimit: 4 } })
    ),
    true
  );
  assert.equal(
    arenaSpectateOpen(
      base({ arena: { phase: 'live', joinMode: 'spectate', spectatorCount: 4, spectatorLimit: 4 } })
    ),
    false,
    '4/4 时不得再开新观战席位'
  );
  assert.equal(
    arenaSpectateOpen(base({ arena: { phase: 'live', joinMode: 'queue', spectatorCount: 4 } })),
    false
  );
  assert.equal(
    arenaSpectateOpen(base({ arena: { phase: 'live', joinMode: 'locked', spectatorCount: 4 } })),
    false
  );
});

test('spectateSeatsFull / canSpectateServer：擂台满席禁用但保留按钮，参赛者不给观战', () => {
  const { canSpectateServer, spectateSeatsFull, isArenaSpectating } = spec;
  const full = base({
    arena: { phase: 'live', joinMode: 'queue', spectatorCount: 4, spectatorLimit: 4 },
  });
  assert.equal(spectateSeatsFull(full), true);
  assert.equal(canSpectateServer(full, 99), true);

  const seated = base({
    arena: { phase: 'live', joinMode: 'queue', spectatorCount: 4, spectatorLimit: 4, spectating: true },
  });
  assert.equal(isArenaSpectating(seated), true);
  assert.equal(spectateSeatsFull(seated), false, '已在席者不因满席被禁用');

  const player = base({ arena: { phase: 'live', participant: true } });
  assert.equal(canSpectateServer(player, 1), false);
  assert.equal(spectateSeatsFull(player), false);
});

test('两个房间组件使用统一 helper，观战/排队票不显示进入比赛', () => {
  const lobbyRooms = fs.readFileSync(path.join(srcRoot, 'components', 'LobbyRooms.jsx'), 'utf8');
  const roomList = fs.readFileSync(path.join(srcRoot, 'components', 'ServerRoomList.jsx'), 'utf8');

  for (const [name, file] of [['LobbyRooms', lobbyRooms], ['ServerRoomList', roomList]]) {
    assert.ok(file.includes('isArenaParticipant(server)'), `${name} 必须用 isArenaParticipant 判定参赛者`);
    assert.ok(file.includes('isArenaSpectating(server)'), `${name} 必须区分观战票`);
    assert.ok(file.includes('isArenaQueued(server)'), `${name} 必须区分排队票`);
    assert.ok(file.includes('arenaSpectateOpen(server)'), `${name} 必须用席位上限判定`);
    assert.equal(/arena\??\.participant/.test(file), false, `${name} 不得直接读 arena.participant`);
  }

  // 观战/排队票据分支不含「进入比赛」
  assert.ok(lobbyRooms.includes("action = '已排队'"));
  assert.ok(lobbyRooms.includes("action = '观战中'"));
  assert.ok(roomList.includes("action = '已排队'"));
  assert.ok(roomList.includes("action = '观战中'"));
});

test('标签与锁服文案区分：擂台独立标签，排位/约战/擂台/已锁服不混淆', () => {
  const lobbyRooms = fs.readFileSync(path.join(srcRoot, 'components', 'LobbyRooms.jsx'), 'utf8');
  const roomList = fs.readFileSync(path.join(srcRoot, 'components', 'ServerRoomList.jsx'), 'utf8');
  const css = fs.readFileSync(path.join(srcRoot, 'App.css'), 'utf8');

  for (const label of ['排位锁服', '约战锁服', '擂台满员', '擂台锁服', '已锁服']) {
    assert.ok(lobbyRooms.includes(label), `LobbyRooms 缺少文案 ${label}`);
    assert.ok(roomList.includes(label), `ServerRoomList 缺少文案 ${label}`);
  }
  assert.ok(roomList.includes('room-arena-tag'), '服务器列表必须有独立擂台标签 class');
  assert.equal(
    /room-ranked-tag[\s\S]{0,120}擂台/.test(roomList),
    false,
    '擂台标签不能继续复用 room-ranked-tag'
  );
  assert.ok(css.includes('.room-arena-tag'), 'App.css 需要擂台标签样式');
  assert.equal(
    /排位 \{ranked\.mode\} · 比赛中/.test(roomList + lobbyRooms),
    false,
    '排位标签不能固定写「比赛中」，需按 status 显示'
  );
  assert.ok(roomList.includes("ranked.status === 'live' ? '比赛中' : '等待准备'"));
  assert.ok(lobbyRooms.includes("ranked.status === 'live' ? '比赛中' : '等待准备'"));
});

test('失败 toast 3 秒内同文案去重：Lobby 四条路径全部接入', () => {
  const lobby = fs.readFileSync(path.join(srcRoot, 'components', 'Lobby.jsx'), 'utf8');
  assert.ok(lobby.includes("import { isDuplicateErrorToast } from '../lib/toastDedupe';"));
  assert.ok(lobby.includes('const toastErrorOnce = useCallback('));
  const calls = lobby.match(/toastErrorOnce\(/g) || [];
  assert.ok(calls.length >= 4, `join/spectate/queue/enterRankedMatch 都应走去重（当前 ${calls.length} 处）`);
  assert.equal(lobby.includes("toast?.(err?.message || errorText(err, '进入比赛失败，请稍后再试'), 'error')"), false);
});

test('isDuplicateErrorToast：同文案 3 秒内只弹一次，过窗/换文案/非错误态不拦', () => {
  const { isDuplicateErrorToast, TOAST_DEDUPE_WINDOW_MS } = dedupe;
  assert.equal(TOAST_DEDUPE_WINDOW_MS, 3000);
  const last = { message: '该服务器正在进行排位赛，只有本场参赛玩家可以进入', tone: 'error', at: 10000 };
  assert.equal(isDuplicateErrorToast(null, last.message, 10000), false);
  assert.equal(isDuplicateErrorToast(last, last.message, 11000), true);
  assert.equal(isDuplicateErrorToast(last, last.message, 12999), true);
  assert.equal(isDuplicateErrorToast(last, last.message, 13000), false, '到 3 秒窗口边界应重新允许提示');
  assert.equal(isDuplicateErrorToast(last, '另一条错误', 11000), false);
  assert.equal(isDuplicateErrorToast({ ...last, tone: 'ok' }, last.message, 11000), false);
  assert.equal(isDuplicateErrorToast(last, '', 11000), false);
  assert.equal(isDuplicateErrorToast(last, last.message, 9999), false, '时钟回拨不按重复处理');
});
