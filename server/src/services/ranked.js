'use strict';

const { q, one, getConnection } = require('../db');
const { getWallet } = require('./economy');
const { bumpRoomState } = require('./roomState');
const {
  platformWaitTimeoutSeconds,
  ingameForfeitSeconds,
  ingameForfeitEnabled,
  ingamePracticeGraceSeconds,
} = require('./matchPolicy');

const MODE_SIZE = { '1v1': 2, '2v2': 4 };
const MODES = Object.keys(MODE_SIZE);
const BET_MIN = 10;
const BET_MAX = 5000;

const RANK_TIERS = [
  { floor: 0, name: '村民' },
  { floor: 250, name: '拳王' },
  { floor: 500, name: '武者' },
  { floor: 750, name: '龟仙弟子' },
  { floor: 1000, name: '龟仙传人' },
  { floor: 1250, name: '超级赛亚人' },
  { floor: 1500, name: '神之境' },
  { floor: 1750, name: '界王神' },
  { floor: 2000, name: '破坏神' },
];

function normalizeMode(mode) {
  const value = mode === undefined || mode === null || mode === '' ? '1v1' : String(mode);
  if (!MODES.includes(value)) throw new Error('排位模式不合法');
  return value;
}

function tierOf(rating) {
  const value = Math.max(0, Number(rating) || 0);
  let name = RANK_TIERS[0].name;
  for (const tier of RANK_TIERS) {
    if (value >= tier.floor) name = tier.name;
  }
  return name;
}

// 拆池后的积分档案只写这张表；旧 ranked_profiles 保持原值，不参与新结算。
async function ensureProfile(userId) {
  await q(
    "INSERT IGNORE INTO ranked_mode_profiles (user_id, mode) VALUES (?, '1v1'), (?, '2v2')",
    [userId, userId]
  );
}

/**
 * 名次统计（A3）。
 *
 * 原来的写法是 `WHERE matches > 0 AND (rating > ? OR (rating = ? AND wins > ?))`：
 * 谓词里没有可直接用的范围，ranked_profiles 又没有二级索引 → 每次全表扫。
 * /api/ranked/state 2.5s 一次，这个 COUNT 每 2.5 秒就全表扫一次。
 *
 * 现在：
 *   1) 谓词改写成等价的范围形式 rating >= ? AND (rating > ? OR wins > ?)
 *      （rating > ? 的进、rating = ? 且 wins > ? 的进、rating < ? 的不进，语义与原来一致）
 *      可以走 (rating, wins) 索引的范围扫描；
 *   2) 再叠一层 5s 短缓存：名次变化频率低（一场排位才动一次），
 *      RANKED_RANK_CACHE_MS=0 可即时关闭。
 */
const rankCache = new Map();

function rankCacheTtlMs() {
  const raw = process.env.RANKED_RANK_CACHE_MS;
  if (raw === undefined || raw === '') return 5000;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return 5000;
  return value;
}

async function rankOf(userId, rating, wins, mode = '1v1') {
  const rankMode = normalizeMode(mode);
  const ttl = rankCacheTtlMs();
  const key = rankMode + '|' + userId + '|' + rating + '|' + wins;
  const now = Date.now();
  if (ttl > 0) {
    const hit = rankCache.get(key);
    if (hit && hit.expiresAt > now) return hit.rank;
  }
  const rankRow = await one(
    "SELECT COUNT(*) AS higher\n       FROM ranked_mode_profiles\n      WHERE mode = ? AND matches > 0 AND rating >= ? AND (rating > ? OR wins > ?)",
    [rankMode, rating, rating, wins]
  );
  const rank = Number(rankRow?.higher || 0) + 1;
  if (ttl > 0) {
    if (rankCache.size > 5000) rankCache.clear();
    rankCache.set(key, { rank, expiresAt: now + ttl });
  }
  return rank;
}

async function getProfiles(userId) {
  await ensureProfile(userId);
  const rows = await q(
    'SELECT mode, rating, wins, losses, matches FROM ranked_mode_profiles WHERE user_id = ?',
    [userId]
  );
  const byMode = new Map(rows.map((row) => [row.mode, row]));
  const wallet = await getWallet(userId);
  const profiles = {};
  for (const mode of MODES) {
    const row = byMode.get(mode) || { rating: 1000, wins: 0, losses: 0, matches: 0 };
    const rating = Number(row.rating);
    const wins = Number(row.wins || 0);
    const losses = Number(row.losses || 0);
    const total = wins + losses;
    const rank = await rankOf(userId, rating, wins, mode);
    profiles[mode] = {
      mode,
      rating,
      tier: tierOf(rating),
      wins,
      losses,
      matches: Number(row.matches || 0),
      winRate: total > 0 ? Math.round((wins / total) * 100) : 0,
      rank: total > 0 ? rank : 0,
      coins: wallet.coins,
    };
  }
  return profiles;
}

async function getProfile(userId, mode = '1v1') {
  const profiles = await getProfiles(userId);
  return profiles[normalizeMode(mode)];
}

function mapPlayerRow(row) {
  return {
    id: Number(row.id),
    username: row.username,
    gameName: row.game_name,
    avatar: row.avatar || '',
    avatarUrl: row.avatar_url || '',
    role: row.role,
    team: row.team,
    slot: Number(row.slot),
    ready: Boolean(row.ready),
    rating: Number(row.rating_before || 1000),
    ratingAfter: row.rating_after === null ? null : Number(row.rating_after),
    afk: Number(row.afk) === 1,
  };
}

