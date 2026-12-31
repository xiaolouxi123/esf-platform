'use strict';

/**
 * 资源审核（值班台用）。
 *
 * 现有 routes/assets.js 里的单条审核接口保持原样（启动器还在用），
 * 这里只补它缺的：分页与搜索、批量审核、选择器、合集内容清单、审核记录检索。
 * 权限与 assets.js 一致：ops 及以上。
 */

const express = require('express');
const { z } = require('zod');

const { q, one, getConnection } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { adminWriteLimiter } = require('../middleware/rateLimit');
const { badRequest, notFound } = require('../lib/errors');
const { logAction, listAudit } = require('../services/audit');
const { requireCapability } = require('../services/permissions');
const { likeContains } = require('../lib/like');

const router = express.Router();

// 注意：这里不能像 admin.js 那样用 router.use('/admin', requireAuth) 一把梭。
// 本路由挂在 admin.js 前面，一把梭会把 /api/admin/update-upload（运维脚本用令牌直传，
// 不带 JWT）也拦下来。鉴权逐个路由写。

const KINDS = ['map', 'model', 'sound', 'sprite', 'other'];

function num(value) {
  return Number(value || 0);
}

function tagsOf(row) {
  return String(row.tags || '')
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean);
}

function publicQueueAsset(row) {
  return {
    id: num(row.id),
    kind: row.kind,
    name: row.name,
    slug: row.slug,
    version: row.version,
    compat: row.compat || 'all',
    tags: tagsOf(row),
    description: row.description || '',
    fileSize: num(row.file_size),
    fileCount: num(row.file_count),
    hasCover: Boolean(row.cover_name),
    status: row.status,
    featured: Boolean(num(row.featured)),
    hiddenAt: row.hidden_at || null,
    reviewNote: row.review_note || null,
    reviewedAt: row.reviewed_at || null,
    reviewedBy: row.reviewer_name || null,
    downloads: num(row.downloads),
    ratingAvg: num(row.rating_count) ? num(row.rating_sum) / num(row.rating_count) : 0,
    ratingCount: num(row.rating_count),
    commentCount: num(row.comment_count),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    author: row.author_id
      ? { id: num(row.author_id), username: row.author_username || null, gameName: row.author_name || null }
      : null,
  };
}

const QUEUE_SELECT = `
  SELECT a.*, u.username AS author_username, u.game_name AS author_name, r.game_name AS reviewer_name
    FROM assets a
    LEFT JOIN users u ON u.id = a.author_id
    LEFT JOIN users r ON r.id = a.reviewed_by
`;

/** 审核队列：分页 + 搜索 + 类型 + 状态 */
router.get('/admin/assets/queue', requireAuth, requireCapability('assets.review'), async (req, res, next) => {
  try {
    const status = String(req.query.status || 'pending');
    if (!['pending', 'approved', 'rejected', 'hidden', 'all'].includes(status)) throw badRequest('status 不合法');
    const kind = String(req.query.kind || '').trim();
    const keyword = String(req.query.q || '').trim();
    const size = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));
    const start = Math.max(0, (Math.max(1, Number(req.query.page) || 1) - 1) * size);

    const where = ['1 = 1'];
    const params = [];
    if (status === 'hidden') {
      where.push('a.hidden_at IS NOT NULL');
    } else if (status !== 'all') {
      where.push('a.status = ?');
      params.push(status);
    }
    if (kind && KINDS.includes(kind)) {
      where.push('a.kind = ?');
      params.push(kind);
    }
    if (keyword) {
      where.push("(a.name LIKE ? ESCAPE '\\\\' OR a.slug LIKE ? ESCAPE '\\\\' OR u.username LIKE ? ESCAPE '\\\\' OR u.game_name LIKE ? ESCAPE '\\\\' OR CAST(a.id AS CHAR) = ?)");
      const like = likeContains(keyword);
      params.push(like, like, like, like, keyword);
    }

    const rows = await q(
      `${QUEUE_SELECT} WHERE ${where.join(' AND ')} ORDER BY a.created_at DESC, a.id DESC LIMIT ? OFFSET ?`,
      [...params, size, start]
    );
    const total = await one(
      `SELECT COUNT(*) AS c FROM assets a LEFT JOIN users u ON u.id = a.author_id WHERE ${where.join(' AND ')}`,
      params
    );
    const counts = await one(
      `SELECT SUM(a.status = 'pending') AS pending,
              SUM(a.status = 'approved') AS approved,
              SUM(a.status = 'rejected') AS rejected,
              SUM(a.hidden_at IS NOT NULL) AS hidden
         FROM assets a`
    );

    const totalCount = num(total.c);
    res.json({
      ok: true,
      data: {
        assets: rows.map(publicQueueAsset),
        total: totalCount,
        page: Math.floor(start / size) + 1,
        pageSize: size,
        pageCount: Math.max(1, Math.ceil(totalCount / size)),
        counts: {
          pending: num(counts.pending),
          approved: num(counts.approved),
          rejected: num(counts.rejected),
          hidden: num(counts.hidden),
        },
      },
    });
  } catch (err) {
    next(err);
  }
});

