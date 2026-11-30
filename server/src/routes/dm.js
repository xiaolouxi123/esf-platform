'use strict';

/**
 * 私聊接口。权限模型：
 * - 只有会话参与者能读写该会话；
 * - 被任一方屏蔽后发送返回 403；
 * - 管理员没有任何读取会话内容的接口，只能看举报快照（ops 后台）。
 */

const express = require('express');
const { z } = require('zod');

const dm = require('../services/dm');
const { requireAuth } = require('../middleware/auth');
const { dmLimiter, typingLimiter } = require('../middleware/rateLimit');

const router = express.Router();

const idSchema = z.coerce.number().int().positive();
const startSchema = z.object({ userId: z.coerce.number().int().positive() });
const sendSchema = z.object({ body: z.string().min(1).max(dm.MAX_BODY) });
const readSchema = z.object({ messageId: idSchema.optional() }).optional();
const blockSchema = z.object({ blocked: z.boolean() });
const reportSchema = z.object({ reason: z.string().max(200).optional() });

function handle(fn) {
  return async (req, res, next) => {
    try {
      const data = await fn(req);
      res.json({ ok: true, data });
    } catch (err) {
      if (err instanceof dm.DmError) {
        return res.status(err.status).json({ ok: false, code: err.code, message: err.message });
      }
      if (err && err.name === 'ZodError') {
        return res.status(400).json({
          ok: false,
          code: 'INVALID_INPUT',
          message: err.errors && err.errors[0] ? err.errors[0].message : '参数不正确',
        });
      }
      next(err);
    }
  };
}

router.get('/summary', requireAuth, handle((req) => dm.summary(req.user.id)));

router.get('/conversations', requireAuth, handle((req) => dm.listConversations(req.user.id)));

router.post(
  '/conversations',
  requireAuth,
  handle(async (req) => {
    const { userId } = startSchema.parse(req.body || {});
    const result = await dm.startConversation(req.user.id, userId);
    return result;
  })
);

router.get(
  '/conversations/:id/messages',
  requireAuth,
  handle(async (req) => {
    const conversationId = idSchema.parse(req.params.id);
    const after = Number(req.query.after) || 0;
    const limit = Number(req.query.limit) || 50;
    const data = await dm.listMessages(conversationId, req.user.id, { after, limit });
    if (!data) {
      const err = new dm.DmError(403, 'NOT_MEMBER', '你不是这个会话的成员');
      throw err;
    }
    return data;
  })
);

router.post(
  '/conversations/:id/messages',
  requireAuth,
  dmLimiter,
  handle(async (req) => {
    const conversationId = idSchema.parse(req.params.id);
    const { body } = sendSchema.parse(req.body || {});
    const message = await dm.sendMessage(conversationId, req.user.id, body);
    return { message };
  })
);

router.post(
  '/conversations/:id/read',
  requireAuth,
  handle(async (req) => {
    const conversationId = idSchema.parse(req.params.id);
    const { messageId } = readSchema.parse(req.body || {}) || {};
    return dm.markRead(conversationId, req.user.id, messageId);
  })
);

router.post(
  '/conversations/:id/typing',
  requireAuth,
  typingLimiter,
  handle(async (req) => {
    const conversationId = idSchema.parse(req.params.id);
    return dm.setTyping(conversationId, req.user.id);
  })
);

router.post(
  '/conversations/:id/block',
  requireAuth,
  handle(async (req) => {
    const conversationId = idSchema.parse(req.params.id);
    const { blocked } = blockSchema.parse(req.body || {});
    return dm.setBlocked(conversationId, req.user.id, blocked);
  })
);

router.post(
  '/messages/:id/report',
  requireAuth,
  handle(async (req) => {
    const messageId = idSchema.parse(req.params.id);
    const { reason } = reportSchema.parse(req.body || {});
    return dm.reportMessage(messageId, req.user.id, reason);
  })
);

module.exports = router;
