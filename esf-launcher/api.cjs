'use strict';

/**
 * 主进程里的平台 API 客户端。
 *
 * 为什么 HTTP 请求放在主进程而不是渲染层：
 *   1. 渲染层拿不到 JWT，页面被注入脚本也偷不走凭证
 *   2. 不受 CORS 限制，也不用在 index.html 里放宽 CSP
 */

const DEFAULT_BASE = 'http://127.0.0.1:3000';
const TIMEOUT_MS = 8000;
const crypto = require('crypto');

class ApiError extends Error {
  constructor(message, code = 'API_ERROR', status = 0) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

function normalizeBase(url) {
  const raw = String(url || DEFAULT_BASE).trim();
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
  return withScheme.replace(/\/+$/, '');
}

async function request(settings, { method = 'GET', path, body, token } = {}) {
  const base = normalizeBase(settings && settings.apiBaseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;

  try {
    const res = await fetch(base + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });

    const payload = await res.json().catch(() => null);

    if (!res.ok || !payload || payload.ok !== true) {
      // Zod 校验失败时后端返回的是笼统的「参数不合法」，把首条字段错误提上来才看得懂。
      const details = payload && Array.isArray(payload.details) ? payload.details : [];
      const firstDetail = details.find((item) => item && item.message);
      const message =
        (firstDetail && firstDetail.message) ||
        (payload && payload.message) ||
        `平台服务返回异常（HTTP ${res.status}）`;
      throw new ApiError(message, (payload && payload.code) || `HTTP_${res.status}`, res.status);
    }

    return payload.data;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err.name === 'AbortError') {
      throw new ApiError('连接平台服务超时，请确认后端已启动', 'TIMEOUT');
    }
    if (err.code === 'ECONNREFUSED' || err.code === 'ECONNRESET' || err.code === 'ENOTFOUND') {
      throw new ApiError(`连不上平台服务（${base}），请先启动 server`, 'BACKEND_UNREACHABLE');
    }
    throw new ApiError(`网络错误：${err.message}`, 'NETWORK_ERROR');
  } finally {
    clearTimeout(timer);
  }
}

const health = (settings) => request(settings, { path: '/api/health' });
const config = (settings) => request(settings, { path: '/api/config' });
/** 版本记录：服务端有 releases 表就用服务端的，没有就回空列表，客户端回落到打包的那份 */
const releasesList = (settings) => request(settings, { path: '/api/releases' });

const register = (settings, payload) =>
  request(settings, { method: 'POST', path: '/api/auth/register', body: payload });

const login = (settings, username, password) =>
  request(settings, { method: 'POST', path: '/api/auth/login', body: { username, password } });

const logout = (settings, token) =>
  request(settings, { method: 'POST', path: '/api/auth/logout', token });

const me = (settings, token) => request(settings, { path: '/api/me', token });

/* ---------------- 账号安全：邮箱绑定 / 忘记密码 ---------------- */

const forgotSend = (settings, account) =>
  request(settings, { method: 'POST', path: '/api/auth/forgot/send', body: { account } });

const forgotVerify = (settings, account, code) =>
  request(settings, { method: 'POST', path: '/api/auth/forgot/verify', body: { account, code } });

const forgotReset = (settings, token, password) =>
  request(settings, { method: 'POST', path: '/api/auth/forgot/reset', body: { token, password } });

const bindEmailCode = (settings, token, email) =>
  request(settings, { method: 'POST', path: '/api/auth/email/code', token, body: { email } });

const bindEmail = (settings, token, email, code) =>
  request(settings, { method: 'POST', path: '/api/auth/email/bind', token, body: { email, code } });

/* ---------------- 0.4.16 两步验证与设备会话 ---------------- */

const twoFactorVerify = (settings, challengeToken, code) =>
  request(settings, { method: 'POST', path: '/api/auth/2fa/verify', body: { challengeToken, code } });

const totpSetup = (settings, token) =>
  request(settings, { method: 'POST', path: '/api/auth/2fa/setup', token });

const totpEnable = (settings, token, code) =>
  request(settings, { method: 'POST', path: '/api/auth/2fa/enable', token, body: { code } });

const totpDisable = (settings, token, password) =>
  request(settings, { method: 'POST', path: '/api/auth/2fa/disable', token, body: { password } });

const listSessions = (settings, token) => request(settings, { path: '/api/auth/sessions', token });

const revokeSession = (settings, token, id) =>
  request(settings, { method: 'DELETE', path: `/api/auth/sessions/${id}`, token });

const revokeOtherSessions = (settings, token) =>
  request(settings, { method: 'POST', path: '/api/auth/sessions/revoke-others', token });

const stats = (settings, token) => request(settings, { path: '/api/me/stats', token });