/** 单个资源的审核视图：版本、文件、举报 */
router.get('/admin/assets/queue/:id', requireAuth, requireCapability('assets.review'), async (req, res, next) => {
  try {
    const row = await one(`${QUEUE_SELECT} WHERE a.id = ? LIMIT 1`, [req.params.id]);
    if (!row) throw notFound('资源不存在');

    const [versions, files, reports] = await Promise.all([
      q(
        `SELECT v.*, u.game_name AS reviewer_name
           FROM asset_versions v
           LEFT JOIN users u ON u.id = v.reviewed_by
          WHERE v.asset_id = ? ORDER BY v.created_at DESC, v.id DESC`,
        [row.id]
      ),
      q(
        `SELECT id, version, relative_path, file_name, file_size, sha256, sort
           FROM asset_files WHERE asset_id = ? ORDER BY version DESC, sort ASC, id ASC LIMIT 200`,
        [row.id]
      ),
      q(
        `SELECT r.id, r.reason, r.status, r.created_at, r.handled_at, u.username AS reporter
           FROM asset_reports r LEFT JOIN users u ON u.id = r.user_id
          WHERE r.asset_id = ? ORDER BY r.id DESC LIMIT 50`,
        [row.id]
      ),
    ]);

    res.json({
      ok: true,
      data: {
        asset: publicQueueAsset(row),
        versions: versions.map((version) => ({
          id: num(version.id),
          version: version.version,
          changelog: version.changelog || '',
          totalSize: num(version.total_size),
          fileCount: num(version.file_count),
          status: version.status,
          reviewNote: version.review_note || null,
          reviewedAt: version.reviewed_at || null,
          reviewedBy: version.reviewer_name || null,
          createdAt: version.created_at,
        })),
        files: files.map((file) => ({
          id: num(file.id),
          version: file.version,
          path: file.relative_path,
          name: file.file_name,
          size: num(file.file_size),
          sha256: file.sha256,
        })),
        reports: reports.map((report) => ({
          id: num(report.id),
          reason: report.reason,
          status: report.status,
          reporter: report.reporter || '匿名',
          createdAt: report.created_at,
          handledAt: report.handled_at || null,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
});

const batchReviewSchema = z.object({
  assetIds: z.array(z.coerce.number().int().positive()).min(1).max(200),
  status: z.enum(['approved', 'rejected']),
  note: z.string().trim().max(255).optional(),
});

/** 批量审核资源：只动待审的，逐个返回结果 */
router.post('/admin/assets/batch-review', requireAuth, requireCapability('assets.batch_review'), adminWriteLimiter, async (req, res, next) => {
  try {
    const body = batchReviewSchema.parse(req.body || {});
    const note = body.note || null;
    // 界面里驳回必须写理由（作者能看到），接口也要守住，不能只在界面上拦
    if (body.status === 'rejected' && !note) throw badRequest('驳回需要写理由，作者会看到这段说明');
    const rows = await q('SELECT id, name, status FROM assets WHERE id IN (?)', [body.assetIds]);
    const byId = new Map(rows.map((row) => [num(row.id), row]));

    const results = [];
    for (const id of body.assetIds) {
      const asset = byId.get(id);
      if (!asset) {
        results.push({ id, ok: false, error: '资源不存在' });
        continue;
      }
      if (asset.status !== 'pending') {
        results.push({ id, name: asset.name, ok: false, error: `当前是「${asset.status}」，不是待审` });
        continue;
      }
      await q(
        'UPDATE assets SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = NOW() WHERE id = ?',
        [body.status, note, req.user.id, id]
      );
      await logAction(req, {
        action: body.status === 'approved' ? 'asset.approve' : 'asset.reject',
        targetType: 'asset',
        targetId: id,
        detail: { status: body.status, name: asset.name, note, batch: true },
      });
      results.push({ id, name: asset.name, ok: true });
    }

    const okCount = results.filter((item) => item.ok).length;
    res.json({ ok: true, data: { total: results.length, ok: okCount, failed: results.length - okCount, results } });
  } catch (err) {
    if (err instanceof z.ZodError) return next(badRequest('批量审核参数不正确'));
    next(err);
  }
});

const batchVersionSchema = z.object({
  items: z
    .array(z.object({ assetId: z.coerce.number().int().positive(), version: z.string().trim().min(1).max(32) }))
    .min(1)
    .max(100),
  status: z.enum(['approved', 'rejected']),
  note: z.string().trim().max(255).optional(),
});

/** 批量审核新版本：通过时把该版本的文件切成当前版本（与单条接口同一套写法） */
router.post('/admin/asset-versions/batch-review', requireAuth, requireCapability('assets.batch_review'), adminWriteLimiter, async (req, res, next) => {
  try {
    const body = batchVersionSchema.parse(req.body || {});
    const note = body.note || null;
    // 同上：驳回新版本也要写理由
    if (body.status === 'rejected' && !note) throw badRequest('驳回需要写理由，作者会看到这段说明');
    const results = [];

    for (const item of body.items) {
      const conn = await getConnection();
      try {
        await conn.beginTransaction();
        const [[asset]] = await conn.query('SELECT * FROM assets WHERE id = ? FOR UPDATE', [item.assetId]);
        if (!asset) throw notFound('资源不存在');
        const [[version]] = await conn.query(
          'SELECT * FROM asset_versions WHERE asset_id = ? AND version = ? FOR UPDATE',
          [item.assetId, item.version]
        );
        if (!version) throw notFound('版本不存在');
        if (version.status !== 'pending') throw badRequest('只有待审版本可以审核');

        await conn.query(
          'UPDATE asset_versions SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = NOW() WHERE id = ?',
          [body.status, note, req.user.id, version.id]
        );

        if (body.status === 'approved') {
          const [[primary]] = await conn.query(
            'SELECT * FROM asset_files WHERE asset_id = ? AND version = ? ORDER BY sort ASC, id ASC LIMIT 1',
            [asset.id, version.version]
          );
          if (!primary) throw badRequest('版本缺少文件');
          await conn.query(
            `UPDATE assets SET version = ?, target_path = ?, file_name = ?, stored_name = ?,
                    file_size = ?, sha256 = ?, file_count = ?, status = 'approved',
                    review_note = NULL, reviewed_by = ?, reviewed_at = NOW()
              WHERE id = ?`,
            [
              version.version,
              primary.relative_path,
              primary.file_name,
              primary.stored_path,
              primary.file_size,
              primary.sha256,
              version.file_count,
              req.user.id,
              asset.id,
            ]
          );
        }
        await conn.commit();

        await logAction(req, {
          action: body.status === 'approved' ? 'asset.version.approve' : 'asset.version.reject',
          targetType: 'asset',
          targetId: asset.id,
          detail: { version: version.version, status: body.status, note, batch: true },
        });
        results.push({ assetId: num(asset.id), version: version.version, ok: true });
      } catch (err) {
        try { await conn.rollback(); } catch { /* 保留原始错误 */ }
        results.push({ assetId: item.assetId, version: item.version, ok: false, error: err.message || '审核失败' });
      } finally {
        conn.release();
      }
    }

    const okCount = results.filter((item) => item.ok).length;
    res.json({ ok: true, data: { total: results.length, ok: okCount, failed: results.length - okCount, results } });
  } catch (err) {
    if (err instanceof z.ZodError) return next(badRequest('批量审核参数不正确'));
    next(err);
  }
});

/** 选择器：合集 / 精选加内容时按名字搜资源，不用再手填 ID */
router.get('/admin/assets/search', requireAuth, requireCapability('assets.review'), async (req, res, next) => {
  try {
    const keyword = String(req.query.q || '').trim();
    const kind = String(req.query.kind || '').trim();
    const status = String(req.query.status || 'approved');
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));

    const where = ['1 = 1'];
    const params = [];
    if (status !== 'all') {
      where.push('a.status = ?');
      params.push(status);
    }
    if (kind && KINDS.includes(kind)) {
      where.push('a.kind = ?');
      params.push(kind);
    }
    if (keyword) {
      where.push("(a.name LIKE ? ESCAPE '\\\\' OR a.slug LIKE ? ESCAPE '\\\\' OR u.game_name LIKE ? ESCAPE '\\\\' OR CAST(a.id AS CHAR) = ?)");
      const like = likeContains(keyword);
      params.push(like, like, like, keyword);
    }

    const rows = await q(
      `SELECT a.id, a.kind, a.name, a.slug, a.version, a.status, a.featured, a.hidden_at, a.downloads,
              a.cover_name, u.id AS author_id, u.username AS author_username, u.game_name AS author_name
         FROM assets a LEFT JOIN users u ON u.id = a.author_id
        WHERE ${where.join(' AND ')}
        ORDER BY a.downloads DESC, a.id DESC
        LIMIT ?`,
      [...params, limit]
    );

    res.json({
      ok: true,
      data: {
        assets: rows.map((row) => ({
          id: num(row.id),
          kind: row.kind,
          name: row.name,
          slug: row.slug,
          version: row.version,
          status: row.status,
          featured: Boolean(num(row.featured)),
          hidden: Boolean(row.hidden_at),
          downloads: num(row.downloads),
          hasCover: Boolean(row.cover_name),
          author: row.author_id ? { id: num(row.author_id), username: row.author_username, gameName: row.author_name } : null,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
});

const batchFlagSchema = z.object({
  assetIds: z.array(z.coerce.number().int().positive()).min(1).max(200),
  value: z.boolean(),
});

/** 批量设精选 */
router.post('/admin/assets/batch-featured', requireAuth, requireCapability('assets.featured'), adminWriteLimiter, async (req, res, next) => {
  try {
    const body = batchFlagSchema.parse(req.body || {});
    const result = await q('UPDATE assets SET featured = ? WHERE id IN (?)', [body.value ? 1 : 0, body.assetIds]);
    await logAction(req, {
      action: body.value ? 'asset.feature' : 'asset.unfeature',
      targetType: 'asset',
      detail: { assetIds: body.assetIds, count: num(result.affectedRows) },
    });
    res.json({ ok: true, data: { updated: num(result.affectedRows) } });
  } catch (err) {
    if (err instanceof z.ZodError) return next(badRequest('参数不正确'));
    next(err);
  }
});

/** 批量下架 / 恢复（与单条 /assets/:id/visibility 同一套列） */
router.post('/admin/assets/batch-visibility', requireAuth, requireCapability('assets.review'), adminWriteLimiter, async (req, res, next) => {
  try {
    const body = batchFlagSchema.parse(req.body || {});
    const result = await q('UPDATE assets SET hidden_at = ?, hidden_by = ?, updated_at = NOW() WHERE id IN (?)', [
      body.value ? new Date() : null,
      body.value ? req.user.id : null,
      body.assetIds,
    ]);
    await logAction(req, {
      action: body.value ? 'asset.hide' : 'asset.unhide',
      targetType: 'asset',
      detail: { assetIds: body.assetIds, count: num(result.affectedRows) },
    });
    res.json({ ok: true, data: { updated: num(result.affectedRows) } });
  } catch (err) {
    if (err instanceof z.ZodError) return next(badRequest('参数不正确'));
    next(err);
  }
});

/** 合集里现在有什么：以前只能手填 ID 加、记 ID 删，看不到列表 */
router.get('/admin/asset-collections/:id/items', requireAuth, requireCapability('assets.collections'), async (req, res, next) => {
  try {
    const collection = await one('SELECT * FROM asset_collections WHERE id = ? LIMIT 1', [req.params.id]);
    if (!collection) throw notFound('合集不存在');

    const rows = await q(
      `SELECT ci.sort, ci.asset_id, a.kind, a.name, a.slug, a.version, a.status, a.hidden_at, a.downloads, a.cover_name,
              u.game_name AS author_name
         FROM asset_collection_items ci
         JOIN assets a ON a.id = ci.asset_id
         LEFT JOIN users u ON u.id = a.author_id
        WHERE ci.collection_id = ?
        ORDER BY ci.sort ASC, ci.asset_id ASC`,
      [collection.id]
    );

    res.json({
      ok: true,
      data: {
        collection: {
          id: num(collection.id),
          slug: collection.slug,
          title: collection.title,
          description: collection.description || '',
          sort: num(collection.sort),
          featured: Boolean(num(collection.featured)),
        },
        items: rows.map((row) => ({
          assetId: num(row.asset_id),
          sort: num(row.sort),
          kind: row.kind,
          name: row.name,
          slug: row.slug,
          version: row.version,
          status: row.status,
          hidden: Boolean(row.hidden_at),
          downloads: num(row.downloads),
          hasCover: Boolean(row.cover_name),
          author: row.author_name || null,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
});

/** 审核记录：谁在什么时候通过 / 驳回了什么，带理由，可按人、动作、关键词、时间检索 */
router.get('/admin/asset-reviews', requireAuth, requireCapability('assets.reviews.view'), async (req, res, next) => {
  try {
    const data = await listAudit({
      category: 'asset',
      action: String(req.query.action || '').trim() || undefined,
      actor: String(req.query.actor || '').trim() || undefined,
      q: String(req.query.q || '').trim() || undefined,
      targetId: req.query.assetId,
      from: String(req.query.from || '').trim() || undefined,
      to: String(req.query.to || '').trim() || undefined,
      limit: req.query.limit,
      offset: req.query.offset,
      redact: !['admin', 'owner'].includes(req.user.role),
    });
    res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
