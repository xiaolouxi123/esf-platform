'use strict';

const rateLimit = require('express-rate-limit');
const env = require('../env');

/**
 * 限流基座。
 *
 * 两个约定：
 *
 * 1) 测试环境默认不限流（历史上就是这么干的，否则测试互相干扰）。
 *    但这样一来「限流本身」就没有任何 CI 覆盖 —— 这里留一个开关
 *    RATE_LIMIT_ENFORCE=1，打开后限流在 NODE_ENV=test 下同样生效，
 *    专项测试用它验证 429 与 RATE_LIMITED 响应体。
 *    开关是「每次请求现读」，不用重启进程。
 *
 * 2) 计数键：登录用户按 userId，未登录按 IP。
 *    同一个 NAT 出口后面的一堆玩家不该互相挤占额度（家庭/网吧/公司网络），
 *    所以优先用用户维度；限流器必须挂在 requireAuth 之后才拿得到 req.user。
 */

function limitEnabled() {
  if (env.nodeEnv !== 'test') return true;
  return process.env.RATE_LIMIT_ENFORCE === '1';
}

/** 登录用户按 userId 计，未登录按 IP 计 */
function userOrIp(req) {
  const userId = req.user && req.user.id ? String(req.user.id) : '';
  return userId || String(req.ip || 'unknown');
}

/** 阈值可用环境变量单独覆盖，方便线上临时放宽/收紧而不用发版 */
function threshold(name, fallback) {
  const raw = process.env[name];
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function windowMs() {
  const value = Number(process.env.RATE_LIMIT_WINDOW_MS);
  return Number.isFinite(value) && value > 0 ? value : 60_000;
}

function makeLimiter({ windowMs: winMs, limit, message, keyGenerator }) {
  return rateLimit({
    windowMs: winMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: () => !limitEnabled(),
    keyGenerator: keyGenerator || userOrIp,
    handler: (req, res) =>
      res.status(429).json({ ok: false, code: 'RATE_LIMITED', message }),
  });
}

const loginLimiter = makeLimiter({
  windowMs: 60_000,
  limit: 5,
  message: '登录尝试过于频繁，请 1 分钟后再试',
});

// 两步验证单独限速（与登录分开计数）：中间票据 5 分钟有效、动态码 6 位，5 次/分钟足够。
const twoFactorLimiter = makeLimiter({
  windowMs: 60_000,
  limit: 5,
  message: '验证过于频繁，请 1 分钟后再试',
});

const registerLimiter = makeLimiter({
  windowMs: 60_000,
  limit: 3,
  message: '注册过于频繁，请 1 分钟后再试',
});

const chatLimiter = makeLimiter({
  windowMs: 60_000,
  limit: 10,
  message: '发言太快了，请稍等一会儿',
});

// 私聊：每会话每分钟 30 条
const dmLimiter = makeLimiter({
  windowMs: 60_000,
  limit: 30,
  message: '消息发得太快了，请稍等一会儿',
});

// 输入中：每 3 秒一次的心跳，留足余量
const typingLimiter = makeLimiter({
  windowMs: 60_000,
  limit: 60,
  message: '操作过于频繁',
});

// 忘记密码：10 分钟内最多 5 次（含发码、验码、重置三步）
const forgotLimiter = makeLimiter({
  windowMs: 10 * 60_000,
  limit: 5,
  message: '操作过于频繁，请 10 分钟后再试',
});

// 邮箱验证码：10 分钟内最多 3 次，避免被用来刷邮件
const emailCodeLimiter = makeLimiter({
  windowMs: 10 * 60_000,
  limit: 3,
  message: '验证码发送过于频繁，请 10 分钟后再试',
});

/**
 * 轮询端点的限流器（A4）。
 *
 * 阈值按客户端真实轮询频率留 3~5 倍余量，别把正常玩家挡在门外：
 *   /api/servers        客户端 15s 一次   → 4 次/分   → 阈值 30
 *   /api/ranked/state   客户端 2.5s 一次  → 24 次/分  → 阈值 120
 *   /api/members        客户端 15s 一次   → 4 次/分   → 阈值 30
 *   /api/members/presence 客户端 800ms 一次 → 75 次/分 → 阈值 300
 *   /api/presence       心跳 20s 一次      → 3 次/分   → 阈值 60
 */
const serversLimiter = makeLimiter({
  windowMs: windowMs(),
  limit: threshold('SERVERS_RATE_LIMIT', 30),
  message: '服务器列表刷新太频繁，请稍等一会儿',
});

const membersLimiter = makeLimiter({
  windowMs: windowMs(),
  limit: threshold('MEMBERS_RATE_LIMIT', 30),
  message: '成员名单刷新太频繁，请稍等一会儿',
});

const membersPresenceLimiter = makeLimiter({
  windowMs: windowMs(),
  limit: threshold('MEMBERS_PRESENCE_RATE_LIMIT', 300),
  message: '在线状态刷新太频繁，请稍等一会儿',
});

const rankedStateLimiter = makeLimiter({
  windowMs: windowMs(),
  limit: threshold('RANKED_STATE_RATE_LIMIT', 120),
  message: '排位状态刷新太频繁，请稍等一会儿',
});

const presenceLimiter = makeLimiter({
  windowMs: windowMs(),
  limit: threshold('PRESENCE_RATE_LIMIT', 60),
  message: '在线状态上报太频繁，请稍等一会儿',
});

// 管理台高风险写操作：按操作人限速（要挂在 requireAuth 之后才拿得到 req.user）。
// 防止脚本误循环把整库刷一遍；正常值班操作远低于阈值。
const adminWriteLimiter = makeLimiter({
  windowMs: windowMs(),
  limit: threshold('ADMIN_WRITE_RATE_LIMIT', 60),
  message: '操作过于频繁，请稍等再试',
});

module.exports = {
  adminWriteLimiter,
  loginLimiter,
  twoFactorLimiter,
  registerLimiter,
  chatLimiter,
  dmLimiter,
  typingLimiter,
  forgotLimiter,
  emailCodeLimiter,
  serversLimiter,
  membersLimiter,
  membersPresenceLimiter,
  rankedStateLimiter,
  presenceLimiter,
};