/** 历史战绩只需渲染昵称与分数：头像 data URI 会让单场记录膨胀到 17KB，这里丢掉内联头像 */
function slimPlayer(player) {
  const avatarUrl = String(player.avatarUrl || '');
  return avatarUrl.startsWith('data:') ? { ...player, avatarUrl: '' } : player;
}

async function playerRows(matchId) {
  const rows = await q(
    `SELECT p.team, p.slot, p.ready, p.rating_before, p.rating_after, p.afk,
            u.id, u.username, u.game_name, u.avatar, u.avatar_url, u.role
       FROM ranked_match_players p
       JOIN users u ON u.id = p.user_id
      WHERE p.match_id = ?
      ORDER BY p.team ASC, p.slot ASC`,
    [matchId]
  );
  return rows.map(mapPlayerRow);
}

async function getMatch(matchId, userId) {
  const row = await one(
    `SELECT m.*, s.name AS server_name, s.ip, s.port, st.map AS live_map
       FROM ranked_matches m
       JOIN servers s ON s.server_key = m.server_key
       LEFT JOIN server_status st ON st.server_id = s.id
      WHERE m.id = ?
      LIMIT 1`,
    [matchId]
  );
  if (!row) return null;

  const players = await playerRows(matchId);
  const teams = { a: [], b: [] };
  for (const player of players) teams[player.team].push(player);
  const allReady = players.length > 0 && players.every((player) => player.ready);

  const pools = await one(
    `SELECT
       COALESCE(SUM(CASE WHEN team='a' THEN amount ELSE 0 END),0) AS pool_a,
       COALESCE(SUM(CASE WHEN team='b' THEN amount ELSE 0 END),0) AS pool_b,
       COUNT(*) AS bets
     FROM ranked_bets WHERE match_id = ?`,
    [matchId]
  );
  const myBet = userId
    ? await one('SELECT team, amount, settled, payout FROM ranked_bets WHERE match_id = ? AND user_id = ?', [
        matchId,
        userId,
      ])
    : null;
  const spectators = await one('SELECT COUNT(*) AS count FROM ranked_spectators WHERE match_id = ?', [
    matchId,
  ]);

  return {
    id: Number(row.id),
    mode: row.mode,
    status: row.status,
    winner: row.winner || null,
    map: row.live_map || row.map || null,
    server: {
      serverKey: row.server_key,
      name: row.server_name,
      ip: row.ip,
      port: Number(row.port),
      map: row.live_map || row.map || null,
    },
    createdAt: row.created_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    players,
    teams,
    readyCount: players.filter((player) => player.ready).length,
    playerCount: players.length,
    allReady,
    pool: { a: Number(pools?.pool_a || 0), b: Number(pools?.pool_b || 0), total: Number(pools?.pool_a || 0) + Number(pools?.pool_b || 0) },
    betCount: Number(pools?.bets || 0),
    myBet: myBet
      ? { team: myBet.team, amount: Number(myBet.amount), settled: Boolean(myBet.settled), payout: Number(myBet.payout) }
      : null,
    spectatorCount: Number(spectators?.count || 0),
    isParticipant: Boolean(userId && players.some((player) => player.id === Number(userId))),
  };
}

/** 最近 N 场排位结果（历史战绩 / 结算面板用）：两条查询取完，不再每场递归 getMatch */
async function history(userId, limit = 10, mode) {
  const size = Math.min(30, Math.max(1, Number(limit) || 10));
  const filterMode = mode === undefined || mode === null || mode === '' ? null : normalizeMode(mode);
  const rows = await q(
    `SELECT m.id, m.mode, m.server_key, m.winner, m.started_at, m.finished_at,
            COALESCE(st.map, m.map) AS map,
            s.name AS server_name, s.ip, s.port
       FROM ranked_match_players p
       JOIN ranked_matches m ON m.id = p.match_id
       JOIN servers s ON s.server_key = m.server_key
       LEFT JOIN server_status st ON st.server_id = s.id
      WHERE p.user_id = ? AND m.status = 'finished' AND m.winner IS NOT NULL${filterMode ? ' AND m.mode = ?' : ''}
      ORDER BY m.finished_at DESC, m.id DESC
      LIMIT ?`,
    filterMode ? [userId, filterMode, size] : [userId, size]
  );
  if (!rows.length) return [];

  const ids = rows.map((row) => Number(row.id));
  const rowsAll = await q(
    `SELECT p.match_id, p.team, p.slot, p.ready, p.rating_before, p.rating_after, p.afk,
            u.id, u.username, u.game_name, u.avatar, u.avatar_url, u.role
       FROM ranked_match_players p
       JOIN users u ON u.id = p.user_id
      WHERE p.match_id IN (${ids.map(() => '?').join(',')})
      ORDER BY p.team ASC, p.slot ASC`,
    ids
  );
  const byMatch = new Map();
  for (const row of rowsAll) {
    const key = Number(row.match_id);
    const list = byMatch.get(key) || [];
    list.push(slimPlayer(mapPlayerRow(row)));
    byMatch.set(key, list);
  }

  const out = [];
  for (const row of rows) {
    const list = byMatch.get(Number(row.id)) || [];
    const me = list.find((player) => player.id === Number(userId));
    if (!me) continue;
    out.push({
      matchId: Number(row.id),
      mode: row.mode,
      winner: row.winner,
      myTeam: me.team,
      result: me.team === row.winner ? 'win' : 'loss',
      ratingBefore: me.rating,
      ratingAfter: me.ratingAfter,
      ratingDelta: me.ratingAfter === null ? null : me.ratingAfter - me.rating,
      afk: Boolean(me.afk),
      map: row.map || null,
      startedAt: row.started_at || null,
      finishedAt: row.finished_at,
      server: {
        serverKey: row.server_key,
        name: row.server_name,
        ip: row.ip,
        port: Number(row.port),
        map: row.map || null,
      },
      players: list,
      teams: {
        a: list.filter((player) => player.team === 'a'),
        b: list.filter((player) => player.team === 'b'),
      },
    });
  }
  return out;
}

