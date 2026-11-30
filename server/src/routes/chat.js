'use strict';

/**
 * 大厅频道：轻量公共聊天。
 * 定位是"大厅里的人互相看见"，不是 IM —— 所以只保留最近 300 条。
 */

const express = require('express');
const { z } = require('zod');

const { q } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { chatLimiter } = require('../middleware/rateLimit');
const moderation = require('../services/moderation');
const { badRequest, notFound } = require('../lib/errors');

const router = express.Router();
const KEEP_MESSAGES = 300;

const sendSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, '消息不能为空')
    .max(200, '消息最多 200 字'),
});

function publicMessage(row) {
  return {
    id: Number(row.id),
    body: row.body,
    createdAt: row.created_at,
    user: {
      id: Number(row.user_id),
      username: row.username,
      gameName: row.game_name,
      avatar: row.avatar || '',
      avatarUrl: row.avatar_url || '',
      titleId: row.title_id ? Number(row.title_id) : null,
      role: row.role,
    },
  };
}

const BASE_SELECT = `SELECT c.id, c.body, c.created_at, c.user_id,
                            u.username, u.game_name, u.avatar, u.avatar_url, u.title_id, u.role
                       FROM chat_messages c
                       JOIN users u ON u.id = c.user_id`;

/** 拉消息：不传 after 取最近 60 条，传 after 只取更新的（轮询用） */
router.get('/chat', requireAuth, async (req, res, next) => {
  try {
    const after = Number(req.query.after) || 0;
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 60));

    let rows;
    if (after > 0) {
      rows = await q(`${BASE_SELECT} WHERE c.id > ? ORDER BY c.id ASC LIMIT ?`, [after, limit]);
    } else {
      rows = await q(`${BASE_SELECT} ORDER BY c.id DESC LIMIT ?`, [limit]);
      rows.reverse();
    }

    res.json({ ok: true, data: { messages: rows.map(publicMessage) } });
  } catch (err) {
    next(err);
  }
});

router.post('/chat', requireAuth, chatLimiter, async (req, res, next) => {
  try {
    await moderation.requireNotMuted(req.user.id);
    const { body } = sendSchema.parse(req.body || {});
    // 换行会破坏布局，压成空格
    const text = body.replace(/[\r\n\t]+/g, ' ').slice(0, 200);

    const result = await q('INSERT INTO chat_messages (user_id, body) VALUES (?, ?)', [
      req.user.id,
      text,
    ]);

    // 只保留最近 N 条，避免表无限增长
    await q(
      'DELETE FROM chat_messages WHERE id < (SELECT min_id FROM (SELECT MAX(id) - ? AS min_id FROM chat_messages) t)',
      [KEEP_MESSAGES]
    ).catch(() => {});

    const rows = await q(`${BASE_SELECT} WHERE c.id = ? LIMIT 1`, [result.insertId]);
    res.status(201).json({ ok: true, data: { message: publicMessage(rows[0]) } });
  } catch (err) {
    next(err);
  }
});

const readSchema = z.object({ messageId: z.coerce.number().int().positive().optional() }).optional();

/** 频道元信息 + 服务端未读（换设备/清缓存不跳变） */
router.get('/chat/state', requireAuth, async (req, res, next) => {
  try {
    const [last] = await q('SELECT COALESCE(MAX(id), 0) AS max_id FROM chat_messages');
    const [read] = await q('SELECT last_read_message_id FROM chat_read_states WHERE user_id = ?', [
      req.user.id,
    ]);
    const readId = Number(read?.last_read_message_id || 0);
    const [row] = await q(
      'SELECT COUNT(*) AS unread FROM chat_messages WHERE id > ? AND user_id <> ?',
      [readId, req.user.id]
    );

    res.json({
      ok: true,
      data: {
        unread: Number(row?.unread || 0),
        lastReadMessageId: readId,
        lastMessageId: Number(last?.max_id || 0),
        channel: {
          key: 'lobby',
          name: '大厅频道',
          visibility: '全服公开',
          postRole: '全体玩家',
          pollSeconds: 6,
          retained: KEEP_MESSAGES,
        },
      },
    });
  } catch (err) {
    next(err);
  }
});

/** 上报已读到哪条；不传 messageId 视为读完当前最后一条 */
router.post('/chat/read', requireAuth, async (req, res, next) => {
  try {
    const { messageId } = readSchema.parse(req.body || {}) || {};
    let target = Number(messageId || 0);
    if (!target) {
      const [last] = await q('SELECT COALESCE(MAX(id), 0) AS max_id FROM chat_messages');
      target = Number(last?.max_id || 0);
    }
    await q(
      `INSERT INTO chat_read_states (user_id, last_read_message_id) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE last_read_message_id = GREATEST(last_read_message_id, VALUES(last_read_message_id))`,
      [req.user.id, target]
    );
    res.json({ ok: true, data: { lastReadMessageId: target } });
  } catch (err) {
    next(err);
  }
});

/** 举报一条频道消息：管理员只会看到这一条的快照，不读上下文 */
router.post('/chat/messages/:id/report', requireAuth, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw badRequest('消息不存在');
    const rows = await q(`${BASE_SELECT} WHERE c.id = ? LIMIT 1`, [id]);
    if (!rows.length) throw notFound('消息不存在');
    const message = rows[0];
    if (Number(message.user_id) === Number(req.user.id)) throw badRequest('不能举报自己');

    const data = await moderation.report({
      kind: 'chat',
      targetUserId: message.user_id,
      reporterId: req.user.id,
      messageId: id,
      reason: String((req.body && req.body.reason) || '').slice(0, 200),
      body: message.body,
    });
    res.status(201).json({ ok: true, data });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
