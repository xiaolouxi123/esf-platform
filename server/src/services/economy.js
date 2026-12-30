'use strict';

const { q, one } = require('../db');

async function ensureWallet(userId) {
  await q('INSERT IGNORE INTO wallets (user_id) VALUES (?)', [userId]);
}

async function getWallet(userId) {
  await ensureWallet(userId);
  const row = await one(
    'SELECT coins, total_earned, last_earned_at, updated_at FROM wallets WHERE user_id = ? LIMIT 1',
    [userId]
  );
  return {
    coins: Number(row?.coins || 0),
    totalEarned: Number(row?.total_earned || 0),
    lastEarnedAt: row?.last_earned_at || null,
  };
}

/**
 * 心跳时按整分钟结算金币：
 *  - 大厅在线 1 金币/分钟
 *  - 游戏中 2 金币/分钟
 * 最长一次补 5 分钟，避免离线很久后一次爆金币。
 *
 * 客户端四态上报后的计费口径（不多发也不少发，不新增薅金口子）：
 *  - lobby     1 金/分，流水记 online_time
 *  - starting  1 金/分（按大厅算），流水记 online_time
 *  - ingame    2 金/分，流水记 game_time
 *  - connected 2 金/分（视同 ingame），流水记 game_time
 */

/** 游戏中口径：ingame 和 connected 都算在游戏里 */
function isGameState(state) {
  return state === 'ingame' || state === 'connected';
}

async function awardPresenceCoins(userId, state) {
  await ensureWallet(userId);
  const row = await one('SELECT last_earned_at FROM wallets WHERE user_id = ? LIMIT 1', [userId]);

  if (!row?.last_earned_at) {
    await q('UPDATE wallets SET last_earned_at = NOW() WHERE user_id = ?', [userId]);
    return getWallet(userId);
  }

  const last = new Date(row.last_earned_at).getTime();
  const minutes = Math.min(5, Math.floor((Date.now() - last) / 60000));
  if (minutes < 1) return getWallet(userId);

  const inGame = isGameState(state);
  const amount = minutes * (inGame ? 2 : 1);
  const result = await q(
    `UPDATE wallets
        SET coins = coins + ?, total_earned = total_earned + ?, last_earned_at = NOW()
      WHERE user_id = ?
        AND (last_earned_at IS NULL OR last_earned_at <= (NOW() - INTERVAL 60 SECOND))`,
    [amount, amount, userId]
  );

  if (result.affectedRows > 0) {
    await q('INSERT INTO coin_transactions (user_id, amount, reason) VALUES (?, ?, ?)', [
      userId,
      amount,
      inGame ? 'game_time' : 'online_time',
    ]);
  }

  return getWallet(userId);
}

async function recentTransactions(userId, limit = 10) {
  const rows = await q(
    `SELECT amount, reason, created_at
       FROM coin_transactions
      WHERE user_id = ?
      ORDER BY id DESC
      LIMIT ?`,
    [userId, Math.max(1, Math.min(50, limit))]
  );
  return rows.map((row) => ({
    amount: Number(row.amount),
    reason: row.reason,
    createdAt: row.created_at,
  }));
}

module.exports = { ensureWallet, getWallet, awardPresenceCoins, recentTransactions };
