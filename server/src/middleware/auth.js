'use strict';

const jwt = require('jsonwebtoken');
const env = require('../env');
const { one, q } = require('../db');
const { unauthorized, ApiError } = require('../lib/errors');
const moderation = require('../services/moderation');

/**
 * 验签并校验声明：算法固定 HS256；带 iss / aud 的 Token 严格核对签发者与受众
 * （受众只有「平台客户端」与「值班台」两个）；没有 iss / aud 的旧 Token 在宽限期内接受，
 * 超过 JWT_LEGACY_ACCEPT_UNTIL 一律拒绝。
 */
function verifyAccessToken(token) {
  const decoded = jwt.decode(token);
  if (decoded && (decoded.iss || decoded.aud)) {
    return jwt.verify(token, env.jwtSecret, {
      algorithms: ['HS256'],
      issuer: env.jwtIssuer,
      audience: [env.jwtAudience, env.adminConsoleAudience],
    });
  }
  if (Math.floor(Date.now() / 1000) > env.jwtLegacyAcceptUntil) {
    throw unauthorized('登录凭证已过期，请重新登录');
  }
  return jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] });
}

/** 管理员重置过密码的账号：改密之前只放行「读自己的资料 / 改密码 / 登出」。 */
const PASSWORD_CHANGE_ALLOWED = new Set(['GET /api/me', 'PATCH /api/me', 'POST /api/auth/logout']);

function passwordChangeAllowed(req) {
  const path = String(req.originalUrl || '').split('?')[0];
  return PASSWORD_CHANGE_ALLOWED.has(String(req.method || '').toUpperCase() + ' ' + path);
}

/**
 * 校验 Bearer JWT。
 * 除了验签，还要回查数据库里的 token_version 与会话表：
 * 用户改密 / 被踢下线 / 被封禁时，旧 token 立刻失效。
 */
async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const matched = /^Bearer\s+(.+)$/i.exec(header);
    if (!matched) throw unauthorized('缺少登录凭证，请先登录');

    let payload;
    try {
      payload = verifyAccessToken(matched[1]);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw unauthorized(err.name === 'TokenExpiredError' ? '登录已过期，请重新登录' : '登录凭证无效');
    }
    if (payload.scope && payload.scope !== 'access') throw unauthorized('登录凭证无效');

    const session = payload.jti
      ? await one('SELECT id, revoked_at, last_seen_at FROM user_sessions WHERE jti = ? AND user_id = ? LIMIT 1', [
          payload.jti,
          payload.sub,
        ])
      : null;
    if (payload.jti && (!session || session.revoked_at)) {
      throw unauthorized('登录状态已失效，请重新登录');
    }

    const user = await one(
      `SELECT id, username, game_name, avatar, avatar_url, title_id, combat_level, role, status,
              token_version, totp_enabled, email, must_change_password
         FROM users WHERE id = ? LIMIT 1`,
      [payload.sub]
    );
    if (!user) throw unauthorized('账号不存在');
    if (Number(user.token_version) !== Number(payload.tv)) throw unauthorized('登录状态已失效，请重新登录');
    if (user.status !== 'active') throw unauthorized('账号已被封禁');
    if (await moderation.isBanned(user.id)) throw unauthorized('账号已被封禁');
    if (Number(user.must_change_password) === 1 && !passwordChangeAllowed(req)) {
      throw new ApiError(403, 'PASSWORD_CHANGE_REQUIRED', '请先修改密码，再使用其它功能');
    }

    if (session) {
      const lastSeen = new Date(session.last_seen_at).getTime();
      if (!Number.isFinite(lastSeen) || Date.now() - lastSeen > 5 * 60 * 1000) {
        q('UPDATE user_sessions SET last_seen_at = NOW() WHERE id = ?', [session.id]).catch(() => {});
      }
    }

    req.user = user;
    req.sessionId = session ? Number(session.id) : null;
    req.jti = payload.jti || null;
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * 签发访问令牌。声明：sub / tv / username / jti / scope / iss / aud / iat / exp。
 * 值班台会话传 { audience, ttlSeconds }：单独受众 + 更短有效期，不做 refresh。
 */
function signAccessToken(user, jti, options = {}) {
  const audience = options.audience || env.jwtAudience;
  const ttl = Number(options.ttlSeconds) > 0 ? Number(options.ttlSeconds) : env.jwtTtlSeconds;
  return jwt.sign(
    {
      sub: Number(user.id),
      tv: Number(user.token_version),
      username: user.username,
      jti: jti || undefined,
      scope: 'access',
    },
    env.jwtSecret,
    { algorithm: 'HS256', expiresIn: ttl, issuer: env.jwtIssuer, audience }
  );
}

/** 2FA 中间票据：密码通过但还没输动态码，5 分钟内有效。 */
function signChallengeToken(user, options = {}) {
  return jwt.sign(
    {
      sub: Number(user.id),
      tv: Number(user.token_version),
      scope: '2fa',
      client: options.client === 'admin-console' ? 'admin-console' : undefined,
    },
    env.jwtSecret,
    { algorithm: 'HS256', expiresIn: 5 * 60, issuer: env.jwtIssuer, audience: env.jwtAudience }
  );
}

function verifyChallengeToken(token) {
  try {
    const payload = jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] });
    if (payload.scope !== '2fa') return null;
    return payload;
  } catch (err) {
    return null;
  }
}

module.exports = {
  requireAuth,
  signAccessToken,
  signChallengeToken,
  verifyChallengeToken,
  verifyAccessToken,
  passwordChangeAllowed,
};
