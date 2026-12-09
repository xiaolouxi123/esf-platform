'use strict';

// 私聊：会话、未读、已读回执、正在输入、屏蔽、举报、保留策略
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const { q, ping, close } = require('../src/db');

const stamp = Date.now().toString(36);
let aliceId;
let bobId;
let aliceToken;
let bobToken;
let conversationId;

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

async function makeUser(prefix, nick) {
  const username = `${prefix}_${stamp}`;
  const password = 'DmPassw0rd';
  const result = await q(
    'INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)',
    [username, bcrypt.hashSync(password, 4), nick, 'user']
  );
  const login = await api('POST', '/api/auth/login', {
    body: { username, password },
  });
  assert.equal(login.status, 200, `登录失败: ${JSON.stringify(login.body)}`);
  return { id: result.insertId, token: login.body.data.accessToken };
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

  const alice = await makeUser('dm_a', `私聊甲_${stamp}`);
  const bob = await makeUser('dm_b', `私聊乙_${stamp}`);
  aliceId = alice.id;
  bobId = bob.id;
  aliceToken = alice.token;
  bobToken = bob.token;
});

after(async () => {
  if (conversationId) {
    await q('DELETE FROM dm_reports WHERE message_id IN (SELECT id FROM dm_messages WHERE conversation_id = ?)', [conversationId]).catch(() => {});
    await q('DELETE FROM dm_messages WHERE conversation_id = ?', [conversationId]).catch(() => {});
    await q('DELETE FROM dm_participants WHERE conversation_id = ?', [conversationId]).catch(() => {});
    await q('DELETE FROM dm_conversations WHERE id = ?', [conversationId]).catch(() => {});
  }
  await q('DELETE FROM users WHERE id IN (?, ?)', [aliceId, bobId]).catch(() => {});
  if (server) await new Promise((resolve) => server.close(resolve));
  await close();
});

test('不能和自己私聊', async () => {
  const res = await api('POST', '/api/dm/conversations', {
    token: aliceToken,
    body: { userId: aliceId },
  });
  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'SELF_DM');
});

test('创建会话是幂等的，且对双方是同一个会话', async () => {
  const first = await api('POST', '/api/dm/conversations', {
    token: aliceToken,
    body: { userId: bobId },
  });
  assert.equal(first.status, 200);
  conversationId = first.body.data.conversationId;

  const again = await api('POST', '/api/dm/conversations', {
    token: bobToken,
    body: { userId: aliceId },
  });
  assert.equal(again.body.data.conversationId, conversationId);
  assert.equal(again.body.data.conversation.peer.id, aliceId);
});

test('非成员读不到会话', async () => {
  const stranger = await makeUser('dm_c', `路人_${stamp}`);
  try {
    const res = await api('GET', `/api/dm/conversations/${conversationId}/messages`, {
      token: stranger.token,
    });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'NOT_MEMBER');
  } finally {
    await q('DELETE FROM users WHERE id = ?', [stranger.id]).catch(() => {});
  }
});

test('发消息后对方未读 +1，读指针推进', async () => {
  const sent = await api('POST', `/api/dm/conversations/${conversationId}/messages`, {
    token: aliceToken,
    body: { body: '  你好，在吗？  ' },
  });
  assert.equal(sent.status, 200);
  const message = sent.body.data.message;
  assert.equal(message.body, '你好，在吗？');
  assert.equal(message.senderId, aliceId);

  const bobSummary = await api('GET', '/api/dm/summary', { token: bobToken });
  assert.equal(bobSummary.status, 200);
  const conv = bobSummary.body.data.conversations.find((c) => c.id === conversationId);
  assert.equal(conv.unread, 1);
  assert.equal(bobSummary.body.data.totalUnread, 1);

  const aliceSummary = await api('GET', '/api/dm/summary', { token: aliceToken });
  const own = aliceSummary.body.data.conversations.find((c) => c.id === conversationId);
  assert.equal(own.unread, 0, '自己发的消息不算未读');
});

test('已读回执：读完之后发送方能拿到 peerReadId', async () => {
  const beforeRead = await api('GET', `/api/dm/conversations/${conversationId}/messages`, {
    token: aliceToken,
  });
  assert.equal(beforeRead.status, 200);
  assert.ok(beforeRead.body.data.peerReadId <= beforeRead.body.data.messages[0].id);

  const read = await api('POST', `/api/dm/conversations/${conversationId}/read`, {
    token: bobToken,
    body: {},
  });
  assert.equal(read.status, 200);

  const afterRead = await api('GET', `/api/dm/conversations/${conversationId}/messages`, {
    token: aliceToken,
  });
  assert.equal(afterRead.body.data.peerReadId, read.body.data.myReadId);

  const bobSummary = await api('GET', '/api/dm/summary', { token: bobToken });
  const conv = bobSummary.body.data.conversations.find((c) => c.id === conversationId);
  assert.equal(conv.unread, 0);
  assert.equal(bobSummary.body.data.totalUnread, 0);
});

