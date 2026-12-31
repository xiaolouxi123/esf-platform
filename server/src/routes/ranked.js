'use strict';

const express = require('express');

const { requireAuth } = require('../middleware/auth');
const { rankedStateLimiter, rankedSettleLimiter, rankedFinishLimiter } = require('../middleware/rateLimit');
const { badRequest, forbidden } = require('../lib/errors');
const { logAction } = require('../services/audit');
const { requireCapability } = require('../services/permissions');
const ranked = require('../services/ranked');

const router = express.Router();

function fail(err, next) {
  // 服务层直接 throw 的中文业务句仍按 400；技术异常交给 errorHandler 走 500，
  // 不能把 SQL/数据库错误伪装成「你填写的内容不合法」。
  if (err.status) return next(err);
  if (/[\u4e00-\u9fa5]/.test(String(err.message || '')) && String(err.message || '').length <= 120) {
    return next(badRequest(err.message));
  }
  return next(err);
}

function queryMode(value, fallback) {
  // 显式传 null 表示「这个接口允许不带 mode，不要回退成 1v1」（历史接口不带 mode = 全模式）。
  if (value === undefined || value === null || value === '') return fallback === null ? null : (fallback || '1v1');
  const mode = String(value);
  if (!ranked.MODES.includes(mode)) throw badRequest('排位模式只能是 1v1 / 2v2');
  return mode;
}

// 客户端 2.5s 轮询一次（24 次/分），限流阈值 120 次/分，留足余量
router.get('/ranked/state', requireAuth, rankedStateLimiter, async (req, res, next) => {
  try {
    res.json({ ok: true, data: await ranked.getState(req.user.id, queryMode(req.query.mode)) });
  } catch (err) {
    fail(err, next);
  }
});

router.post('/ranked/queue', requireAuth, async (req, res, next) => {
  try {
    const mode = String(req.body?.mode || '1v1');
    if (!ranked.MODES.includes(mode)) throw badRequest('排位模式只能是 1v1 / 2v2');
    res.json({ ok: true, data: await ranked.joinQueue(req.user.id, mode) });
  } catch (err) {
    fail(err, next);
  }
});

router.post('/ranked/cancel', requireAuth, async (req, res, next) => {
  try {
    const cancelMatch = Boolean(req.body?.matchId);
    res.json({
      ok: true,
      data: cancelMatch
        ? await ranked.cancelMatch(req.user.id)
        : await ranked.leaveQueue(req.user.id, queryMode(req.body?.mode, undefined)),
    });
  } catch (err) {
    fail(err, next);
  }
});

router.post('/ranked/ready', requireAuth, async (req, res, next) => {
  try {
    res.json({ ok: true, data: await ranked.setReady(req.user.id) });
  } catch (err) {
    fail(err, next);
  }
});

router.post('/ranked/bet', requireAuth, async (req, res, next) => {
  try {
    const matchId = Number(req.body?.matchId);
    const team = String(req.body?.team || '');
    const amount = Number(req.body?.amount);
    if (!Number.isInteger(matchId) || matchId <= 0) throw badRequest('比赛 ID 不合法');
    res.json({ ok: true, data: await ranked.placeBet(req.user.id, matchId, team, amount) });
  } catch (err) {
    fail(err, next);
  }
});

router.post('/ranked/spectate', requireAuth, async (req, res, next) => {
  try {
    const matchId = Number(req.body?.matchId);
    if (!Number.isInteger(matchId) || matchId <= 0) throw badRequest('比赛 ID 不合法');
    res.json({ ok: true, data: await ranked.spectate(req.user.id, matchId) });
  } catch (err) {
    fail(err, next);
  }
});

// 管理员结算：走能力矩阵的 ranked.settle（2027-01-01 用户拍板 B 方案）。
// 该能力只给 admin / owner，与原先那条 admin/owner 角色门槛完全一致；
// 这样 routes/ 里不再有裸角色守卫（值班台 admin-route-guards.test.js 的扫描口径）。
router.post('/ranked/finish', requireAuth, requireCapability('ranked.settle'), rankedFinishLimiter, async (req, res, next) => {
  try {
    const matchId = Number(req.body?.matchId);
    const winner = String(req.body?.winner || '');
    if (!Number.isInteger(matchId) || matchId <= 0) throw badRequest('比赛 ID 不合法');
    const data = await ranked.finishMatch(matchId, winner);
    // 管理员结算也留痕（与值班台 roomOps.cancelMatch 同一习惯）。
    await logAction(req, {
      action: 'ranked.settle.finished',
      targetType: 'ranked_match',
      targetId: matchId,
      detail: { matchId, winner },
    });
    res.json({ ok: true, data });
  } catch (err) {
    fail(err, next);
  }
});

// 客户端结算路径已下线（方案 docs/PLAN-RANKED-SETTLE-AUTH-2026-12-30.md §2.2）：
// 只取证 + 拒绝，**不产生任何结算**。
//
// 必须回 4xx 而不是 200：启动器 esf-launcher/main.cjs 的 submitPendingResult 只要
// HTTP 成功就删掉待补交文件（现场证据），回 4xx 时它会重试 3 次后把文件留在本机。
router.post('/ranked/settle', requireAuth, rankedSettleLimiter, async (req, res, next) => {
  const matchId = Number(req.body?.matchId);
  const winner = String(req.body?.winner || '').slice(0, 16);
  const players = Array.isArray(req.body?.players) ? req.body.players : [];
  try {
    if (!Number.isInteger(matchId) || matchId <= 0) throw badRequest('比赛 ID 不合法');
    await ranked.settleFromClient(matchId, req.user.id);
    // settleFromClient 只会抛错；真走到这里说明策略被改坏了，按拒绝处理。
    throw forbidden('客户端结算已停用，请联系管理员结算');
  } catch (err) {
    // 每次被拒都留痕：谁、哪一局、声称谁赢、还想给谁打 AFK —— 这是「有人试图自报」的取证。
    await logAction(req, {
      action: 'ranked.settle.rejected',
      targetType: 'ranked_match',
      targetId: Number.isInteger(matchId) && matchId > 0 ? matchId : null,
      detail: {
        matchId: Number.isInteger(matchId) && matchId > 0 ? matchId : null,
        declaredWinner: winner || null,
        declaredPlayers: players.slice(0, 16).map((p) => ({
          userId: Number(p?.userId) || null,
          afk: p?.afk ? 1 : 0,
        })),
        reason: (err && (err.code || err.message)) || 'unknown',
      },
    });
    fail(err, next);
  }
});

router.get('/ranked/leaderboard', requireAuth, async (req, res, next) => {
  try {
    const rows = await ranked.leaderboard(req.query.limit, queryMode(req.query.mode));
    res.json({ ok: true, data: { players: rows } });
  } catch (err) {
    fail(err, next);
  }
});

router.get('/ranked/history', requireAuth, async (req, res, next) => {
  try {
    const historyMode = queryMode(req.query.mode, null);
    res.json({ ok: true, data: { matches: await ranked.history(req.user.id, req.query.limit, historyMode) } });
  } catch (err) {
    fail(err, next);
  }
});

module.exports = router;