/** 比赛服池：总台数 / 在线 / 空闲，队列页用它解释「为什么还没进比赛」 */
async function matchPoolStatus() {
  const rows = await q(
    `SELECT s.server_key,
            COALESCE(st.online, 0) AS online,
            EXISTS (
              SELECT 1 FROM ranked_matches rm
               WHERE rm.server_key = s.server_key AND rm.status IN ('waiting','live')
            ) AS ranked_busy,
            EXISTS (
              SELECT 1 FROM challenge_rooms cr
               WHERE cr.server_key = s.server_key AND cr.status = 'live'
            ) AS challenge_busy
       FROM servers s
       LEFT JOIN server_status st ON st.server_id = s.id
      WHERE s.enabled = 1 AND s.is_match = 1 AND s.host_type = 'platform'`
  );
  let online = 0;
  let free = 0;
  for (const row of rows) {
    if (Number(row.online)) {
      online += 1;
      if (!Number(row.ranked_busy) && !Number(row.challenge_busy)) free += 1;
    }
  }
  return { total: rows.length, online, free };
}

/** 最近一场结算：直接复用 history 的单条查询，避免每次轮询都重跑一遍 getMatch */
async function getLastResult(userId, mode) {
  const [latest] = await history(userId, 1, mode);
  return latest || null;
}

async function getState(userId, mode = '1v1') {
  const wantedMode = normalizeMode(mode);
  const profiles = await getProfiles(userId);
  const stateFor = (state, activeMode) => ({
    state,
    mode: activeMode,
    profile: profiles[activeMode] || profiles[wantedMode],
    profiles,
  });

  const active = await one(
    `SELECT m.id, m.mode
       FROM ranked_match_players p
       JOIN ranked_matches m ON m.id = p.match_id
      WHERE p.user_id = ? AND m.status IN ('waiting','live')
      ORDER BY m.id DESC LIMIT 1`,
    [userId]
  );
  if (active) {
    const activeMode = normalizeMode(active.mode);
    return { ...stateFor('matched', activeMode), match: await getMatch(active.id, userId) };
  }

  const watching = await one(
    `SELECT s.match_id
       FROM ranked_spectators s
       JOIN ranked_matches m ON m.id = s.match_id
      WHERE s.user_id = ? AND m.status IN ('waiting','live')
      ORDER BY s.match_id DESC LIMIT 1`,
    [userId]
  );
  if (watching) {
    const match = await getMatch(watching.match_id, userId);
    const watchMode = MODES.includes(match?.mode) ? match.mode : wantedMode;
    return { ...stateFor('matched', watchMode), match };
  }

  const queued = await one(
    `SELECT mode, joined_at, TIMESTAMPDIFF(SECOND, joined_at, NOW()) AS elapsed
       FROM ranked_queue
      WHERE user_id = ? AND matched_match_id IS NULL
        AND joined_at > (NOW() - INTERVAL 10 MINUTE)
      LIMIT 1`,
    [userId]
  );
  if (queued) {
    const queuedMode = normalizeMode(queued.mode);
    return {
      ...stateFor('queued', queuedMode),
      queue: { mode: queued.mode, joinedAt: queued.joined_at, elapsed: Number(queued.elapsed || 0) },
      pool: await matchPoolStatus(),
    };
  }

  return {
    ...stateFor('idle', wantedMode),
    lastResult: await getLastResult(userId, wantedMode),
    pool: await matchPoolStatus(),
  };
}

function pickGroup(entries, size, tolerance = 200) {
  if (entries.length < size) return null;
  let best = null;
  let bestSpread = Infinity;
  for (let i = 0; i + size <= entries.length; i++) {
    const group = entries.slice(i, i + size);
    const spread = Number(group[group.length - 1].rating) - Number(group[0].rating);
    if (spread <= tolerance && spread < bestSpread) {
      best = group;
      bestSpread = spread;
    }
  }
  return best;
}

