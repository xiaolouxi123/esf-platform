'use strict';

const express = require('express');

const { requireAuth } = require('../middleware/auth');
const { rankedStateLimiter } = require('../middleware/rateLimit');
const { badRequest, forbidden } = require('../lib/errors');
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

router.post('/ranked/finish', requireAuth, async (req, res, next) => {
  try {
    if (!['admin', 'owner'].includes(req.user.role)) throw forbidden('只有管理员可以结算排位赛');
    const matchId = Number(req.body?.matchId);
    const winner = String(req.body?.winner || '');
    if (!Number.isInteger(matchId) || matchId <= 0) throw badRequest('比赛 ID 不合法');
    res.json({ ok: true, data: await ranked.finishMatch(matchId, winner) });
  } catch (err) {
    fail(err, next);
  }
});

router.post('/ranked/settle', requireAuth, async (req, res, next) => {
  try {
    const matchId = Number(req.body?.matchId);
    const winner = String(req.body?.winner || '');
    const players = Array.isArray(req.body?.players) ? req.body.players : [];
    if (!Number.isInteger(matchId) || matchId <= 0) throw badRequest('比赛 ID 不合法');
    res.json({ ok: true, data: await ranked.settleFromClient(matchId, winner, players, req.user.id) });
  } catch (err) {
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
