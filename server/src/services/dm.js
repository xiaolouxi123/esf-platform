'use strict';

/**
 * 私聊：会话 / 未读 / 已读回执 / 正在输入 / 屏蔽 / 举报。
 * 未读只信服务端 read 指针，客户端不做持久化猜测。
 */

const { q, one } = require('../db');
const moderation = require('./moderation');

const MAX_BODY = 2000;
const RETENTION_DAYS = 180;
const TYPING_WINDOW_SECONDS = 6;
const LIST_LIMIT = 100;

let lastCleanup = 0;

function pairId(a, b) {
  return Number(a) < Number(b) ? [Number(a), Number(b)] : [Number(b), Number(a)];
}

function publicUser(row, prefix = 'peer') {
  return {
    id: Number(row[`${prefix}_id`]),
    username: row[`${prefix}_username`],
    gameName: row[`${prefix}_game_name`],
    avatar: row[`${prefix}_avatar`] || '',
    avatarUrl: row[`${prefix}_avatar_url`] || '',
    titleId: row[`${prefix}_title_id`] ? Number(row[`${prefix}_title_id`]) : null,
    role: row[`${prefix}_role`],
  };
}

function publicMessage(row) {
  return {
    id: Number(row.id),
    body: row.body,
    createdAt: row.created_at,
    senderId: Number(row.sender_id),
  };
}

async function cleanupOldMessages() {
  const now = Date.now();
  if (now - lastCleanup < 60 * 60 * 1000) return;
  lastCleanup = now;
  await q('DELETE FROM dm_messages WHERE created_at < (NOW() - INTERVAL ? DAY)', [RETENTION_DAYS]).catch(
    () => {}
  );
}

/** 会话是否存在；不存在则创建（同一对用户唯一） */
async function ensureConversation(a, b) {
  const [low, high] = pairId(a, b);
  const existing = await one('SELECT id FROM dm_conversations WHERE user_low = ? AND user_high = ?', [
    low,
    high,
  ]);
  if (existing) return Number(existing.id);

  try {
    const result = await q('INSERT INTO dm_conversations (user_low, user_high) VALUES (?, ?)', [
      low,
      high,
    ]);
    await q(
      'INSERT INTO dm_participants (conversation_id, user_id) VALUES (?, ?), (?, ?)',
      [result.insertId, low, result.insertId, high]
    );
    return Number(result.insertId);
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') {
      const row = await one(
        'SELECT id FROM dm_conversations WHERE user_low = ? AND user_high = ?',
        [low, high]
      );
      if (row) return Number(row.id);
    }
    throw err;
  }
}

/** 取出会话中"我"这一侧的状态；不是参与者返回 null */
async function membership(conversationId, userId) {
  return one(
    'SELECT conversation_id, user_id, last_read_message_id, blocked_at FROM dm_participants WHERE conversation_id = ? AND user_id = ?',
    [conversationId, userId]
  );
}

async function peerOf(conversationId, userId) {
  return one(
    `SELECT p.user_id AS peer_id, p.last_read_message_id AS peer_read, p.typing_at AS peer_typing,
            p.blocked_at AS peer_blocked,
            u.username AS peer_username, u.game_name AS peer_game_name, u.avatar AS peer_avatar,
            u.avatar_url AS peer_avatar_url, u.title_id AS peer_title_id, u.role AS peer_role
       FROM dm_participants p
       JOIN users u ON u.id = p.user_id
      WHERE p.conversation_id = ? AND p.user_id <> ?
      LIMIT 1`,
    [conversationId, userId]
  );
}

function typingActive(peerTyping) {
  if (!peerTyping) return false;
  const at = new Date(peerTyping).getTime();
  if (!Number.isFinite(at)) return false;
  return Date.now() - at <= TYPING_WINDOW_SECONDS * 1000;
}