/** 队列触发匹配：锁住队列和服务器，避免并发创建两场比赛 */
async function tryMatch(mode) {
  const size = MODE_SIZE[mode];
  if (!size) return null;

  const conn = await getConnection();
  try {
    await conn.beginTransaction();
    const [entries] = await conn.query(
      `SELECT id, user_id, rating, TIMESTAMPDIFF(SECOND, joined_at, NOW()) AS waited
         FROM ranked_queue
        WHERE mode = ? AND matched_match_id IS NULL
          AND joined_at > (NOW() - INTERVAL 10 MINUTE)
        ORDER BY rating ASC
        FOR UPDATE`,
      [mode]
    );
    const oldest = entries.reduce((max, entry) => Math.max(max, Number(entry.waited || 0)), 0);
    const tolerance = 200 + Math.min(800, Math.floor(oldest / 15) * 50);
    const group = pickGroup(entries, size, tolerance);
    if (!group) {
      await conn.rollback();
      return null;
    }

    const [serverRows] = await conn.query(
      `SELECT s.server_key, s.ip, s.port, st.map
         FROM servers s
         JOIN server_status st ON st.server_id = s.id
        WHERE s.enabled = 1 AND s.is_match = 1 AND st.online = 1
          AND s.host_type = 'platform'
          AND NOT EXISTS (
            SELECT 1 FROM ranked_matches rm
             WHERE rm.server_key = s.server_key
               AND rm.status IN ('waiting','live')
          )
        ORDER BY s.sort ASC, s.id ASC
        LIMIT 1
        FOR UPDATE`
    );
    if (!serverRows[0]) {
      await conn.rollback();
      return null;
    }
    const chosen = serverRows[0];

    const [matchResult] = await conn.query(
      `INSERT INTO ranked_matches (mode, server_key, map, status)
       VALUES (?, ?, ?, 'waiting')`,
      [mode, chosen.server_key, chosen.map || null]
    );
    const matchId = matchResult.insertId;

    const sorted = [...group].sort((a, b) => Number(a.rating) - Number(b.rating));
    for (let i = 0; i < sorted.length; i++) {
      const row = sorted[i];
      const pair = Math.floor(i / 2);
      const team = pair % 2 === 0 ? (i % 2 === 0 ? 'a' : 'b') : i % 2 === 0 ? 'b' : 'a';
      const slot = pair + 1;
      await conn.query(
        `INSERT INTO ranked_match_players
           (match_id, user_id, team, slot, ready, rating_before)
         VALUES (?, ?, ?, ?, 0, ?)`,
        [matchId, row.user_id, team, slot, row.rating]
      );
    }

    const ids = group.map((entry) => entry.id);
    await conn.query(
      `UPDATE ranked_queue SET matched_match_id = ? WHERE id IN (${ids.map(() => '?').join(',')})`,
      [matchId, ...ids]
    );
    await conn.commit();
    return matchId;
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      /* ignore */
    }
    throw err;
  } finally {
    conn.release();
  }
}

async function joinQueue(userId, mode) {
  if (!MODES.includes(mode)) throw new Error('排位模式不合法');
  await ensureProfile(userId);
  const active = await one(
    `SELECT m.id
       FROM ranked_match_players p
       JOIN ranked_matches m ON m.id = p.match_id
      WHERE p.user_id = ? AND m.status IN ('waiting','live')
      LIMIT 1`,
    [userId]
  );
  if (active) throw new Error('你已经在排位比赛中');
  const profile = await one(
    'SELECT rating FROM ranked_mode_profiles WHERE user_id = ? AND mode = ?',
    [userId, mode]
  );
  await q('DELETE FROM ranked_queue WHERE user_id = ?', [userId]);
  await q('INSERT INTO ranked_queue (user_id, mode, rating) VALUES (?, ?, ?)', [
    userId,
    mode,
    Number(profile?.rating || 1000),
  ]);
  await tryMatch(mode);
  return getState(userId, mode);
}

async function leaveQueue(userId, mode) {
  const queued = await one(
    'SELECT mode FROM ranked_queue WHERE user_id = ? AND matched_match_id IS NULL LIMIT 1',
    [userId]
  );
  await q('DELETE FROM ranked_queue WHERE user_id = ? AND matched_match_id IS NULL', [userId]);
  return getState(userId, queued?.mode || mode || '1v1');
}

async function setReady(userId) {
  const active = await one(
    `SELECT p.match_id, m.status, m.mode
       FROM ranked_match_players p
       JOIN ranked_matches m ON m.id = p.match_id
      WHERE p.user_id = ? AND m.status IN ('waiting','live')
      ORDER BY m.id DESC LIMIT 1`,
    [userId]
  );
  if (!active) throw new Error('你不在排位比赛中');
  await q('UPDATE ranked_match_players SET ready = 1 WHERE match_id = ? AND user_id = ?', [
    active.match_id,
    userId,
  ]);

  const counts = await one(
    `SELECT COUNT(*) AS total, SUM(ready = 1) AS ready
       FROM ranked_match_players WHERE match_id = ?`,
    [active.match_id]
  );
  if (Number(counts?.total) > 0 && Number(counts.total) === Number(counts.ready)) {
    await q(
      `UPDATE ranked_matches SET status = 'live', started_at = COALESCE(started_at, NOW())
        WHERE id = ? AND status = 'waiting'`,
      [active.match_id]
    );
  }
  return getState(userId, active.mode);
}

async function placeBet(userId, matchId, team, amount) {
  if (!['a', 'b'].includes(team)) throw new Error('请选择竞猜阵营');
  const value = Number(amount);
  if (!Number.isInteger(value) || value < BET_MIN || value > BET_MAX) {
    throw new Error(`竞猜金额需在 ${BET_MIN}-${BET_MAX} 金币之间`);
  }

  const match = await one('SELECT id, status, mode FROM ranked_matches WHERE id = ?', [matchId]);
  if (!match) throw new Error('比赛不存在');
  if (match.status !== 'waiting') throw new Error('比赛已开始，停止下注');

  const participant = await one(
    'SELECT 1 AS ok FROM ranked_match_players WHERE match_id = ? AND user_id = ?',
    [matchId, userId]
  );
  if (participant) throw new Error('参赛玩家不能竞猜自己的比赛');

  const existing = await one('SELECT id FROM ranked_bets WHERE match_id = ? AND user_id = ?', [
    matchId,
    userId,
  ]);
  if (existing) throw new Error('本场已经下过注');

  const conn = await getConnection();
  try {
    await conn.beginTransaction();
    const [deduct] = await conn.query(
      'UPDATE wallets SET coins = coins - ? WHERE user_id = ? AND coins >= ?',
      [value, userId, value]
    );
    if (deduct.affectedRows === 0) {
      await conn.rollback();
      throw new Error('金币不足');
    }
    await conn.query(
      'INSERT INTO ranked_bets (match_id, user_id, team, amount) VALUES (?, ?, ?, ?)',
      [matchId, userId, team, value]
    );
    await conn.query(
      'INSERT INTO coin_transactions (user_id, amount, reason) VALUES (?, ?, ?)',
      [userId, -value, 'ranked_bet']
    );
    await conn.commit();
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      /* ignore */
    }
    throw err;
  } finally {
    conn.release();
  }

  return getState(userId, match.mode || '1v1');
}

