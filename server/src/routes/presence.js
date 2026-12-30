'use strict';

/**
 * presence 四态上报（服务端第一步：收 4 个值，只落 2 个值）。
 *
 * 客户端已升级成四态：
 *   lobby     在大厅 / 没有游戏进程 / 启动失败
 *   starting  已签票、已 spawn 游戏进程，但还没确认启动参数真的送到了真进程
 *   ingame    真进程在跑且启动参数已投递，但还没确认连进票指定的房间
 *   connected 已确认连进票指定的房间
 *
 * 旧语义只有 lobby / ingame 两态，而且把「进程在跑」直接当成「已进服」上报和显示 —— 那是谎报，这轮要修掉。
 *
 * 为什么这轮收 4 个值却只落 2 个值：
 *   presence.state 是 ENUM('lobby','ingame')，改列要迁移、要和其它改动对齐，
 *   用户已拍板「presence 的 ENUM 列变更先不改」，所以本轮先不动列。
 *   落库前统一归一化：starting → lobby，connected → ingame，lobby / ingame 原样存。
 *   归一化只发生在写库这一刻，HTTP 回包里的 data.state 仍然是客户端上报的原始值，
 *   客户端据此知道自己的真实状态（别的客户端看到的名册暂时仍是两态）。
 *
 * 下一步改列后怎么自动生效：
 *   归一化只压 value、不压列。等 presence.state 改成
 *   ENUM('lobby','starting','ingame','connected') 之后，把 normalizeState 换成直写即可，
 *   新三态就会原样入库，不需要再动接口形状。
 *   在线列表的排序这轮已经提前写成 ORDER BY (p.state IN ('ingame','connected')) DESC，
 *   列一改，connected 的玩家自动排到前面，这段 SQL 不用再改。
 */

const express = require('express');
const { z } = require('zod');

const { q } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { presenceLimiter } = require('../middleware/rateLimit');
const { awardPresenceCoins } = require('../services/economy');

const router = express.Router();

const ONLINE_WINDOW_SECONDS = 75;

const pingSchema = z.object({
  // 四态收单；落库前由 normalizeState 压回旧两态（见文件头说明）。
  state: z.enum(['lobby', 'starting', 'ingame', 'connected']).default('lobby'),
  serverKey: z.string().trim().max(32).optional(),
  // 旧客户端不带这个字段：保留数据库里已存的值，不要被旧心跳冲回 online。
  presenceMode: z.enum(['online', 'focus', 'dnd']).optional(),
});

/**
 * 上报的 state → 落库的 state。
 *
 * presence.state 目前是 ENUM('lobby','ingame')，所以新三态必须压回旧两态：
 *   starting  → lobby   （还没确认连进房间，不能当成在游戏中）
 *   connected → ingame  （已确认连进房间，旧列里最接近的就是 ingame）
 *   lobby / ingame 原样
 *
 * 改列之后（第二步）把这层换成直写，新三态就原样入库。
 */
function normalizeState(state) {
  if (state === 'starting') return 'lobby';
  if (state === 'connected') return 'ingame';
  return state;
}

/** 心跳：客户端每 20 秒调一次，带上当前状态（大厅 / 游戏中） */
router.post('/presence', requireAuth, presenceLimiter, async (req, res, next) => {
  try {
    const body = pingSchema.parse(req.body || {});
    const presenceMode = body.presenceMode ?? null;
    // 落库用归一化后的值；回包给客户端它自己上报的原值。
    const storedState = normalizeState(body.state);

    await q(
      `INSERT INTO presence (user_id, state, server_key, presence_mode)
       VALUES (?, ?, ?, COALESCE(?, 'online'))
       ON DUPLICATE KEY UPDATE
         state = VALUES(state),
         server_key = VALUES(server_key),
         presence_mode = IF(? IS NULL, presence_mode, VALUES(presence_mode)),
         updated_at = NOW()`,
      [req.user.id, storedState, body.serverKey || null, presenceMode, presenceMode]
    );

    const wallet = await awardPresenceCoins(req.user.id, body.state);

    // data.state 回客户端上报的原始值（starting / connected 不做归一化），
    // 客户端据此知道自己的真实状态。
    res.json({ ok: true, data: { state: body.state, serverKey: body.serverKey || null, presenceMode: presenceMode || undefined, wallet } });
  } catch (err) {
    next(err);
  }
});

/** 在线列表：75 秒内有心跳的账号 */
router.get('/presence', requireAuth, presenceLimiter, async (req, res, next) => {
  try {
    const rows = await q(
      `SELECT u.id, u.username, u.game_name, u.avatar, u.avatar_url, u.title_id, u.role,
              u.combat_level, u.status_text, p.state, p.server_key, p.presence_mode, p.updated_at,
              s.name AS server_name, st.map AS server_map
         FROM presence p
         JOIN users u ON u.id = p.user_id
         LEFT JOIN servers s ON s.server_key = p.server_key
         LEFT JOIN server_status st ON st.server_id = s.id
        WHERE p.updated_at > (NOW() - INTERVAL ? SECOND)
          AND u.status = 'active'
        ORDER BY (p.state IN ('ingame','connected')) DESC, p.updated_at DESC
        LIMIT 50`,
      [ONLINE_WINDOW_SECONDS]
    );

    res.json({
      ok: true,
      data: {
        online: rows.map((row) => ({
          id: Number(row.id),
          username: row.username,
          gameName: row.game_name,
          avatar: row.avatar || '',
          avatarUrl: row.avatar_url || '',
          titleId: row.title_id ? Number(row.title_id) : null,
          combatLevel: Number(row.combat_level || 0),
          role: row.role,
          state: row.state,
          statusText: row.status_text || '',
          serverKey: row.server_key || null,
          serverName: row.server_name || null,
          serverMap: row.server_map || null,
          presenceMode: row.presence_mode || 'online',
          updatedAt: row.updated_at,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