const LIST_SQL = `
  SELECT c.id, c.last_message_id, c.last_message_at,
         p.user_id AS peer_id, p.last_read_message_id AS peer_read, p.typing_at AS peer_typing,
         p.blocked_at AS peer_blocked,
         u.username AS peer_username, u.game_name AS peer_game_name, u.avatar AS peer_avatar,
         u.avatar_url AS peer_avatar_url, u.title_id AS peer_title_id, u.role AS peer_role,
         me.last_read_message_id AS my_read, me.blocked_at AS my_blocked,
         (SELECT COUNT(*) FROM dm_messages m
           WHERE m.conversation_id = c.id AND m.id > me.last_read_message_id
             AND m.sender_id <> me.user_id AND m.deleted_at IS NULL) AS unread,
         (SELECT m.body FROM dm_messages m
           WHERE m.conversation_id = c.id AND m.deleted_at IS NULL
           ORDER BY m.id DESC LIMIT 1) AS last_body,
         (SELECT m.sender_id FROM dm_messages m
           WHERE m.conversation_id = c.id AND m.deleted_at IS NULL
           ORDER BY m.id DESC LIMIT 1) AS last_sender
    FROM dm_participants me
    JOIN dm_conversations c ON c.id = me.conversation_id
    JOIN dm_participants p ON p.conversation_id = c.id AND p.user_id <> me.user_id
    JOIN users u ON u.id = p.user_id
   WHERE me.user_id = ?
   ORDER BY COALESCE(c.last_message_at, c.created_at) DESC
   LIMIT ${LIST_LIMIT}`;

function publicConversation(row, userId) {
  return {
    id: Number(row.id),
    peer: publicUser(row),
    unread: Number(row.unread || 0),
    myReadId: Number(row.my_read || 0),
    peerReadId: Number(row.peer_read || 0),
    peerTyping: typingActive(row.peer_typing),
    blockedByMe: Boolean(row.my_blocked),
    blockedByPeer: Boolean(row.peer_blocked),
    lastMessage: row.last_body
      ? {
          body: row.last_body,
          createdAt: row.last_message_at,
          mine: Number(row.last_sender) === Number(userId),
        }
      : null,
  };
}

async function listConversations(userId) {
  const rows = await q(LIST_SQL, [userId]);
  return rows.map((row) => publicConversation(row, userId));
}

async function summary(userId) {
  const conversations = await listConversations(userId);
  const totalUnread = conversations.reduce((sum, item) => sum + item.unread, 0);
  return { totalUnread, conversations };
}

async function getConversation(conversationId, userId) {
  const rows = await q(`${LIST_SQL.replace('WHERE me.user_id = ?', 'WHERE me.user_id = ? AND c.id = ?')}`, [
    userId,
    conversationId,
  ]);
  return rows[0] ? publicConversation(rows[0], userId) : null;
}

async function listMessages(conversationId, userId, { after = 0, limit = 50 } = {}) {
  const member = await membership(conversationId, userId);
  if (!member) return null;

  const take = Math.min(100, Math.max(1, Number(limit) || 50));
  const afterId = Math.max(0, Number(after) || 0);
  let rows;
  if (afterId > 0) {
    rows = await q(
      'SELECT id, sender_id, body, created_at FROM dm_messages WHERE conversation_id = ? AND id > ? AND deleted_at IS NULL ORDER BY id ASC LIMIT ?',
      [conversationId, afterId, take]
    );
  } else {
    rows = await q(
      'SELECT id, sender_id, body, created_at FROM dm_messages WHERE conversation_id = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT ?',
      [conversationId, take]
    );
    rows.reverse();
  }

  const peer = await peerOf(conversationId, userId);
  return {
    messages: rows.map(publicMessage),
    myReadId: Number(member.last_read_message_id || 0),
    peerReadId: peer ? Number(peer.peer_read || 0) : 0,
    peerTyping: peer ? typingActive(peer.peer_typing) : false,
    blockedByMe: Boolean(member.blocked_at),
    blockedByPeer: peer ? Boolean(peer.peer_blocked) : false,
    peer: peer ? publicUser(peer) : null,
  };
}

class DmError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function startConversation(userId, peerId) {
  const target = await one(
    'SELECT id, username, game_name, avatar, avatar_url, title_id, role FROM users WHERE id = ?',
    [peerId]
  );
  if (!target) throw new DmError(404, 'USER_NOT_FOUND', '对方账号不存在');
  if (Number(peerId) === Number(userId)) throw new DmError(400, 'SELF_DM', '不能和自己私聊');

  const id = await ensureConversation(userId, peerId);
  const conversation = await getConversation(id, userId);
  return { conversationId: id, conversation };
}