async function cancelMatch(userId) {
  const active = await one(
    `SELECT p.match_id, p.team, m.status, m.mode
       FROM ranked_match_players p
       JOIN ranked_matches m ON m.id = p.match_id
      WHERE p.user_id = ? AND m.status IN ('waiting', 'live')
      ORDER BY m.id DESC LIMIT 1`,
    [userId]
  );
  if (!active) throw new Error('没有可取消的排位对局');

  // live 中退出：按弃权处理，判对手获胜并立即写回段位，避免客户端的
  // “对局已找到”状态永远清不掉。等待中的对局仍然整场取消并退竞猜。
  if (active.status === 'live') {
    const winner = active.team === 'a' ? 'b' : 'a';
    const conn = await getConnection();
    try {
      await conn.beginTransaction();
      const [[match]] = await conn.query(
        'SELECT status FROM ranked_matches WHERE id = ? FOR UPDATE',
        [active.match_id]
      );
      if (match && match.status === 'live') {
        await conn.query(
          'UPDATE ranked_match_players SET afk = 1 WHERE match_id = ? AND user_id = ?',
          [active.match_id, userId]
        );
        await conn.query('CALL settle_ranked_match(?, ?)', [active.match_id, winner]);
      }
      const [players] = await conn.query(
        'SELECT user_id FROM ranked_match_players WHERE match_id = ?',
        [active.match_id]
      );
      if (players.length > 0) {
        await conn.query(
          `DELETE FROM ranked_queue WHERE user_id IN (${players.map(() => '?').join(',')})`,
          players.map((player) => player.user_id)
        );
      }
      await conn.commit();
    } catch (err) {
      try {
        await conn.rollback();
      } catch {
        /* ignore */
      }
      throw err;
    } finally {
      conn.release();
    }
    return getState(userId, active.mode);
  }

  const conn = await getConnection();
  try {
    await conn.beginTransaction();
    await conn.query("UPDATE ranked_matches SET status='cancelled', finished_at=NOW() WHERE id=?", [
      active.match_id,
    ]);
    const [bets] = await conn.query(
      'SELECT id, user_id, amount FROM ranked_bets WHERE match_id = ? AND settled = 0',
      [active.match_id]
    );
    for (const bet of bets) {
      await conn.query('UPDATE wallets SET coins = coins + ? WHERE user_id = ?', [
        Number(bet.amount),
        bet.user_id,
      ]);
      await conn.query('UPDATE ranked_bets SET settled = 1, payout = ? WHERE id = ?', [
        Number(bet.amount),
        bet.id,
      ]);
      await conn.query(
        'INSERT INTO coin_transactions (user_id, amount, reason) VALUES (?, ?, ?)',
        [bet.user_id, Number(bet.amount), 'ranked_refund']
      );
    }
    const [players] = await conn.query(
      'SELECT user_id FROM ranked_match_players WHERE match_id = ?',
      [active.match_id]
    );
    if (players.length > 0) {
      await conn.query(
        `DELETE FROM ranked_queue WHERE user_id IN (${players.map(() => '?').join(',')})`,
        players.map((player) => player.user_id)
      );
    }
    await conn.commit();
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      /* ignore */
    }
    throw err;
  } finally {
    conn.release();
  }

  return getState(userId, active.mode);
}

async function spectate(userId, matchId) {  const match = await one("SELECT id FROM ranked_matches WHERE id = ? AND status IN ('waiting','live')", [
    matchId,
  ]);
  if (!match) throw new Error('比赛不存在或已结束');
  await q('INSERT IGNORE INTO ranked_spectators (match_id, user_id) VALUES (?, ?)', [matchId, userId]);
  return getMatch(matchId, userId);
}

async function finishMatch(matchId, winner) {
  if (!['a', 'b'].includes(winner)) throw new Error('获胜方不合法');
  const conn = await getConnection();
  try {
    await conn.beginTransaction();
    const [[match]] = await conn.query(
      'SELECT id, status FROM ranked_matches WHERE id = ? FOR UPDATE',
      [matchId]
    );
    if (!match || !['waiting', 'live'].includes(match.status)) {
      await conn.rollback();
      throw new Error('比赛不存在或已结束');
    }
    // 结算数学只有一个权威实现：数据库里的 settle_ranked_match。
    // 管理员手动结算与插件结算从此同口径（动态 Elo、24h 重复对手惩罚、AFK 规则），
    // 过程定义在 sql/procedures/settle_ranked_match.sql，每次 migrate 重建。
    await conn.query('CALL settle_ranked_match(?, ?)', [matchId, winner]);
    await conn.commit();
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      /* ignore */
    }
    throw err;
  } finally {
    conn.release();
  }

  return getMatch(matchId, null);
}