const servers = (settings, token) => request(settings, { path: '/api/servers', token });

const lookupServer = (settings, token, address) =>
  request(settings, {
    path: `/api/servers/lookup?address=${encodeURIComponent(address)}`,
    token,
  });

/** 单个房间实时详情（含玩家列表），展开行用 */
const serverDetail = (settings, token, params) =>
  request(settings, { path: `/api/servers/detail${queryString(params)}`, token });

/** 社区服认领：申请认领码 / 用码验证 / 我的认领 / 改设置 / 撤销 */
const serversClaim = (settings, token, body) =>
  request(settings, { method: 'POST', path: '/api/servers/claim', token, body });

const serversClaimVerify = (settings, token, body) =>
  request(settings, { method: 'POST', path: '/api/servers/claim/verify', token, body });

const serversMine = (settings, token) => request(settings, { path: '/api/servers/mine', token });

const serversMineSettings = (settings, token, serverKey, body) =>
  request(settings, {
    method: 'POST',
    path: `/api/servers/mine/${encodeURIComponent(serverKey)}/settings`,
    token,
    body,
  });

const serversClaimRevoke = (settings, token, serverKey) =>
  request(settings, {
    method: 'POST',
    path: `/api/servers/claim/${encodeURIComponent(serverKey)}/revoke`,
    token,
  });

/** 插件可观测性：本地文件由主进程读，这里只取服务端心跳与服务器状态 */
const pluginObservability = (settings, token, serverKey) =>
  request(settings, {
    path: `/api/plugins/observability${queryString({ serverKey })}`,
    token,
  });

const launchToken = (settings, token, serverKey, options = {}) =>
  request(settings, {
    method: 'POST',
    path: '/api/launch-token',
    token,
    body: { serverKey, purpose: options.purpose || 'join' },
  });

/**
 * 启动失败上报（方案 §3.5）：把**已脱敏**的失败现场交给平台。
 * 上报失败不阻塞玩家，调用方自己 try/catch。
 */
const launchReport = (settings, token, body) =>
  request(settings, { method: 'POST', path: '/api/launch-report', token, body });

/* ---------------- 收藏服务器 ---------------- */

const favoritesList = (settings, token) => request(settings, { path: '/api/favorites', token });
const favoritesSet = (settings, token, serverKeys) =>
  request(settings, { method: 'PUT', path: '/api/favorites', token, body: { serverKeys } });
const favoriteAdd = (settings, token, serverKey) =>
  request(settings, {
    method: 'POST',
    path: `/api/favorites/${encodeURIComponent(serverKey)}`,
    token,
  });
const favoriteRemove = (settings, token, serverKey) =>
  request(settings, {
    method: 'DELETE',
    path: `/api/favorites/${encodeURIComponent(serverKey)}`,
    token,
  });

/* ---------------- 资源库 ---------------- */

function queryString(params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

const assets = (settings, params) => request(settings, { path: `/api/assets${queryString(params)}` });

const assetDetail = (settings, id) => request(settings, { path: `/api/assets/${id}` });

const setAssetStatus = (settings, token, id, status) =>
  request(settings, { method: 'PATCH', path: `/api/assets/${id}/status`, token, body: { status } });

/** 上传：multipart 里 kind 必须排在 file 前面，multer 靠它决定目录与扩展名白名单 */
async function uploadAsset(settings, token, fields, fileBuffer, fileName, cover) {
  const base = normalizeBase(settings && settings.apiBaseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);

  try {
    const form = new FormData();
    form.append('kind', fields.kind);
    form.append('name', fields.name);
    if (fields.version) form.append('version', fields.version);
    if (fields.targetPath) form.append('targetPath', fields.targetPath);
    if (fields.description) form.append('description', fields.description);
    form.append('file', new Blob([fileBuffer]), fileName);
    if (cover && cover.buffer) {
      form.append('cover', new Blob([cover.buffer], { type: cover.mime }), cover.fileName);
    }

    const res = await fetch(`${base}/api/assets`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: form,
      signal: controller.signal,
    });
    const payload = await res.json().catch(() => null);

    if (!res.ok || !payload || payload.ok !== true) {
      throw new ApiError(
        (payload && payload.message) || `上传失败（HTTP ${res.status}）`,
        (payload && payload.code) || `HTTP_${res.status}`,
        res.status
      );
    }
    return payload.data.asset;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err.name === 'AbortError') throw new ApiError('上传超时，请检查网络或文件大小', 'TIMEOUT');
    throw new ApiError(`上传失败：${err.message}`, 'UPLOAD_FAILED');
  } finally {
    clearTimeout(timer);
  }
}

/* 进行中的整包上传：uploadId -> 请求句柄。渲染层点「取消上传」时真的把请求掐断，
 * 不是只关界面。 */
