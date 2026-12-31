'use strict';

/**
 * 平台级运营设置（公告 / 维护模式）。
 *
 * 存在 platform_settings 表里，管理员改完立即生效，不用改 .env 重启后端。
 * 表里读不到时回落到 env，保证老部署不会白屏。
 *
 * 公告与维护模式每次改动都会往 notice_history 追加一条快照，
 * 用来在管理台看历史、回滚到某一版。
 */

const { q, one } = require('../db');
const env = require('../env');
const { badRequest, notFound } = require('../lib/errors');

const DEFAULTS = {
  notice: '',
  maintenance: false,
  maintenanceText: '平台维护中，请稍后再试',
  inviteRequired: false,
};

async function getPlatformSettings() {
  try {
    const rows = await q('SELECT setting_key, setting_value, updated_at FROM platform_settings');
    const map = Object.fromEntries(rows.map((row) => [row.setting_key, row.setting_value]));
    const updatedAt = Object.fromEntries(rows.map((row) => [row.setting_key, row.updated_at]));
    // 公告来源：库里管理员写的算 admin；库里没有这一行才回落 env（env）；管理员主动清空（空串）保持为空、来源 none。
    const hasDbRow = map.notice !== undefined && map.notice !== null;
    const adminNotice = hasDbRow ? String(map.notice) : '';
    const noticeSource = adminNotice ? 'admin' : !hasDbRow && env.notice ? 'env' : 'none';
    return {
      notice: hasDbRow ? adminNotice : env.notice ?? DEFAULTS.notice,
      noticeSource,
      noticeUpdatedAt: noticeSource === 'admin' ? updatedAt.notice || null : null,
      maintenance: String(map.maintenance ?? '') === '1' || Boolean(env.maintenance),
      maintenanceText: map.maintenance_text || DEFAULTS.maintenanceText,
      latestVersion: map.release_latest_version || env.latestVersion,
      releaseNotes: map.release_notes || env.releaseNotes,
      downloadUrl: map.release_download_url || env.downloadUrl,
      inviteRequired: String(map.invite_required ?? '') === '1',
    };
  } catch {
    return {
      notice: env.notice || DEFAULTS.notice,
      noticeSource: env.notice ? 'env' : 'none',
      noticeUpdatedAt: null,
      maintenance: Boolean(env.maintenance),
      maintenanceText: DEFAULTS.maintenanceText,
      latestVersion: env.latestVersion,
      releaseNotes: env.releaseNotes,
      downloadUrl: env.downloadUrl,
      inviteRequired: false,
    };
  }
}

/**
 * @param {object} patch
 * @param {object} [options]
 * @param {object} [options.actor]  操作人（写公告历史用）
 * @param {string} [options.note]   这次改动的备注
 * @param {object} [options.conn]   事务连接：传了就和调用方在同一个事务里写
 */
async function updatePlatformSettings(patch, { actor = null, note = null, conn = null } = {}) {
  const run = conn ? (sql, params) => conn.query(sql, params) : (sql, params) => q(sql, params);
  const entries = [];

  if (patch.notice !== undefined) entries.push(['notice', String(patch.notice)]);
  if (patch.maintenance !== undefined) entries.push(['maintenance', patch.maintenance ? '1' : '0']);
  if (patch.maintenanceText !== undefined) {
    entries.push(['maintenance_text', String(patch.maintenanceText)]);
  }
  if (patch.latestVersion !== undefined) {
    entries.push(['release_latest_version', String(patch.latestVersion)]);
  }
  if (patch.releaseNotes !== undefined) {
    entries.push(['release_notes', String(patch.releaseNotes)]);
  }
  if (patch.downloadUrl !== undefined) {
    entries.push(['release_download_url', String(patch.downloadUrl)]);
  }
  if (patch.inviteRequired !== undefined) {
    entries.push(['invite_required', patch.inviteRequired ? '1' : '0']);
  }

  for (const [key, value] of entries) {
    await run(
      `INSERT INTO platform_settings (setting_key, setting_value) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
      [key, value]
    );
  }

  const touchesNotice =
    patch.notice !== undefined || patch.maintenance !== undefined || patch.maintenanceText !== undefined;
  if (touchesNotice) {
    const current = await getPlatformSettings();
    await recordNoticeHistory({
      notice: current.notice,
      maintenance: current.maintenance,
      maintenanceText: current.maintenanceText,
      note,
      actor,
    });
  }

  return getPlatformSettings();
}

function publicNotice(row) {
  return {
    id: Number(row.id),
    notice: row.notice || '',
    maintenance: Boolean(Number(row.maintenance)),
    maintenanceText: row.maintenance_text || '',
    note: row.note || null,
    actorId: row.actor_id ? Number(row.actor_id) : null,
    actorName: row.actor_name || null,
    createdAt: row.created_at,
  };
}

async function recordNoticeHistory({ notice, maintenance, maintenanceText, note, actor }) {
  try {
    await q(
      `INSERT INTO notice_history (notice, maintenance, maintenance_text, note, actor_id, actor_name)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        String(notice || ''),
        maintenance ? 1 : 0,
        String(maintenanceText || ''),
        note ? String(note).slice(0, 200) : null,
        actor ? actor.id : null,
        actor ? actor.username : null,
      ]
    );
  } catch (err) {
    // 历史表还没建（老部署）时不能挡住改公告
    console.warn('[platform] 公告历史写入失败:', err.message);
  }
}

async function listNoticeHistory({ limit, offset } = {}) {
  const size = Math.min(100, Math.max(1, Number(limit) || 20));
  const start = Math.max(0, Number(offset) || 0);
  const rows = await q('SELECT * FROM notice_history ORDER BY id DESC LIMIT ? OFFSET ?', [size, start]);
  const total = await one('SELECT COUNT(*) AS c FROM notice_history');
  const current = await getPlatformSettings();
  return {
    notices: rows.map(publicNotice),
    total: Number(total.c || 0),
    limit: size,
    offset: start,
    current: {
      notice: current.notice,
      noticeSource: current.noticeSource,
      noticeUpdatedAt: current.noticeUpdatedAt,
      maintenance: current.maintenance,
      maintenanceText: current.maintenanceText,
    },
  };
}

/** 回滚到某一版公告：把那一版写回当前设置，并追加一条新的历史 */
async function restoreNotice(id, { actor, note }) {
  const historyId = Number(id);
  if (!Number.isInteger(historyId) || historyId <= 0) throw badRequest('记录 id 不合法');
  const row = await one('SELECT * FROM notice_history WHERE id = ? LIMIT 1', [historyId]);
  if (!row) throw notFound('这版公告不存在');

  return updatePlatformSettings(
    {
      notice: row.notice || '',
      maintenance: Boolean(Number(row.maintenance)),
      maintenanceText: row.maintenance_text || DEFAULTS.maintenanceText,
    },
    { actor, note: note || `回滚到 #${historyId}` }
  );
}

module.exports = {
  getPlatformSettings,
  updatePlatformSettings,
  listNoticeHistory,
  restoreNotice,
  recordNoticeHistory,
  DEFAULTS,
};