async function settleFromClient(matchId, winner, players, callerId) {
  if (!['a', 'b'].includes(winner)) throw new Error('获胜方不合法');
  const conn = await getConnection();
  try {
    await conn.beginTransaction();
    const [[match]] = await conn.query(
      "SELECT id, status FROM ranked_matches WHERE id = ? FOR UPDATE",
      [matchId]
    );
    if (!match) {
      await conn.rollback();
      throw new Error('比赛不存在');
    }
    // 先校验参赛者身份，再做幂等短路：否则任何登录用户都能借「已结算」分支拿到比赛详情
    const [[mine]] = await conn.query(
      'SELECT 1 AS ok FROM ranked_match_players WHERE match_id = ? AND user_id = ? LIMIT 1',
      [matchId, callerId]
    );
    if (!mine) {
      await conn.rollback();
      throw new Error('只有参赛玩家可以补交结算');
    }
    if (!['waiting', 'live'].includes(match.status)) {
      await conn.rollback();
      return { alreadySettled: true, match: await getMatch(matchId, callerId) };
    }
    if (Array.isArray(players)) {
      const ids = players.map((p) => Number(p?.userId)).filter((n) => Number.isInteger(n) && n > 0);
      if (ids.length) {
        const [valid] = await conn.query(
          `SELECT user_id FROM ranked_match_players WHERE match_id = ? AND user_id IN (${ids.map(() => '?').join(',')})`,
          [matchId, ...ids]
        );
        const validIds = new Set(valid.map((r) => Number(r.user_id)));
        for (const p of players) {
          const uid = Number(p?.userId);
          if (!validIds.has(uid)) continue;
          await conn.query(
            'UPDATE ranked_match_players SET afk = ? WHERE match_id = ? AND user_id = ?',
            [p?.afk ? 1 : 0, matchId, uid]
          );
        }
      }
    }
    await conn.query('CALL settle_ranked_match(?, ?)', [matchId, winner]);
    await conn.commit();
    return { alreadySettled: false, match: await getMatch(matchId, null) };
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      /* ignore */
    }
    throw err;
  } finally {
    conn.release();
  }
}

async function leaderboard(limit = 20, mode = '1v1') {
  const rankMode = normalizeMode(mode);
  const rows = await q(
    `SELECT p.rating, p.wins, p.losses, p.matches,
            u.id, u.username, u.game_name, u.avatar, u.avatar_url, u.role
       FROM ranked_mode_profiles p
       JOIN users u ON u.id = p.user_id
      WHERE p.mode = ? AND u.status = 'active' AND p.matches > 0
      ORDER BY p.rating DESC, p.wins DESC
      LIMIT ?`,
    [rankMode, Math.max(1, Math.min(50, Number(limit) || 20))]
  );
  return rows.map((row, index) => ({
    position: index + 1,
    id: Number(row.id),
    username: row.username,
    gameName: row.game_name,
    avatar: row.avatar || '',
    avatarUrl: row.avatar_url || '',
    role: row.role,
    rating: Number(row.rating),
    tier: tierOf(Number(row.rating)),
    wins: Number(row.wins || 0),
    losses: Number(row.losses || 0),
    matches: Number(row.matches || 0),
    winRate:
      Number(row.wins) + Number(row.losses) > 0
        ? Math.round((Number(row.wins) / (Number(row.wins) + Number(row.losses))) * 100)
        : 0,
  }));
}

/**
 * 一次取回多场比赛的选手行（A1）。
 *
 * 原来 activeMatchesByServer 是「每场比赛跑一次 playerRows」，
 * 4 台服各一场对局就是 1 + 4 条查询；这里改成一条 IN 查询取回所有局的选手。
 */
async function playerRowsByMatch(matchIds) {
  const map = new Map();
  const ids = (matchIds || []).map(Number).filter(Boolean);
  if (!ids.length) return map;
  const rows = await q(
    `SELECT p.match_id, p.team, p.slot, p.ready, p.rating_before, p.rating_after, p.afk,
            u.id, u.username, u.game_name, u.avatar, u.avatar_url, u.role
       FROM ranked_match_players p
       JOIN users u ON u.id = p.user_id
      WHERE p.match_id IN (?)
      ORDER BY p.match_id ASC, p.team ASC, p.slot ASC`,
    [ids]
  );
  for (const row of rows) {
    const matchId = Number(row.match_id);
    if (!map.has(matchId)) map.set(matchId, []);
    map.get(matchId).push(mapPlayerRow(row));
  }
  return map;
}

/** 有效排位局（match_type='queue'）：排除擂台局、过期 waiting 与无选手的空行 */
function validRankedMatchWhere(alias = 'm') {
  return `${alias}.match_type = 'queue'
        AND (
          ${alias}.status = 'live'
          OR (${alias}.status = 'waiting'
              AND ${alias}.created_at > DATE_SUB(NOW(), INTERVAL ? SECOND))
        )
        AND EXISTS (SELECT 1 FROM ranked_match_players p WHERE p.match_id = ${alias}.id)`;
}