function sanitizeBody(raw) {
  return String(raw || '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/\r\n?/g, '\n')
    .trim();
}

async function sendMessage(conversationId, userId, rawBody) {
  const member = await membership(conversationId, userId);
  if (!member) throw new DmError(403, 'NOT_MEMBER', '你不是这个会话的成员');
  const peer = await peerOf(conversationId, userId);
  await moderation.requireNotMuted(userId);
  if (member.blocked_at) throw new DmError(403, 'BLOCKED_BY_ME', '你已屏蔽对方，发送前请先解除屏蔽');
  if (peer && peer.peer_blocked) throw new DmError(403, 'BLOCKED_BY_PEER', '对方已屏蔽你');

  const body = sanitizeBody(rawBody);
  if (!body) throw new DmError(400, 'EMPTY_MESSAGE', '消息不能为空');
  if (body.length > MAX_BODY) throw new DmError(400, 'MESSAGE_TOO_LONG', `消息最多 ${MAX_BODY} 字`);

  await cleanupOldMessages();

  const result = await q('INSERT INTO dm_messages (conversation_id, sender_id, body) VALUES (?, ?, ?)', [
    conversationId,
    userId,
    body,
  ]);
  await q('UPDATE dm_conversations SET last_message_id = ?, last_message_at = NOW() WHERE id = ?', [
    result.insertId,
    conversationId,
  ]);
  // 发送即已读：自己的读指针推进到这条
  await q(
    'UPDATE dm_participants SET last_read_message_id = GREATEST(last_read_message_id, ?), last_read_at = NOW(), typing_at = NULL WHERE conversation_id = ? AND user_id = ?',
    [result.insertId, conversationId, userId]
  );

  const row = await one('SELECT id, sender_id, body, created_at FROM dm_messages WHERE id = ?', [
    result.insertId,
  ]);
  return publicMessage(row);
}

async function markRead(conversationId, userId, messageId) {
  const member = await membership(conversationId, userId);
  if (!member) throw new DmError(403, 'NOT_MEMBER', '你不是这个会话的成员');

  const latest = await one(
    'SELECT MAX(id) AS max_id FROM dm_messages WHERE conversation_id = ? AND deleted_at IS NULL',
    [conversationId]
  );
  const cap = Number(latest && latest.max_id ? latest.max_id : 0);
  const target = messageId ? Math.min(Number(messageId) || 0, cap) : cap;

  await q(
    'UPDATE dm_participants SET last_read_message_id = GREATEST(last_read_message_id, ?), last_read_at = NOW() WHERE conversation_id = ? AND user_id = ?',
    [Math.max(0, target), conversationId, userId]
  );
  const fresh = await membership(conversationId, userId);
  const peer = await peerOf(conversationId, userId);
  return {
    myReadId: Number(fresh.last_read_message_id || 0),
    peerReadId: peer ? Number(peer.peer_read || 0) : 0,
  };
}

async function setTyping(conversationId, userId) {
  const member = await membership(conversationId, userId);
  if (!member) throw new DmError(403, 'NOT_MEMBER', '你不是这个会话的成员');
  await q('UPDATE dm_participants SET typing_at = NOW() WHERE conversation_id = ? AND user_id = ?', [
    conversationId,
    userId,
  ]);
  return { ok: true };
}

async function setBlocked(conversationId, userId, blocked) {
  const member = await membership(conversationId, userId);
  if (!member) throw new DmError(403, 'NOT_MEMBER', '你不是这个会话的成员');
  await q(
    'UPDATE dm_participants SET blocked_at = ? WHERE conversation_id = ? AND user_id = ?',
    [blocked ? new Date() : null, conversationId, userId]
  );
  const peer = await peerOf(conversationId, userId);
  return { blockedByMe: Boolean(blocked), peer: peer ? publicUser(peer) : null };
}

async function reportMessage(messageId, userId, reason) {
  const row = await one(
    `SELECT m.id, m.body, m.sender_id, m.conversation_id
       FROM dm_messages m
       JOIN dm_participants p ON p.conversation_id = m.conversation_id AND p.user_id = ?
      WHERE m.id = ? LIMIT 1`,
    [userId, messageId]
  );
  if (!row) throw new DmError(404, 'MESSAGE_NOT_FOUND', '消息不存在');
  if (Number(row.sender_id) === Number(userId)) throw new DmError(400, 'SELF_REPORT', '不能举报自己');
  const text = String(reason || '').trim().slice(0, 200) || '未填写原因';
  const created = await moderation.report({
    kind: 'dm',
    targetUserId: row.sender_id,
    reporterId: userId,
    messageId: row.id,
    conversationId: row.conversation_id,
    reason: text,
    body: row.body,
  });
  return { ok: true, id: created.id };
}

module.exports = {
  MAX_BODY,
  RETENTION_DAYS,
  TYPING_WINDOW_SECONDS,
  DmError,
  ensureConversation,
  listConversations,
  summary,
  getConversation,
  listMessages,
  startConversation,
  sendMessage,
  markRead,
  setTyping,
  setBlocked,
  reportMessage,
};
