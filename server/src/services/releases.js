'use strict';

/**
 * 版本记录：以前只在客户端打包的 releases.json 里，后台改不了。
 * 现在落库（releases 表），管理台可维护；启动器读 GET /api/releases，
 * 读不到再回落到自己打包的那份，两边不会因为先后发版而打架。
 *
 * 状态：
 *   draft     草稿：管理台可见，玩家不可见
 *   published 已发布：玩家可见
 * is_latest 只标记「当前线上版本」，与 platform_settings 里的三项保持一致。
 */

const { q, one } = require('../db');
const { withTransaction } = require('../lib/tx');
const { badRequest, notFound, conflict } = require('../lib/errors');
const { logAction, logActionInTx } = require('./audit');
const { updatePlatformSettings } = require('./platform');

const VERSION_RE = /^\d+\.\d+\.\d+$/;

function num(value) {
  return Number(value || 0);
}

function parseItems(value) {
  if (Array.isArray(value)) return value.map((item) => String(item)).filter(Boolean);
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map((item) => String(item)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function toDateString(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function publicRelease(row) {
  return {
    id: num(row.id),
    version: row.version,
    date: toDateString(row.released_at),
    summary: row.summary || '',
    items: parseItems(row.notes),
    downloadUrl: row.download_url || null,
    sha512: row.sha512 || null,
    sizeBytes: row.size_bytes === null ? null : num(row.size_bytes),
    status: row.status,
    isLatest: Boolean(num(row.is_latest)),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** 启动器用：只要已发布的 */
async function listPublished() {
  const rows = await q(
    "SELECT * FROM releases WHERE status = 'published' ORDER BY released_at DESC, id DESC LIMIT 200"
  );
  return rows.map((row) => ({
    version: row.version,
    date: toDateString(row.released_at),
    summary: row.summary || '',
    items: parseItems(row.notes),
  }));
}

async function listReleases({ status, limit, offset } = {}) {
  const size = Math.min(100, Math.max(1, Number(limit) || 30));
  const start = Math.max(0, Number(offset) || 0);
  const where = [];
  const params = [];
  if (status && ['draft', 'published'].includes(status)) {
    where.push('status = ?');
    params.push(status);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rows = await q(`SELECT * FROM releases ${clause} ORDER BY released_at DESC, id DESC LIMIT ? OFFSET ?`, [...params, size, start]);
  const total = await one(`SELECT COUNT(*) AS c FROM releases ${clause}`, params);
  return { releases: rows.map(publicRelease), total: num(total.c), limit: size, offset: start };
}

function normalizeInput(body, { partial = false } = {}) {
  const out = {};
  const has = (key) => body[key] !== undefined;

  if (!partial || has('version')) {
    const version = String(body.version || '').trim().replace(/^v/i, '');
    if (!VERSION_RE.test(version)) throw badRequest('版本号要写成 0.6.73 这样的三段数字');
    out.version = version;
  }
  if (!partial || has('releasedAt') || has('date')) {
    const date = String(body.releasedAt || body.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw badRequest('发布日期要写成 YYYY-MM-DD');
    out.released_at = date;
  }
  if (!partial || has('summary')) {
    out.summary = String(body.summary || '').trim().slice(0, 300);
  }
  if (!partial || has('items')) {
    const items = Array.isArray(body.items) ? body.items : parseItems(body.items);
    if (items.length > 40) throw badRequest('更新条目最多 40 条');
    out.notes = JSON.stringify(items.map((item) => String(item).trim().slice(0, 600)).filter(Boolean));
  }
  if (!partial || has('downloadUrl')) {
    const url = String(body.downloadUrl || '').trim();
    if (url && !/^https?:\/\//i.test(url)) throw badRequest('下载地址要以 http(s) 开头');
    out.download_url = url || null;
  }
  if (!partial || has('sha512')) {
    const sha = String(body.sha512 || '').trim();
    if (sha && !/^[A-Za-z0-9+/=]{40,200}$/.test(sha)) throw badRequest('sha512 格式不对');
    out.sha512 = sha || null;
  }
  if (!partial || has('sizeBytes')) {
    const size = Number(body.sizeBytes);
    out.size_bytes = Number.isFinite(size) && size > 0 ? Math.round(size) : null;
  }
  if (!partial || has('status')) {
    const status = String(body.status || 'draft');
    if (!['draft', 'published'].includes(status)) throw badRequest('状态只能是 draft 或 published');
    out.status = status;
  }
  return out;
}

async function createRelease(body, options = {}) {
  const { actor, req } = options;
  const data = normalizeInput(body);
  const exists = await one('SELECT id FROM releases WHERE version = ? LIMIT 1', [data.version]);
  if (exists) throw conflict('这个版本号已经有记录了');

  const result = await q(
    `INSERT INTO releases (version, released_at, summary, notes, download_url, sha512, size_bytes, status, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [data.version, data.released_at, data.summary, data.notes, data.download_url, data.sha512, data.size_bytes, data.status, actor ? actor.id : null]
  );
  await logAction(req || { user: actor || null, headers: {}, socket: {} }, {
    action: 'release.create',
    targetType: 'release',
    targetId: num(result.insertId),
    detail: { version: data.version, status: data.status },
  });
  const row = await one('SELECT * FROM releases WHERE id = ? LIMIT 1', [num(result.insertId)]);
  return publicRelease(row);
}

async function updateRelease(id, body, options = {}) {
  const { actor, req } = options;
  const releaseId = Number(id);
  if (!Number.isInteger(releaseId) || releaseId <= 0) throw badRequest('记录 id 不合法');
  const before = await one('SELECT * FROM releases WHERE id = ? LIMIT 1', [releaseId]);
  if (!before) throw notFound('版本记录不存在');

  const data = normalizeInput(body, { partial: true });
  const keys = Object.keys(data);
  if (!keys.length) throw badRequest('至少修改一项');
  if (data.version && data.version !== before.version) {
    const clash = await one('SELECT id FROM releases WHERE version = ? AND id <> ? LIMIT 1', [data.version, releaseId]);
    if (clash) throw conflict('这个版本号已经有记录了');
  }

  await q(
    `UPDATE releases SET ${keys.map((key) => `${key} = ?`).join(', ')} WHERE id = ?`,
    [...keys.map((key) => data[key]), releaseId]
  );
  await logAction(req || { user: actor || null, headers: {}, socket: {} }, {
    action: 'release.update',
    targetType: 'release',
    targetId: releaseId,
    detail: { version: before.version, changed: keys },
  });
  const row = await one('SELECT * FROM releases WHERE id = ? LIMIT 1', [releaseId]);
  return publicRelease(row);
}

async function deleteRelease(id, options = {}) {
  const { actor, req } = options;
  const releaseId = Number(id);
  if (!Number.isInteger(releaseId) || releaseId <= 0) throw badRequest('记录 id 不合法');
  const before = await one('SELECT * FROM releases WHERE id = ? LIMIT 1', [releaseId]);
  if (!before) throw notFound('版本记录不存在');
  if (num(before.is_latest)) throw conflict('当前线上版本不能删除；先把别的版本设为当前版本');

  await q('DELETE FROM releases WHERE id = ?', [releaseId]);
  await logAction(req || { user: actor || null, headers: {}, socket: {} }, {
    action: 'release.delete',
    targetType: 'release',
    targetId: releaseId,
    detail: { version: before.version },
  });
  return { deleted: true, version: before.version };
}

/**
 * 发布：把记录对玩家可见；setLatest 时顺带把它写成 /api/config 的当前版本。
 * 这一步只改平台库里的三项设置与 releases 表，不碰更新源目录里的安装包。
 *
 * 一致性：两个管理员同时发布 / 同时设为当前版本时不能互相覆盖。
 * 事务里先锁目标记录，再锁所有 is_latest 行，平台设置与审计也在同一个事务里。
 */
async function publishRelease(id, { setLatest = false, actor, req } = {}) {
  const releaseId = Number(id);
  if (!Number.isInteger(releaseId) || releaseId <= 0) throw badRequest('记录 id 不合法');

  return withTransaction(async (conn) => {
    const [[row]] = await conn.query('SELECT * FROM releases WHERE id = ? FOR UPDATE', [releaseId]);
    if (!row) throw notFound('版本记录不存在');
    if (setLatest) await conn.query('SELECT id FROM releases WHERE is_latest = 1 FOR UPDATE');

    await conn.query("UPDATE releases SET status = 'published' WHERE id = ?", [releaseId]);
    let settings = null;
    if (setLatest) {
      await conn.query('UPDATE releases SET is_latest = 0 WHERE is_latest = 1');
      await conn.query('UPDATE releases SET is_latest = 1 WHERE id = ?', [releaseId]);
      const items = parseItems(row.notes);
      settings = await updatePlatformSettings(
        {
          latestVersion: row.version,
          releaseNotes: [row.summary, ...items].filter(Boolean).join('；').slice(0, 2000),
          downloadUrl: row.download_url || '',
        },
        { conn }
      );
    }

    await logActionInTx(conn, req || { user: actor || null, headers: {}, socket: {} }, {
      action: setLatest ? 'release.publish_latest' : 'release.publish',
      targetType: 'release',
      targetId: releaseId,
      detail: { version: row.version, setLatest: Boolean(setLatest) },
    });

    const [[fresh]] = await conn.query('SELECT * FROM releases WHERE id = ? LIMIT 1', [releaseId]);
    return { release: publicRelease(fresh), settings };
  });
}

module.exports = {
  VERSION_RE,
  listPublished,
  listReleases,
  createRelease,
  updateRelease,
  deleteRelease,
  publishRelease,
  publicRelease,
};