/** 服务器列表用：server_key -> 当前排位比赛摘要（只含真实排位队列局，不含擂台） */
async function activeMatchesByServer() {
  const waitSec = platformWaitTimeoutSeconds();
  const rows = await q(
    `SELECT m.id, m.mode, m.status, m.server_key, m.created_at,
            s.name AS server_name, s.ip, s.port, st.map AS live_map
       FROM ranked_matches m
       JOIN servers s ON s.server_key = m.server_key
       LEFT JOIN server_status st ON st.server_id = s.id
      WHERE ${validRankedMatchWhere('m')}
      ORDER BY m.id DESC`,
    [waitSec]
  );
  // 每台服只取最新的一局（ORDER BY m.id DESC 后先遇到的即最新）
  const targets = [];
  const seen = new Set();
  for (const row of rows) {
    if (seen.has(row.server_key)) continue;
    seen.add(row.server_key);
    targets.push(row);
  }
  // 所有局的选手一次取回，不再每局一条查询
  const playersByMatch = await playerRowsByMatch(targets.map((row) => Number(row.id)));

  const map = new Map();
  for (const row of targets) {
    const players = playersByMatch.get(Number(row.id)) || [];
    map.set(row.server_key, {
      id: Number(row.id),
      mode: row.mode,
      status: row.status,
      map: row.live_map || null,
      players,
      teams: {
        a: players.filter((player) => player.team === 'a'),
        b: players.filter((player) => player.team === 'b'),
      },
      readyCount: players.filter((player) => player.ready).length,
      playerCount: players.length,
      createdAt: row.created_at,
    });
  }
  return map;
}

async function canEnterServer(userId, serverKey) {
  const waitSec = platformWaitTimeoutSeconds();
  const active = await one(
    `SELECT m.id FROM ranked_matches m
      WHERE m.server_key = ? AND ${validRankedMatchWhere('m')}
      ORDER BY m.id DESC LIMIT 1`,
    [serverKey, waitSec]
  );
  if (!active) return { allowed: true };
  const player = await one(
    'SELECT 1 AS ok FROM ranked_match_players WHERE match_id = ? AND user_id = ?',
    [active.id, userId]
  );
  return { allowed: Boolean(player), matchId: Number(active.id) };
}

/**
 * 平台侧等待 1 分钟回收（queue 排位等待局）：
 * waiting 超过阈值仍未全员准备/开赛 → cancelled，退未结算竞猜、清理对应 ranked_queue。
 */
async function expireStaleRankedMatches(options = {}) {
  const waitSec = normalizeWaitSeconds(options.waitTimeoutSec);
  const scopeKey = options.serverKey ? String(options.serverKey) : null;
  const conn = await getConnection();
  let cancelledMatches = 0;
  try {
    await conn.beginTransaction();
    const staleParams = [waitSec];
    let staleScope = '';
    if (scopeKey) {
      staleScope = ' AND m.server_key = ?';
      staleParams.push(scopeKey);
    }
    const [stale] = await conn.query(
      `SELECT m.id
         FROM ranked_matches m
        WHERE m.match_type = 'queue'
          AND m.status = 'waiting'
          AND (
            m.created_at < DATE_SUB(NOW(), INTERVAL ? SECOND)
            OR NOT EXISTS (SELECT 1 FROM ranked_match_players p WHERE p.match_id = m.id)
          )${staleScope}
        ORDER BY m.id
        FOR UPDATE`,
      staleParams
    );
    for (const row of stale) {
      const matchId = Number(row.id);
      const [upd] = await conn.query(
        "UPDATE ranked_matches SET status = 'cancelled', finished_at = NOW() WHERE id = ? AND status = 'waiting'",
        [matchId]
      );
      if (!upd.affectedRows) continue;
      cancelledMatches += 1;

      // 与 cancelMatch 的 waiting 分支同口径：退还竞猜金币
      const [bets] = await conn.query(
        'SELECT id, user_id, amount FROM ranked_bets WHERE match_id = ? AND settled = 0',
        [matchId]
      );
      for (const bet of bets) {
        await conn.query('UPDATE wallets SET coins = coins + ? WHERE user_id = ?', [
          Number(bet.amount),
          bet.user_id,
        ]);
        await conn.query('UPDATE ranked_bets SET settled = 1, payout = ? WHERE id = ?', [
          Number(bet.amount),
          bet.id,
        ]);
        await conn.query(
          'INSERT INTO coin_transactions (user_id, amount, reason) VALUES (?, ?, ?)',
          [bet.user_id, Number(bet.amount), 'ranked_refund']
        );
      }

      const [players] = await conn.query(
        'SELECT user_id FROM ranked_match_players WHERE match_id = ?',
        [matchId]
      );
      if (players.length > 0) {
        await conn.query(
          `DELETE FROM ranked_queue WHERE user_id IN (${players.map(() => '?').join(',')})`,
          players.map((player) => player.user_id)
        );
      }
    }
    await conn.commit();
  } catch (err) {
    try { await conn.rollback(); } catch { /* ignore */ }
    throw err;
  } finally {
    conn.release();
  }
  if (cancelledMatches) bumpRoomState();
  return { cancelledMatches, waitTimeoutSec: waitSec };
}

function normalizeWaitSeconds(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : platformWaitTimeoutSeconds();
}

