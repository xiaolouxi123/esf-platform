'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');
const env = require('../env');
const { ping } = require('../db');
const { getPlatformSettings } = require('../services/platform');
const { listPublished } = require('../services/releases');
const adminConsole = require('../lib/adminConsole');

const router = express.Router();

/**
 * 更新源地址：
 *  - 优先 .env 的 UPDATE_FEED_URL
 *  - 没配就读 UPDATE_DIR/public-url.txt（隧道地址会变，守护脚本会更新它）
 */
function resolveFeedUrl(req) {
  // 本机访问时用本机更新源，避免自己更新自己也绕公网隧道
  const host = String((req && req.headers && req.headers.host) || '');
  if (/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host)) {
    return `http://${host}/updates/`;
  }

  if (env.updateFeedUrl) return env.updateFeedUrl;
  try {
    const value = fs
      .readFileSync(path.join(env.updateDir, 'public-url.txt'), 'utf8')
      .trim()
      .replace(/\/+$/, '');
    if (/^https?:\/\//i.test(value)) return `${value}/updates/`;
  } catch {
    /* ignore */
  }
  return '';
}

/**
 * 管理台地址：只有服务端真的托管了前端包才对外公布。
 * 启动器据此决定要不要给 staff 显示「打开值班台」。
 */
function resolveAdminConsoleUrl(req) {
  if (env.adminConsoleUrl) return env.adminConsoleUrl;
  if (!adminConsole.isAvailable()) return null;
  const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const proto = forwarded || req.protocol || 'https';
  const host = String(req.headers.host || '');
  if (!host) return null;
  return `${proto}://${host}/admin/`;
}

// 版本记录：启动器的「版本记录」弹窗优先读这里，读不到再用自己打包的那份
router.get('/releases', async (req, res, next) => {
  try {
    const releases = await listPublished();
    res.json({ ok: true, data: { releases } });
  } catch {
    // 老部署还没有 releases 表：回空列表，客户端回落到本地数据
    res.json({ ok: true, data: { releases: [] } });
  }
});

// 启动器启动时拉一次：公告、维护状态、版本信息
router.get('/config', async (req, res, next) => {
  try {
    const dbUp = await ping();
    const platform = await getPlatformSettings();

    res.json({
      ok: true,
      data: {
        notice: platform.notice,
        noticeSource: platform.noticeSource || 'none',
        noticeUpdatedAt: platform.noticeUpdatedAt || null,
        maintenance: platform.maintenance,
        maintenanceText: platform.maintenanceText,
        minLauncherVersion: env.minLauncherVersion,
        apiVersion: 1,
        version: env.version,
        db: dbUp ? 'up' : 'down',
        inviteRequired: Boolean(platform.inviteRequired),
        latestVersion: platform.latestVersion,
        releaseNotes: platform.releaseNotes,
        downloadUrl: platform.downloadUrl,
        updateFeedUrl: resolveFeedUrl(req),
        adminConsoleUrl: resolveAdminConsoleUrl(req),
      },
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
