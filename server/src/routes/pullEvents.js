const crypto = require('crypto');
const express = require('express');
const { q } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { requireCapability } = require('../services/permissions');

const router = express.Router();

const MAX_PER_KIND = 200;

function secretMatches(provided) {
  const expected = String(process.env.PULL_WEBHOOK_SECRET || '');
  if (!expected) return false;
  const a = Buffer.from(String(provided || ''));
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const clip = (value, max) => String(value == null ? '' : value).slice(0, max);

/** GitHub → 平台：PR / 推送事件（仓库 secret 里配置 PULL_WEBHOOK_SECRET）。 */
router.post('/ops/pull-events', async (req, res, next) => {
  try {
    if (!secretMatches(req.get('x-esf-secret'))) {
      return res.status(401).json({ ok: false, error: 'unauthorized' });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const kind = body.kind === 'push' ? 'push' : 'pr';
    const payload = [
      kind,
      clip(body.repo, 120),
      clip(body.ref, 200),
      clip(body.title, 300),
      clip(body.url, 400),
      clip(body.actor, 120),
      clip(body.action, 40),
    ];
    await q(
      'INSERT INTO ops_events (kind, repo, ref_name, title, url, actor, action) VALUES (?, ?, ?, ?, ?, ?, ?)',
      payload
    );
    const count = await q('SELECT COUNT(*) AS c FROM ops_events');
    return res.json({ ok: true, data: { total: Number(count[0].c) } });
  } catch (err) {
    return next(err);
  }
});

/** 管理台：最近的协作者动态。 */
router.get('/admin/pull-events', requireAuth, requireCapability('logs.view'), async (req, res, next) => {
  try {
    const rows = await q(
      'SELECT id, kind, repo, ref_name, title, url, actor, action, created_at ' +
        'FROM ops_events ORDER BY id DESC LIMIT ?',
      [MAX_PER_KIND]
    );
    res.json({
      ok: true,
      data: {
        events: rows.map((row) => ({
          id: Number(row.id),
          kind: row.kind,
          repo: row.repo,
          ref: row.ref_name,
          title: row.title,
          url: row.url,
          actor: row.actor,
          action: row.action,
          createdAt: row.created_at,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