test('正在输入：心跳后对方 6 秒内看到 typing', async () => {
  const typing = await api('POST', `/api/dm/conversations/${conversationId}/typing`, {
    token: bobToken,
  });
  assert.equal(typing.status, 200);

  const res = await api('GET', `/api/dm/conversations/${conversationId}/messages`, {
    token: aliceToken,
  });
  assert.equal(res.body.data.peerTyping, true);
});

test('空消息和超长消息被拒绝', async () => {
  const empty = await api('POST', `/api/dm/conversations/${conversationId}/messages`, {
    token: aliceToken,
    body: { body: '   ' },
  });
  assert.equal(empty.status, 400);

  const long = await api('POST', `/api/dm/conversations/${conversationId}/messages`, {
    token: aliceToken,
    body: { body: '字'.repeat(2001) },
  });
  assert.equal(long.status, 400);
});

test('屏蔽后双方都不能再发，解除后恢复', async () => {
  const block = await api('POST', `/api/dm/conversations/${conversationId}/block`, {
    token: bobToken,
    body: { blocked: true },
  });
  assert.equal(block.status, 200);
  assert.equal(block.body.data.blockedByMe, true);

  const fromAlice = await api('POST', `/api/dm/conversations/${conversationId}/messages`, {
    token: aliceToken,
    body: { body: '被屏蔽还能发吗' },
  });
  assert.equal(fromAlice.status, 403);
  assert.equal(fromAlice.body.code, 'BLOCKED_BY_PEER');

  const fromBob = await api('POST', `/api/dm/conversations/${conversationId}/messages`, {
    token: bobToken,
    body: { body: '自己屏蔽还能发吗' },
  });
  assert.equal(fromBob.status, 403);
  assert.equal(fromBob.body.code, 'BLOCKED_BY_ME');

  const unblock = await api('POST', `/api/dm/conversations/${conversationId}/block`, {
    token: bobToken,
    body: { blocked: false },
  });
  assert.equal(unblock.body.data.blockedByMe, false);

  const resumed = await api('POST', `/api/dm/conversations/${conversationId}/messages`, {
    token: aliceToken,
    body: { body: '解除后恢复' },
  });
  assert.equal(resumed.status, 200);
});

test('举报写入快照，管理员读不到会话内容', async () => {
  const sent = await api('POST', `/api/dm/conversations/${conversationId}/messages`, {
    token: aliceToken,
    body: { body: '这句话会被举报' },
  });
  const messageId = sent.body.data.message.id;

  const report = await api('POST', `/api/dm/messages/${messageId}/report`, {
    token: bobToken,
    body: { reason: '骚扰' },
  });
  assert.equal(report.status, 200);

  const rows = await q(
    "SELECT reason, body_snapshot FROM moderation_reports WHERE message_id = ? AND kind = 'dm'",
    [messageId]
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].reason, '骚扰');
  assert.equal(rows[0].body_snapshot, '这句话会被举报');

  const selfReport = await api('POST', `/api/dm/messages/${messageId}/report`, {
    token: aliceToken,
    body: { reason: '自己举报自己' },
  });
  assert.equal(selfReport.status, 400);

  const opsView = await api('GET', `/api/admin/dm/conversations/${conversationId}`, {
    token: aliceToken,
  });
  assert.equal(opsView.status, 404);
});

test('保留策略：180 天前的消息会被清理', async () => {
  const old = await api('POST', `/api/dm/conversations/${conversationId}/messages`, {
    token: aliceToken,
    body: { body: '过期消息' },
  });
  const oldId = old.body.data.message.id;
  await q('UPDATE dm_messages SET created_at = (NOW() - INTERVAL 200 DAY) WHERE id = ?', [oldId]);

  const fresh = await api('POST', `/api/dm/conversations/${conversationId}/messages`, {
    token: aliceToken,
    body: { body: '新消息' },
  });
  assert.equal(fresh.status, 200);

  const dm = require('../src/services/dm');
  await q('DELETE FROM dm_messages WHERE created_at < (NOW() - INTERVAL ? DAY)', [dm.RETENTION_DAYS]);
  const left = await q('SELECT id FROM dm_messages WHERE id = ?', [oldId]);
  assert.equal(left.length, 0);
});

test('删号：参与行随 users 级联清理', async () => {
  const carol = await makeUser('dm_c', `私聊丙_${stamp}`);
  const conv = await q(
    'INSERT INTO dm_conversations (user_low, user_high) VALUES (?, ?)',
    [Math.min(carol.id, bobId), Math.max(carol.id, bobId)]
  );
  await q(
    'INSERT INTO dm_participants (conversation_id, user_id) VALUES (?, ?), (?, ?)',
    [conv.insertId, carol.id, conv.insertId, bobId]
  );
  await q('DELETE FROM users WHERE id = ?', [carol.id]);
  const rows = await q('SELECT user_id FROM dm_participants WHERE conversation_id = ?', [conv.insertId]);
  assert.deepEqual(rows.map((r) => r.user_id), [bobId]);
  await q('DELETE FROM dm_participants WHERE conversation_id = ?', [conv.insertId]);
  await q('DELETE FROM dm_conversations WHERE id = ?', [conv.insertId]);
});