/**
 * 进游戏后 3 分钟未进入比赛状态 → 视为弃权并结束比赛（2026-12-21 用户拍板）。
 *
 * 关键约束：
 *  - 默认关闭（INGAME_FORFEIT_ENABLED=0）；
 *  - 即使打开，没有接入插件信号提供器（options.signalProvider）时直接跳过；
 *    绝不根据 A2S 人数 / server_status / 单纯超时单方面把正常对局判弃权；
 *  - 计时起点必须晚于插件练习窗口：以插件上报的 practiceEndedAtMs（练习窗口结束、
 *    进入比赛状态窗口开始）为起点；收到 matchStartedAtMs 则整场不再触发；
 *  - 只有同时满足「已收到 practiceEndedAtMs」「未收到 matchStartedAtMs」「超时
 *    grace + forfeit 秒」「插件确认 forfeitedUserIds 未进入比赛状态」才结算。
 *
 * signalProvider 是将来接入插件信号的适配层，字段名由协调侧统一后对接
 * （不在平台库里猜字段）：
 *   async collectLiveSignals({ matchIds, nowMs }) ->
 *     [{ matchId, practiceEndedAtMs, matchStartedAtMs, forfeitedUserIds }]
 */
async function expireStaleLiveMatches(options = {}) {
  const enabled = options.enabled !== undefined ? Boolean(options.enabled) : ingameForfeitEnabled();
  if (!enabled) return { skipped: true, reason: 'disabled', settled: 0, cancelled: 0 };
  const provider = options.signalProvider;
  if (!provider || typeof provider.collectLiveSignals !== 'function') {
    return { skipped: true, reason: 'plugin_signal_not_connected', settled: 0, cancelled: 0 };
  }
  const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
  const forfeitSec = Number.isFinite(Number(options.forfeitSec)) && Number(options.forfeitSec) > 0
    ? Math.floor(Number(options.forfeitSec))
    : ingameForfeitSeconds();
  const graceSec = Number.isFinite(Number(options.practiceGraceSec)) && Number(options.practiceGraceSec) >= 0
    ? Math.floor(Number(options.practiceGraceSec))
    : ingamePracticeGraceSeconds();
  const minWaitMs = (forfeitSec + graceSec) * 1000;

  const scopeKey = options.serverKey ? String(options.serverKey) : null;
  const liveRows = scopeKey
    ? await q("SELECT id FROM ranked_matches WHERE status = 'live' AND server_key = ?", [scopeKey])
    : await q("SELECT id FROM ranked_matches WHERE status = 'live'");
  if (!liveRows.length) return { skipped: false, settled: 0, cancelled: 0, checked: 0 };
  const liveIds = new Set(liveRows.map((row) => Number(row.id)));
  const signals = await provider.collectLiveSignals({
    matchIds: Array.from(liveIds),
    nowMs,
    forfeitSec,
    graceSec,
  });

  let settled = 0;
  let cancelled = 0;
  for (const signal of Array.isArray(signals) ? signals : []) {
    const matchId = Number(signal?.matchId);
    if (!liveIds.has(matchId)) continue;
    if (signal.matchStartedAtMs) continue;
    const practiceEndedAtMs = Number(signal.practiceEndedAtMs);
    if (!Number.isFinite(practiceEndedAtMs)) continue;
    if (nowMs - practiceEndedAtMs < minWaitMs) continue;
    const forfeited = Array.from(
      new Set(
        (Array.isArray(signal.forfeitedUserIds) ? signal.forfeitedUserIds : [])
          .map(Number)
          .filter((id) => Number.isInteger(id) && id > 0)
      )
    );
    if (!forfeited.length) continue;

    const conn = await getConnection();
    try {
      await conn.beginTransaction();
      const [[match]] = await conn.query(
        'SELECT id, status FROM ranked_matches WHERE id = ? FOR UPDATE',
        [matchId]
      );
      if (!match || match.status !== 'live') {
        await conn.rollback();
        continue;
      }
      const [players] = await conn.query(
        'SELECT user_id, team FROM ranked_match_players WHERE match_id = ?',
        [matchId]
      );
      const validForfeit = new Set(
        forfeited.filter((uid) => players.some((p) => Number(p.user_id) === uid))
      );
      if (!validForfeit.size) {
        await conn.rollback();
        continue;
      }
      const remainingA = players.some((p) => p.team === 'a' && !validForfeit.has(Number(p.user_id)));
      const remainingB = players.some((p) => p.team === 'b' && !validForfeit.has(Number(p.user_id)));
      if (!remainingA && !remainingB) {
        await conn.query(
          "UPDATE ranked_matches SET status = 'cancelled', finished_at = NOW() WHERE id = ? AND status = 'live'",
          [matchId]
        );
        cancelled += 1;
      } else if (!remainingA || !remainingB) {
        const winner = remainingA ? 'a' : 'b';
        for (const uid of validForfeit) {
          await conn.query(
            'UPDATE ranked_match_players SET afk = 1 WHERE match_id = ? AND user_id = ?',
            [matchId, uid]
          );
        }
        await conn.query('CALL settle_ranked_match(?, ?)', [matchId, winner]);
        settled += 1;
      } else {
        // 双方仍有人在：平台不替插件做部分判负（插件另有 1 分钟未复活/AFK 规则）
        await conn.rollback();
        continue;
      }
      await conn.commit();
    } catch (err) {
      try { await conn.rollback(); } catch { /* ignore */ }
      throw err;
    } finally {
      conn.release();
    }
  }
  if (settled || cancelled) bumpRoomState();
  return { skipped: false, settled, cancelled, checked: liveRows.length };
}

module.exports = {
  MODES,
  BET_MIN,
  BET_MAX,
  tierOf,
  getProfile,
  getState,
  history,
  joinQueue,
  leaveQueue,
  cancelMatch,
  setReady,
  placeBet,
  spectate,
  finishMatch,
  settleFromClient,
  leaderboard,
  activeMatchesByServer,
  canEnterServer,
  getMatch,
  expireStaleRankedMatches,
  expireStaleLiveMatches,
};
