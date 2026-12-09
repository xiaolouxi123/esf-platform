'use strict';

// 治理闭环：频道/私聊举报 → 管理台列表 → 警告/禁言/封禁 → 玩家侧可见 → 撤销
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const { q, ping, close } = require('../src/db');

const stamp = Date.now().toString(36);
let adminToken;
let aliceToken;
let bobToken;
let aliceId;
let bobId;
let adminId;
let firstReportId;
let banReportId;
let muteSanctionId;

let server;
let base;

async function api(method, path, { token, body } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json };
}

async function makeUser(prefix, nick, role = 'user') {
  const username = `${prefix}_${stamp}`;
  const password = 'ModPassw0rd';
  const result = await q(
    'INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)',
    [username, bcrypt.hashSync(password, 4), nick, role]
  );
  const login = await api('POST', '/api/auth/login', { body: { username, password } });
  assert.equal(login.status, 200, `登录失败: ${JSON.stringify(login.body)}`);
  return { id: result.insertId, token: login.body.data.accessToken, username, password };
}

async function postChat(token, body) {
  return api('POST', '/api/chat', { token, body: { body } });
}

before(async () => {
  const dbUp = await ping();
  assert.ok(dbUp, '数据库不可用：请先 npm run db:start 并 npm run migrate');

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });

  const admin = await makeUser('mod_admin', `治理管理员_${stamp}`, 'admin');
  const alice = await makeUser('mod_a', `举报人_${stamp}`);
  const bob = await makeUser('mod_b', `被举报人_${stamp}`);
  adminId = admin.id;
  adminToken = admin.token;
  aliceId = alice.id;
  aliceToken = alice.token;
  bobId = bob.id;
  bobToken = bob.token;
});

after(async () => {
  await q('DELETE FROM moderation_reports WHERE target_user_id IN (?, ?) OR reporter_id IN (?, ?)', [
    aliceId,
    bobId,
    aliceId,
    bobId,
  ]).catch(() => {});
  await q('DELETE FROM moderation_sanctions WHERE user_id IN (?, ?)', [aliceId, bobId]).catch(() => {});
  await q('DELETE FROM audit_logs WHERE actor_id = ?', [adminId]).catch(() => {});
  await q('DELETE FROM chat_messages WHERE user_id IN (?, ?)', [aliceId, bobId]).catch(() => {});
  await q('DELETE FROM users WHERE id IN (?, ?, ?)', [adminId, aliceId, bobId]).catch(() => {});
  if (server) await new Promise((resolve) => server.close(resolve));
  await close();
});

test('频道举报：创建工单，管理员能看到快照', async () => {
  const sent = await postChat(bobToken, '这是会被举报的一句话');
  assert.equal(sent.status, 201);

  const report = await api('POST', `/api/chat/messages/${sent.body.data.message.id}/report`, {
    token: aliceToken,
    body: { reason: '辱骂' },
  });
  assert.equal(report.status, 201, JSON.stringify(report.body));
  firstReportId = report.body.data.id;

  const list = await api('GET', '/api/admin/reports?status=open', { token: adminToken });
  assert.equal(list.status, 200);
  assert.equal(list.body.ok, true);
  assert.ok(list.body.data.reports.some((item) => item.id === firstReportId));
  const mine = list.body.data.reports.find((item) => item.id === firstReportId);
  assert.equal(mine.kind, 'chat');
  assert.equal(mine.body, '这是会被举报的一句话');
  assert.equal(mine.target.id, bobId);
});

test('非管理员不能处理工单；普通玩家不能进举报列表', async () => {
  const denied = await api('GET', '/api/admin/reports', { token: aliceToken });
  assert.ok([401, 403].includes(denied.status));

  const action = await api('POST', `/api/admin/reports/${firstReportId}/action`, {
    token: aliceToken,
    body: { action: 'mute', days: 1 },
  });
  assert.ok([401, 403].includes(action.status));
});

test('禁言：处理工单后玩家发频道/私聊都被拦，/me 能看到处罚', async () => {
  const handled = await api('POST', `/api/admin/reports/${firstReportId}/action`, {
    token: adminToken,
    body: { action: 'mute', days: 1, note: '首次辱骂，禁言一天' },
  });
  assert.equal(handled.status, 200, JSON.stringify(handled.body));
  assert.equal(handled.body.data.status, 'resolved');

  const chatBlocked = await postChat(bobToken, '禁言期间不该发出去');
  assert.equal(chatBlocked.status, 403, JSON.stringify(chatBlocked.body));

  const me = await api('GET', '/api/me', { token: bobToken });
  assert.equal(me.status, 200);
  const mute = me.body.data.sanctions.find((item) => item.kind === 'mute');
  assert.ok(mute, '/me 应该返回禁言记录');
  assert.equal(mute.reason, '首次辱骂，禁言一天');
  muteSanctionId = mute.id;

  const detail = await api('GET', `/api/admin/reports/${firstReportId}`, { token: adminToken });
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.report.status, 'resolved');
  assert.equal(detail.body.data.report.action, 'mute');
});

