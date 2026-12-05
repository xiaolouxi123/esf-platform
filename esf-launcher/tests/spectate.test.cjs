'use strict';

/**
 * 观战判定单测：直接加载 src/lib/spectate.js 本体（不是复制品）。
 *
 * 背景（平台无法观战 bug 的客户端一侧）：大厅房间卡（LobbyRooms）与服务器列表
 * （ServerRoomList）过去各算各的，服务器列表还带 `!ranked`，于是排位/擂台服
 * 根本不渲染观战按钮。现在两处共用 canSpectateServer，这里把判定矩阵钉住，
 * 并静态断言两处都真的在用它，避免哪天又退回各算各的。
 *
 * 分工：服务端 server.canSpectate 负责「这台服现在有没有对局可看」，
 * 这里补「我是不是参赛者」和「约战观战席满没满」。
 */
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const moduleUrl = pathToFileURL(path.join(__dirname, '..', 'src', 'lib', 'spectate.js')).href;

let canSpectateServer = null;
let spectateSeatsFull = null;
before(async () => {
  ({ canSpectateServer, spectateSeatsFull } = await import(moduleUrl));
});

const base = (extra) => ({ online: true, canSpectate: true, ...extra });

test('离线或服务端说没有对局可看时，一律不给观战', () => {
  assert.equal(canSpectateServer(null, 1), false);
  assert.equal(canSpectateServer(undefined, 1), false);
  assert.equal(canSpectateServer({ online: false, canSpectate: true }, 1), false);
  assert.equal(canSpectateServer({ online: true, canSpectate: false }, 1), false);
  assert.equal(canSpectateServer({ online: true }, 1), false, 'canSpectate 缺失按不可观战处理');
});

test('约战：参赛者不能观战自己的比赛', () => {
  const server = base({ challenge: { id: 9, participant: true, spectatorAllowed: true } });
  assert.equal(canSpectateServer(server, 1), false);
});

test('约战：非参赛者 + 有观战位 → 可以观战', () => {
  const server = base({ challenge: { id: 9, participant: false, spectatorAllowed: true } });
  assert.equal(canSpectateServer(server, 1), true);
});

test('约战：观战位满（4 人上限）→ 按钮仍渲染，但必须禁用并说明原因', () => {
  const server = base({ challenge: { id: 9, participant: false, spectatorAllowed: false } });
  assert.equal(canSpectateServer(server, 1), true, '满席也要把按钮画出来');
  assert.equal(spectateSeatsFull(server), true, '满席必须禁用');
});

test('spectateSeatsFull：只有约战且席位不可用时为真', () => {
  assert.equal(spectateSeatsFull(base({ challenge: { spectatorAllowed: true } })), false);
  assert.equal(spectateSeatsFull(base({ challenge: { spectatorAllowed: false } })), true);
  assert.equal(spectateSeatsFull(base({ ranked: { players: [] } })), false, '排位没有观战席上限');
  assert.equal(spectateSeatsFull(base({})), false);
  assert.equal(spectateSeatsFull(null), false);
});

test('排位：本场选手不能观战（id 类型不一致也要认出来）', () => {
  const server = base({ ranked: { players: [{ id: 7 }, { id: '8' }] } });
  assert.equal(canSpectateServer(server, 7), false);
  assert.equal(canSpectateServer(server, 8), false);
  assert.equal(canSpectateServer(server, '8'), false);
});

test('排位/擂台：旁观者可以观战（旧实现这里没有按钮，正是 bug 本身）', () => {
  assert.equal(canSpectateServer(base({ ranked: { players: [{ id: 7 }] } }), 99), true);
  assert.equal(canSpectateServer(base({ arena: { participant: false } }), 99), true);
});

test('擂台：我是选手 → 不能观战', () => {
  assert.equal(canSpectateServer(base({ arena: { participant: true } }), 99), false);
});

test('未登录（currentUserId 为空）不会被脏数据误判成参赛者', () => {
  const server = base({ ranked: { players: [{ id: 1 }, { id: 2 }] } });
  assert.equal(canSpectateServer(server, undefined), true);
  assert.equal(canSpectateServer(server, null), true);
});

test('两处观战入口都走同一个判定，没有第三套条件', () => {
  const lobbyRooms = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'LobbyRooms.jsx'), 'utf8');
  const roomList = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'ServerRoomList.jsx'), 'utf8');

  assert.ok(lobbyRooms.includes("import { canSpectateServer, spectateSeatsFull } from '../lib/spectate';"), '大厅房间卡必须导入统一判定');
  assert.ok(lobbyRooms.includes('canSpectateServer(server, currentUserId)'), '大厅房间卡必须调用统一判定');

  assert.ok(roomList.includes("import { canSpectateServer, spectateSeatsFull } from '../lib/spectate';"), '服务器列表必须导入统一判定');
  assert.ok(roomList.includes('onSpectate && canSpectateServer(server, currentUserId)'), '服务器列表必须用统一判定渲染观战按钮');
  assert.equal(roomList.includes('waitingForMe && !ranked'), false, '旧 bug 条件（排位服没有观战按钮）不能复活');

  // 满席必须是「禁用 + 提示」，不能直接不渲染（玩家会以为没有观战功能）
  assert.ok(lobbyRooms.includes('spectateSeatsFull(server)'), '大厅房间卡满席要禁用');
  assert.ok(roomList.includes('spectateSeatsFull(server)'), '服务器列表满席要禁用');
});