const activePackageUploads = new Map();

/** 取消整包上传 */
function cancelAssetUpload(uploadId) {
  const key = String(uploadId || '');
  const entry = activePackageUploads.get(key);
  if (!entry) return false;
  entry.cancelled = true;
  activePackageUploads.delete(key);
  try {
    entry.req.destroy(new ApiError('已取消上传', 'CANCELED'));
  } catch {
    /* 请求可能已经结束，忽略 */
  }
  return true;
}

/** 整包上传：files 为 [{ path, absolute, size, name }]，边读盘边发，带字节级进度 */
async function uploadAssetPackage(settings, token, fields, files, cover, onProgress) {
  const base = normalizeBase(settings && settings.apiBaseUrl);
  const target = new URL(`${base}/api/assets`);
  const lib = target.protocol === 'https:' ? require('https') : require('http');
  const boundary = `----esf${crypto.randomBytes(12).toString('hex')}`;
  const uploadId = String(fields.uploadId || '');
  const report = typeof onProgress === 'function' ? onProgress : () => {};
  const quote = (value) => String(value).replace(/"/g, '%22').replace(/\r|\n/g, ' ');
  const fieldHead = (name, value) =>
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${String(value)}\r\n`,
      'utf8'
    );
  const fileHead = (name, fileName) =>
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${quote(fileName)}"\r\n` +
        'Content-Type: application/octet-stream\r\n\r\n',
      'utf8'
    );

  const fieldsInOrder = [
    ['kind', fields.kind],
    ['name', fields.name],
    ['version', fields.version],
    ['slug', fields.slug],
    ['description', fields.description],
    ['tags', fields.tags],
    ['compat', fields.compat],
    ['changelog', fields.changelog],
    ['assetId', fields.assetId === undefined ? undefined : String(fields.assetId)],
    ['paths', JSON.stringify(files.map((file) => file.path))],
  ].filter(([, value]) => value !== undefined && value !== null && value !== '');

  const parts = [];
  for (const [name, value] of fieldsInOrder) parts.push({ kind: 'buffer', data: fieldHead(name, value) });
  for (const file of files) {
    parts.push({ kind: 'buffer', data: fileHead('files', file.name || String(file.path).split('/').pop()) });
    parts.push({ kind: 'file', absolute: file.absolute, size: Number(file.size) || 0 });
    parts.push({ kind: 'buffer', data: Buffer.from('\r\n') });
  }
  if (cover && cover.buffer) {
    parts.push({
      kind: 'buffer',
      data: Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="cover"; filename="${quote(cover.fileName || 'cover.png')}"\r\n` +
          `Content-Type: ${cover.mime || 'image/png'}\r\n\r\n`,
        'utf8'
      ),
    });
    parts.push({ kind: 'buffer', data: cover.buffer });
    parts.push({ kind: 'buffer', data: Buffer.from('\r\n') });
  }
  parts.push({ kind: 'buffer', data: Buffer.from(`--${boundary}--\r\n`) });

  // 每个文件在 multipart 里的字节区间：把整包进度精确摊到单个文件
  const fileSpans = [];
  {
    let offset = 0;
    let fileIndex = 0;
    for (const part of parts) {
      const size = part.kind === 'file' ? Number(part.size) || 0 : part.data.length;
      if (part.kind === 'file') {
        fileSpans.push({
          name: (files[fileIndex] && files[fileIndex].name) || 'file-' + (fileIndex + 1),
          start: offset,
          size,
        });
        fileIndex += 1;
      }
      offset += size;
    }
  }
  const totalBytes = parts.reduce((sum, part) => sum + (part.kind === 'file' ? part.size : part.data.length), 0);
  let sent = 0;
  let lastTick = 0;
  let startedAt = Date.now();
  const emit = (force) => {
    const now = Date.now();
    if (!force && now - lastTick < 250) return;
    lastTick = now;
    const elapsed = Math.max(0.25, (now - startedAt) / 1000);
    report({
      phase: 'upload',
      sent,
      total: totalBytes,
      percent: totalBytes ? Math.min(100, Math.round((sent / totalBytes) * 100)) : 0,
      speed: Math.round(sent / elapsed),
      files: fileSpans.map((span) => ({
        name: span.name,
        sent: Math.max(0, Math.min(span.size, sent - span.start)),
        total: span.size,
      })),
    });

  };

  report({ phase: 'prepare', current: 0, total: files.length, totalBytes });

  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error instanceof ApiError ? error : new ApiError(`上传失败：${error.message}`, 'UPLOAD_FAILED'));
    };
    const req = lib.request(
      target,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': `multipart/form-data; boundary=${boundary}`,
          'content-length': String(totalBytes),
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('error', fail);
        res.on('end', () => {
          if (settled) return;
          settled = true;
          let payload = null;
          try {
            payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch {
            payload = null;
          }
          if (res.statusCode < 200 || res.statusCode >= 300 || !payload || payload.ok !== true) {
            return reject(
              new ApiError(
                (payload && payload.message) || `上传失败（HTTP ${res.statusCode}）`,
                (payload && payload.code) || `HTTP_${res.statusCode}`,
                res.statusCode
              )
            );
          }
          report({ phase: 'done', sent: totalBytes, total: totalBytes, percent: 100, speed: 0 });
          resolve(payload.data);
        });
      }
    );

    const startedWall = Date.now();
    if (uploadId) activePackageUploads.set(uploadId, { req, cancelled: false });
    req.on('close', () => {
      if (uploadId) activePackageUploads.delete(uploadId);
    });
    req.setTimeout(90000, () => req.destroy(new ApiError('上传超时：连接 90 秒没有进展', 'TIMEOUT')));
    req.on('error', fail);
    req.on('response', () => {
      startedAt = Date.now();
    });

    const writeBuffer = (buffer) =>
      new Promise((res, rej) => {
        if (settled) return rej(new Error('aborted'));
        sent += buffer.length;
        emit(false);
        if (req.write(buffer)) res();
        else req.once('drain', res);
      });

    const writeFile = (absolute) =>
      new Promise((res, rej) => {
        const fsStream = require('fs').createReadStream(absolute);
        const onDrain = () => fsStream.resume();
        req.on('drain', onDrain);
        fsStream.on('data', (chunk) => {
          if (settled) return;
          sent += chunk.length;
          emit(false);
          if (!req.write(chunk)) fsStream.pause();
        });
        fsStream.on('end', () => {
          req.removeListener('drain', onDrain);
          res();
        });
        fsStream.on('error', rej);
      });

    (async () => {
      try {
        for (const part of parts) {
          if (settled) return;
          if (part.kind === 'file') await writeFile(part.absolute);
          else await writeBuffer(part.data);
          if (Date.now() - startedWall > 30 * 60 * 1000) throw new Error('上传超过 30 分钟');
        }
        req.end();
      } catch (err) {
        req.destroy();
        fail(err);
      }
    })();
  });
}

/** 下载资源为 Buffer，供主进程校验 sha256 后写入模组目录 */
async function downloadAsset(settings, token, id) {
  const base = normalizeBase(settings && settings.apiBaseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);

  try {
    const res = await fetch(`${base}/api/assets/${id}/download`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
      signal: controller.signal,
    });

    if (!res.ok) {
      let message = `下载失败（HTTP ${res.status}）`;
      try {
        const payload = await res.json();
        if (payload && payload.message) message = payload.message;
      } catch {
        /* 非 JSON 响应 */
      }
      throw new ApiError(message, `HTTP_${res.status}`, res.status);
    }

    return Buffer.from(await res.arrayBuffer());
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err.name === 'AbortError') throw new ApiError('下载超时', 'TIMEOUT');
    throw new ApiError(`下载失败：${err.message}`, 'DOWNLOAD_FAILED');
  } finally {
    clearTimeout(timer);
  }
}

/** 下载整包里的单个文件 */
async function downloadAssetFile(settings, token, id, fileId) {
  const base = normalizeBase(settings && settings.apiBaseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 180000);
  try {
    const res = await fetch(`${base}/api/assets/${id}/files/${fileId}`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
      signal: controller.signal,
    });
    if (!res.ok) {
      let message = `下载失败（HTTP ${res.status}）`;
      try {
        const payload = await res.json();
        if (payload && payload.message) message = payload.message;
      } catch {
        /* 非 JSON */
      }
      throw new ApiError(message, `HTTP_${res.status}`, res.status);
    }
    return Buffer.from(await res.arrayBuffer());
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err.name === 'AbortError') throw new ApiError('下载超时', 'TIMEOUT');
    throw new ApiError(`下载失败：${err.message}`, 'DOWNLOAD_FAILED');
  } finally {
    clearTimeout(timer);
  }
}

const trackAssetDownload = (settings, token, id) =>
  request(settings, { method: 'POST', path: `/api/assets/${id}/downloads`, token });
const assetTags = (settings) => request(settings, { path: '/api/assets/tags' });
const assetCollections = (settings) => request(settings, { path: '/api/assets/collections' });
const assetCollection = (settings, slug) => request(settings, { path: `/api/assets/collections/${encodeURIComponent(slug)}` });
const myAssets = (settings, token) => request(settings, { path: '/api/assets/mine', token });
const assetAuthor = (settings, id) => request(settings, { path: `/api/authors/${id}` });
const rateAsset = (settings, token, id, stars) =>
  request(settings, { method: 'POST', path: `/api/assets/${id}/rating`, token, body: { stars } });
const assetComments = (settings, id, params) =>
  request(settings, { path: `/api/assets/${id}/comments${queryString(params)}` });
const postAssetComment = (settings, token, id, body) =>
  request(settings, { method: 'POST', path: `/api/assets/${id}/comments`, token, body: { body } });
const deleteAssetComment = (settings, token, id, commentId) =>
  request(settings, { method: 'DELETE', path: `/api/assets/${id}/comments/${commentId}`, token });
const reportAsset = (settings, token, id, reason) =>
  request(settings, { method: 'POST', path: `/api/assets/${id}/reports`, token, body: { reason } });
const updateAsset = (settings, token, id, patch) =>
  request(settings, { method: 'PATCH', path: `/api/assets/${id}`, token, body: patch });
const deleteAsset = (settings, token, id) =>
  request(settings, { method: 'DELETE', path: `/api/assets/${id}`, token });
const setAssetFeatured = (settings, token, id, featured) =>
  request(settings, { method: 'PATCH', path: `/api/assets/${id}/featured`, token, body: { featured } });
const setAssetVisibility = (settings, token, id, hidden) =>
  request(settings, { method: 'POST', path: `/api/assets/${id}/visibility`, token, body: { hidden } });
const setAssetVersionStatus = (settings, token, id, version, status, note) =>
  request(settings, {
    method: 'PATCH',
    path: `/api/assets/${id}/versions/${encodeURIComponent(version)}/status`,
    token,
    body: { status, note },
  });
const adminAssetVersions = (settings, token, status) =>
  request(settings, { path: `/api/admin/asset-versions${queryString({ status })}`, token });
const adminAssetReports = (settings, token, status) =>
  request(settings, { path: `/api/admin/asset-reports${queryString({ status })}`, token });
const resolveAssetReport = (settings, token, id, status) =>
  request(settings, { method: 'PATCH', path: `/api/admin/asset-reports/${id}`, token, body: { status } });
const adminCollections = (settings, token) => request(settings, { path: '/api/admin/asset-collections', token });
const adminCreateCollection = (settings, token, body) =>
  request(settings, { method: 'POST', path: '/api/admin/asset-collections', token, body });
const adminUpdateCollection = (settings, token, id, body) =>
  request(settings, { method: 'PATCH', path: `/api/admin/asset-collections/${id}`, token, body });
const adminDeleteCollection = (settings, token, id) =>
  request(settings, { method: 'DELETE', path: `/api/admin/asset-collections/${id}`, token });
const adminAddCollectionItem = (settings, token, id, assetId, sort) =>
  request(settings, {
    method: 'POST',
    path: `/api/admin/asset-collections/${id}/items`,
    token,
    body: { assetId, sort },
  });
const adminRemoveCollectionItem = (settings, token, id, assetId) =>
  request(settings, { method: 'DELETE', path: `/api/admin/asset-collections/${id}/items/${assetId}`, token });

/* ---------------- 管理台 ---------------- */

const adminOverview = (settings, token) => request(settings, { path: '/api/admin/overview', token });
/** 能力矩阵：界面按能力显示，不按角色猜。老服务端没有这个接口，调用方自己回落。 */
const adminCapabilities = (settings, token) => request(settings, { path: '/api/admin/capabilities', token });
const adminOccupancy = (settings, token) => request(settings, { path: '/api/admin/occupancy', token });
const adminInvites = (settings, token) => request(settings, { path: '/api/admin/invites', token });
const adminCreateInvites = (settings, token, count) =>
  request(settings, { method: 'POST', path: '/api/admin/invites', token, body: { count } });
const adminToggleInvites = (settings, token, enabled) =>
  request(settings, { method: 'POST', path: '/api/admin/invites/toggle', token, body: { enabled } });
const adminDisableInvite = (settings, token, code) =>
  request(settings, { method: 'POST', path: '/api/admin/invites/disable', token, body: { code } });

const adminUsers = (settings, token, params) =>
  request(settings, { path: `/api/admin/users${queryString(params)}`, token });

const adminUpdateUser = (settings, token, id, patch) =>
  request(settings, { method: 'PATCH', path: `/api/admin/users/${id}`, token, body: patch });

const adminKickUser = (settings, token, id) =>
  request(settings, { method: 'POST', path: `/api/admin/users/${id}/kick`, token });

const adminResetPassword = (settings, token, id) =>
  request(settings, { method: 'POST', path: `/api/admin/users/${id}/reset-password`, token });

const adminDeleteUser = (settings, token, id) =>
  request(settings, { method: 'DELETE', path: `/api/admin/users/${id}`, token });

const adminAssets = (settings, token, status) =>
  request(settings, { path: `/api/admin/assets${queryString({ status })}`, token });

const adminAudit = (settings, token, params) =>
  request(settings, { path: `/api/admin/audit${queryString(params)}`, token });

const adminReports = (settings, token, params) =>
  request(settings, { path: `/api/admin/reports${queryString(params)}`, token });

const adminPullEvents = (settings, token) =>
  request(settings, { path: '/api/admin/pull-events', token });

const adminReport = (settings, token, id) =>
  request(settings, { path: `/api/admin/reports/${id}`, token });

const adminReportAction = (settings, token, id, body) =>
  request(settings, { method: 'POST', path: `/api/admin/reports/${id}/action`, token, body });

const adminUserSanctions = (settings, token, userId) =>
  request(settings, { path: `/api/admin/users/${userId}/sanctions`, token });

const adminRevokeSanction = (settings, token, id) =>
  request(settings, { method: 'POST', path: `/api/admin/sanctions/${id}/revoke`, token });

const adminTransferOwner = (settings, token, userId) =>
  request(settings, { method: 'POST', path: '/api/admin/owner/transfer', token, body: { userId } });

const adminPlatform = (settings, token) =>
  request(settings, { path: '/api/admin/platform', token });

const adminUpdatePlatform = (settings, token, patch) =>
  request(settings, { method: 'PATCH', path: '/api/admin/platform', token, body: patch });

const adminServers = (settings, token) => request(settings, { path: '/api/admin/servers', token });
const adminCreateServer = (settings, token, body) =>
  request(settings, { method: 'POST', path: '/api/admin/servers', token, body });
const adminUpdateServer = (settings, token, serverKey, patch) =>
  request(settings, {
    method: 'PATCH',
    path: `/api/admin/servers/${encodeURIComponent(serverKey)}`,
    token,
    body: patch,
  });

const ranksList = (settings) => request(settings, { path: '/api/ranks' });
const adminRanks = (settings, token) => request(settings, { path: '/api/admin/ranks', token });
const adminSaveRanks = (settings, token, ranks) =>
  request(settings, { method: 'PUT', path: '/api/admin/ranks', token, body: { ranks } });

/* ---------------- 社交：在线状态 / 大厅频道 ---------------- */

const pingPresence = (settings, token, payload) =>
  request(settings, { method: 'POST', path: '/api/presence', token, body: payload });

const presenceList = (settings, token) => request(settings, { path: '/api/presence', token });

/** 成员名册：游标分页（cursor = 上一页最后一条的 user id，limit = 每页条数） */
const membersList = (settings, token, params) =>
  request(settings, { path: `/api/members${queryString(params)}`, token });
/** 轻量在线状态：同样支持游标分页，只回状态字段 */
const membersPresence = (settings, token, params) =>
  request(settings, { path: `/api/members/presence${queryString(params)}`, token });
const memberDetail = (settings, token, id) =>
  request(settings, { path: `/api/members/${encodeURIComponent(id)}`, token });
const setCombatLevel = (settings, token, id, combatLevel) =>
  request(settings, {
    method: 'PATCH',
    path: `/api/members/${encodeURIComponent(id)}/combat-level`,
    token,
    body: { combatLevel },
  });
const setMemberStatus = (settings, token, text) =>
  request(settings, { method: 'PUT', path: '/api/members/me/status', token, body: { text } });
const economySummary = (settings, token) =>
  request(settings, { path: '/api/economy/summary', token });

const rankedState = (settings, token, mode) =>
  request(settings, { path: `/api/ranked/state${queryString({ mode })}`, token });
const rankedQueue = (settings, token, mode) =>
  request(settings, { method: 'POST', path: '/api/ranked/queue', token, body: { mode } });
const rankedCancel = (settings, token, matchId, mode) =>
  request(settings, { method: 'POST', path: '/api/ranked/cancel', token, body: { matchId, mode } });
const rankedReady = (settings, token) =>
  request(settings, { method: 'POST', path: '/api/ranked/ready', token });
const rankedBet = (settings, token, matchId, team, amount) =>
  request(settings, {
    method: 'POST',
    path: '/api/ranked/bet',
    token,
    body: { matchId, team, amount },
  });
const rankedSpectate = (settings, token, matchId) =>
  request(settings, { method: 'POST', path: '/api/ranked/spectate', token, body: { matchId } });
const rankedFinish = (settings, token, matchId, winner) =>
  request(settings, { method: 'POST', path: '/api/ranked/finish', token, body: { matchId, winner } });
const rankedLeaderboard = (settings, token, limit, mode) =>
  request(settings, { path: `/api/ranked/leaderboard${queryString({ limit: limit || 20, mode })}`, token });
const rankedHistory = (settings, token, limit, mode) =>
  request(settings, { path: `/api/ranked/history${queryString({ limit: limit || 10, mode })}`, token });

const rankedSettle = (settings, token, payload) =>
  request(settings, { method: 'POST', path: '/api/ranked/settle', token, body: payload });

/* ---------------- 约战房间 ---------------- */

const challengeState = (settings, token) => request(settings, { path: '/api/challenges', token });
const challengeCreate = (settings, token, body) =>
  request(settings, { method: 'POST', path: '/api/challenges', token, body });
const challengeJoin = (settings, token, id, password) =>
  request(settings, {
    method: 'POST',
    path: `/api/challenges/${id}/join`,
    token,
    body: password ? { password } : undefined,
  });
const challengeLeave = (settings, token, id) =>
  request(settings, { method: 'POST', path: `/api/challenges/${id}/leave`, token });
const challengeClose = (settings, token, id) =>
  request(settings, { method: 'POST', path: `/api/challenges/${id}/close`, token });
const challengeTransfer = (settings, token, id, userId) =>
  request(settings, { method: 'POST', path: `/api/challenges/${id}/transfer`, token, body: { userId } });
const challengeHistory = (settings, token, limit) =>
  request(settings, { path: `/api/challenges/history?limit=${encodeURIComponent(limit || 20)}`, token });
const challengeInvite = (settings, token, id, userId) =>
  request(settings, { method: 'POST', path: `/api/challenges/${id}/invite`, token, body: { userId } });
const challengeRespond = (settings, token, id, action) =>
  request(settings, {
    method: 'POST',
    path: `/api/challenges/invites/${id}/respond`,
    token,
    body: { action },
  });
const challengeReady = (settings, token, id, ready = true) =>
  request(settings, { method: 'POST', path: `/api/challenges/${id}/ready`, token, body: { ready } });
const challengeTeam = (settings, token, id, team) =>
  request(settings, { method: 'POST', path: `/api/challenges/${id}/team`, token, body: { team } });
const challengeStart = (settings, token, id) =>
  request(settings, { method: 'POST', path: `/api/challenges/${id}/start`, token });
const challengeSpectate = (settings, token, id) =>
  request(settings, { method: 'POST', path: `/api/challenges/${id}/spectate`, token });
const challengeLeaveSpectate = (settings, token, id) =>
  request(settings, { method: 'DELETE', path: `/api/challenges/${id}/spectate`, token });

const challengeRematch = (settings, token, id) =>
  request(settings, { method: 'POST', path: `/api/challenges/${id}/rematch`, token });
const challengeQueueJoin = (settings, token, serverKey, kind = 'challenge') =>
  request(settings, { method: 'POST', path: '/api/queue', token, body: { serverKey, kind } });
const challengeQueueLeave = (settings, token, serverKey) =>
  request(settings, { method: 'DELETE', path: `/api/queue?serverKey=${encodeURIComponent(serverKey)}`, token });
const challengeQueue = (settings, token, serverKey) =>
  request(settings, { path: `/api/queue?serverKey=${encodeURIComponent(serverKey)}`, token });

const chatList = (settings, token, after) =>
  request(settings, { path: `/api/chat${queryString({ after })}`, token });

const chatSend = (settings, token, body) =>
  request(settings, { method: 'POST', path: '/api/chat', token, body: { body } });

const chatState = (settings, token) => request(settings, { path: '/api/chat/state', token });

const chatRead = (settings, token, messageId) =>
  request(settings, { method: 'POST', path: '/api/chat/read', token, body: { messageId } });

const chatReport = (settings, token, messageId, reason) =>
  request(settings, {
    method: 'POST',
    path: `/api/chat/messages/${messageId}/report`,
    token,
    body: { reason },
  });

// ---- 私聊 ----
const dmSummary = (settings, token) => request(settings, { path: '/api/dm/summary', token });
const dmConversations = (settings, token) =>
  request(settings, { path: '/api/dm/conversations', token });
const dmStart = (settings, token, userId) =>
  request(settings, {
    method: 'POST',
    path: '/api/dm/conversations',
    token,
    body: { userId },
  });
const dmMessages = (settings, token, id, after = 0, limit = 50) =>
  request(settings, {
    path: `/api/dm/conversations/${id}/messages${queryString({ after, limit })}`,
    token,
  });
const dmSend = (settings, token, id, body) =>
  request(settings, {
    method: 'POST',
    path: `/api/dm/conversations/${id}/messages`,
    token,
    body: { body },
  });
const dmRead = (settings, token, id, messageId) =>
  request(settings, {
    method: 'POST',
    path: `/api/dm/conversations/${id}/read`,
    token,
    body: messageId ? { messageId } : {},
  });
const dmTyping = (settings, token, id) =>
  request(settings, { method: 'POST', path: `/api/dm/conversations/${id}/typing`, token });
const dmBlock = (settings, token, id, blocked) =>
  request(settings, {
    method: 'POST',
    path: `/api/dm/conversations/${id}/block`,
    token,
    body: { blocked },
  });
const dmReport = (settings, token, messageId, reason) =>
  request(settings, {
    method: 'POST',
    path: `/api/dm/messages/${messageId}/report`,
    token,
    body: { reason },
  });

const updateProfile = (settings, token, patch) =>
  request(settings, { method: 'PATCH', path: '/api/me', token, body: patch });

const titles = (settings, token) => request(settings, { path: '/api/titles', token });
const createTitle = (settings, token, body) =>
  request(settings, { method: 'POST', path: '/api/titles', token, body });
const updateTitle = (settings, token, id, body) =>
  request(settings, { method: 'PATCH', path: `/api/titles/${id}`, token, body });
const removeTitle = (settings, token, id) =>
  request(settings, { method: 'DELETE', path: `/api/titles/${id}`, token });
const assignTitle = (settings, token, userId, titleId) =>
  request(settings, {
    method: 'PATCH',
    path: '/api/assign-title',
    token,
    body: { userId, titleId },
  });

module.exports = {
  cancelAssetUpload,
  ApiError,
  normalizeBase,
  health,
  config,
  releasesList,
  register,
  login,
  logout,
  me,
  forgotSend,
  forgotVerify,
  forgotReset,
  bindEmailCode,
  bindEmail,
  twoFactorVerify,
  totpSetup,
  totpEnable,
  totpDisable,
  listSessions,
  revokeSession,
  revokeOtherSessions,
  stats,
  servers,
  lookupServer,
  serverDetail,
  serversClaim,
  serversClaimVerify,
  serversMine,
  serversMineSettings,
  serversClaimRevoke,
  pluginObservability,
  launchToken,
  launchReport,
  favoritesList,
  favoritesSet,
  favoriteAdd,
  favoriteRemove,
  assets,
  assetDetail,
  setAssetStatus,
  uploadAsset,
  uploadAssetPackage,
  downloadAsset,
  downloadAssetFile,
  trackAssetDownload,
  assetTags,
  assetCollections,
  assetCollection,
  myAssets,
  assetAuthor,
  rateAsset,
  assetComments,
  postAssetComment,
  deleteAssetComment,
  reportAsset,
  updateAsset,
  deleteAsset,
  setAssetFeatured,
  setAssetVisibility,
  setAssetVersionStatus,
  adminAssetVersions,
  adminAssetReports,
  resolveAssetReport,
  adminCollections,
  adminCreateCollection,
  adminUpdateCollection,
  adminDeleteCollection,
  adminAddCollectionItem,
  adminRemoveCollectionItem,
  adminOverview,
  adminCapabilities,
  adminOccupancy,
  adminInvites,
  adminCreateInvites,
  adminToggleInvites,
  adminDisableInvite,
  adminUsers,
  adminUpdateUser,
  adminKickUser,
  adminResetPassword,
  adminDeleteUser,
  adminAssets,
  adminAudit,
  adminReports,
  adminPullEvents,
  adminReport,
  adminReportAction,
  adminUserSanctions,
  adminRevokeSanction,
  adminTransferOwner,
  adminPlatform,
  adminUpdatePlatform,
  adminServers,
  adminCreateServer,
  adminUpdateServer,
  ranksList,
  adminRanks,
  adminSaveRanks,
  pingPresence,
  presenceList,
  membersList,
  membersPresence,
  memberDetail,
  setCombatLevel,
  setMemberStatus,
  economySummary,
  rankedState,
  rankedQueue,
  rankedCancel,
  rankedReady,
  rankedBet,
  rankedSpectate,
  rankedFinish,
  rankedLeaderboard,
  rankedHistory,
  rankedSettle,
  challengeState,
  challengeCreate,
  challengeJoin,
  challengeLeave,
  challengeClose,
  challengeTransfer,
  challengeHistory,
  challengeInvite,
  challengeRespond,
  challengeReady,
  challengeTeam,
  challengeStart,
  challengeSpectate,
  challengeLeaveSpectate,
  challengeRematch,
  challengeQueueJoin,
  challengeQueueLeave,
  challengeQueue,
  chatList,
  chatSend,
  chatState,
  chatRead,
  chatReport,
  dmSummary,
  dmConversations,
  dmStart,
  dmMessages,
  dmSend,
  dmRead,
  dmTyping,
  dmBlock,
  dmReport,
  updateProfile,
  titles,
  createTitle,
  updateTitle,
  removeTitle,
  assignTitle,
};