test('撤销禁言后可以恢复发言', async () => {
  const revoked = await api('POST', `/api/admin/sanctions/${muteSanctionId}/revoke`, { token: adminToken });
  assert.equal(revoked.status, 200, JSON.stringify(revoked.body));

  const ok = await postChat(bobToken, '解禁后可以说话了');
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
});

test('封禁：登录被拒、旧 token 失效，解封后恢复', async () => {
  const sent = await postChat(bobToken, '第二句会被封号的话');
  assert.equal(sent.status, 201);
  const report = await api('POST', `/api/chat/messages/${sent.body.data.message.id}/report`, {
    token: aliceToken,
    body: { reason: '反复辱骂' },
  });
  assert.equal(report.status, 201);
  banReportId = report.body.data.id;

  const banned = await api('POST', `/api/admin/reports/${banReportId}/action`, {
    token: adminToken,
    body: { action: 'ban', note: '永久封禁' },
  });
  assert.equal(banned.status, 200, JSON.stringify(banned.body));

  const relogin = await api('POST', '/api/auth/login', {
    body: { username: `mod_b_${stamp}`, password: 'ModPassw0rd' },
  });
  assert.equal(relogin.status, 403, JSON.stringify(relogin.body));

  const oldToken = await api('GET', '/api/me', { token: bobToken });
  assert.ok([401, 403].includes(oldToken.status));

  const sanctions = await api('GET', `/api/admin/users/${bobId}/sanctions`, { token: adminToken });
  assert.equal(sanctions.status, 200);
  const ban = sanctions.body.data.sanctions.find((item) => item.kind === 'ban' && item.active);
  assert.ok(ban, '应存在生效中的封禁');

  const revoke = await api('POST', `/api/admin/sanctions/${ban.id}/revoke`, { token: adminToken });
  assert.equal(revoke.status, 200);

  const again = await api('POST', '/api/auth/login', {
    body: { username: `mod_b_${stamp}`, password: 'ModPassw0rd' },
  });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  bobToken = again.body.data.accessToken;
});

test('驳回：工单变 dismissed 且不处罚', async () => {
  const sent = await postChat(aliceToken, '这条举报会被驳回');
  assert.equal(sent.status, 201);
  const report = await api('POST', `/api/chat/messages/${sent.body.data.message.id}/report`, {
    token: bobToken,
    body: { reason: '误报' },
  });
  assert.equal(report.status, 201);

  const dismissed = await api('POST', `/api/admin/reports/${report.body.data.id}/action`, {
    token: adminToken,
    body: { action: 'dismiss', note: '不构成违规' },
  });
  assert.equal(dismissed.status, 200);
  assert.equal(dismissed.body.data.status, 'dismissed');

  const me = await api('GET', '/api/me', { token: aliceToken });
  assert.equal(me.body.data.sanctions.length, 0);
});

test('私聊举报：进入同一张工单表，快照只含被举报那条', async () => {
  const start = await api('POST', '/api/dm/conversations', { token: aliceToken, body: { userId: bobId } });
  assert.ok([200, 201].includes(start.status), JSON.stringify(start.body));
  const conversationId = start.body.data.conversationId;

  const sent = await api('POST', `/api/dm/conversations/${conversationId}/messages`, {
    token: bobToken,
    body: { body: '私聊里的一句冒犯话' },
  });
  assert.ok([200, 201].includes(sent.status), JSON.stringify(sent.body));

  const report = await api('POST', `/api/dm/messages/${sent.body.data.message.id}/report`, {
    token: aliceToken,
    body: { reason: '私聊骚扰' },
  });
  assert.ok([200, 201].includes(report.status), JSON.stringify(report.body));

  const detail = await api('GET', `/api/admin/reports/${report.body.data.id}`, { token: adminToken });
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  assert.equal(detail.body.data.report.kind, 'dm');
  assert.equal(detail.body.data.report.body, '私聊里的一句冒犯话');

  await q('DELETE FROM moderation_reports WHERE id = ?', [report.body.data.id]).catch(() => {});
  await q('DELETE FROM dm_messages WHERE conversation_id = ?', [conversationId]).catch(() => {});
  await q('DELETE FROM dm_participants WHERE conversation_id = ?', [conversationId]).catch(() => {});
  await q('DELETE FROM dm_conversations WHERE id = ?', [conversationId]).catch(() => {});
});
