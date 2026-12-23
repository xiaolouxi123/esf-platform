// 接口客户端。
//
// 两种数据源，同一套调用：
//   正式版：同源 fetch，Bearer JWT 放 sessionStorage（刷新页面不掉线，关掉标签页即失效）
//   审核版：lib/demo.js 里的内存数据，不连后端，界面顶部有醒目标注
//
// 正式构建里 __DEMO__ 是编译期常量 false：演示模块用动态 import 挂在 if (IS_DEMO) 后面，
// 打包时整段被删掉，产物里没有演示数据、模拟接口与视角切换；也不能靠地址栏参数切到演示模式。

import { toQuery } from './format';

import { ApiError } from './errors';

// 正式构建里这个模块被 vite.config.js 的插件换成空壳（没有任何语句），配合下面的编译期常量，
// 整段演示代码会被摇掉：产物里既没有演示数据，也没有模拟接口。
import * as demoModule from './demo';

export { ApiError };

export const IS_DEMO = __DEMO__;

const loadDemo = __DEMO__ ? () => Promise.resolve(demoModule) : null;
async function demo() {
  if (!loadDemo) throw new Error('演示模块不在正式构建里');
  return loadDemo();
}

const TOKEN_KEY = 'esf.admin.token';

export function getToken() {
  return IS_DEMO ? 'demo' : sessionStorage.getItem(TOKEN_KEY) || '';
}

export function setToken(token) {
  if (IS_DEMO) return;
  if (token) sessionStorage.setItem(TOKEN_KEY, token);
  else sessionStorage.removeItem(TOKEN_KEY);
}

function authHeaders() {
  const token = getToken();
  return token ? { authorization: 'Bearer ' + token } : {};
}

export async function request(method, path, options) {
  const opts = options || {};
  if (IS_DEMO) {
    const m = await demo();
    return m.demoRequest(method, path, opts);
  }

  const res = await fetch(path + toQuery(opts.query), {
    method,
    headers: {
      ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...authHeaders(),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });

  const json = await res.json().catch(() => null);
  if (res.status === 401 && getToken()) {
    setToken('');
    window.dispatchEvent(new Event('esf:unauthorized'));
  }
  // 管理员重置过密码：除了改密码 / 登出 / 读资料，其它的都会被服务端这样拒绝。
  if (res.status === 403 && json && json.code === 'PASSWORD_CHANGE_REQUIRED') {
    window.dispatchEvent(new Event('esf:password-change-required'));
  }
  if (!res.ok || !json || json.ok === false) {
    throw new ApiError(res.status, (json && json.code) || 'HTTP_' + res.status, (json && json.message) || '请求失败（' + res.status + '）');
  }
  return json.data;
}

function triggerDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 导出审计日志：CSV / JSON。走 fetch 是因为下载链接带不了 Bearer 头。 */
export async function downloadAudit(query, format) {
  const fileName = format === 'json' ? 'esf-audit.json' : 'esf-audit.csv';
  if (IS_DEMO) {
    const m = await demo();
    triggerDownload(m.demoDownloadAudit(query, format), fileName);
    return;
  }
  const res = await fetch('/api/admin/audit/export' + toQuery({ ...query, format }), { headers: authHeaders() });
  if (!res.ok) {
    const json = await res.json().catch(() => null);
    throw new ApiError(res.status, (json && json.code) || 'HTTP_' + res.status, (json && json.message) || '导出失败');
  }
  triggerDownload(await res.blob(), fileName);
}

/** 上传更新包：XHR 才能拿到进度 */
export function uploadUpdate(fileName, file, onProgress) {
  if (IS_DEMO) return demo().then((m) => m.demoUpload(fileName, file, onProgress));
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/admin/update-upload' + toQuery({ name: fileName }));
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    const token = getToken();
    if (token) xhr.setRequestHeader('authorization', 'Bearer ' + token);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      let json = null;
      try {
        json = JSON.parse(xhr.responseText);
      } catch {
        json = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && json && json.ok !== false) resolve(json.data);
      else reject(new ApiError(xhr.status, (json && json.code) || 'HTTP_' + xhr.status, (json && json.message) || '上传失败'));
    };
    xhr.onerror = () => reject(new ApiError(0, 'NETWORK', '网络中断，上传失败'));
    xhr.send(file);
  });
}

const enc = encodeURIComponent;

export const api = {
  // 登录
  // client: 'admin-console' → 服务端发值班台会话（单独受众 + 更短有效期，不做 refresh）
  login: (username, password) => request('POST', '/api/auth/login', { body: { username, password, client: 'admin-console' } }),
  verify2fa: (challengeToken, code) => request('POST', '/api/auth/2fa/verify', { body: { challengeToken, code } }),
  logout: () => request('POST', '/api/auth/logout'),
  me: () => request('GET', '/api/me'),
  changePassword: (oldPassword, newPassword) => request('PATCH', '/api/me', { body: { oldPassword, newPassword } }),
  capabilities: () => request('GET', '/api/admin/capabilities'),

  // 概览与房间
  overview: () => request('GET', '/api/admin/overview'),
  rooms: () => request('GET', '/api/admin/rooms'),
  resetRoom: (serverKey, body) => request('POST', '/api/admin/rooms/' + enc(serverKey) + '/reset', { body }),
  cancelMatch: (id, body) => request('POST', '/api/admin/matches/' + id + '/cancel', { body }),
  closeTickets: (body) => request('POST', '/api/admin/tickets/close', { body }),
  kickFromRoom: (serverKey, body) => request('POST', '/api/admin/rooms/' + enc(serverKey) + '/kick', { body }),
  servers: () => request('GET', '/api/admin/servers'),
  addServer: (body) => request('POST', '/api/admin/servers', { body }),
  patchServer: (serverKey, body) => request('PATCH', '/api/admin/servers/' + enc(serverKey), { body }),

  // 玩家与账号
  users: (query) => request('GET', '/api/admin/users', { query }),
  userDetail: (id) => request('GET', '/api/admin/users/' + id),
  patchUser: (id, body) => request('PATCH', '/api/admin/users/' + id, { body }),
  batchUsers: (body) => request('POST', '/api/admin/users/batch', { body }),
  resetPassword: (id) => request('POST', '/api/admin/users/' + id + '/reset-password'),
  kickUser: (id) => request('POST', '/api/admin/users/' + id + '/kick'),
  deleteUser: (id) => request('DELETE', '/api/admin/users/' + id),
  reports: (query) => request('GET', '/api/admin/reports', { query }),
  reportAction: (id, body) => request('POST', '/api/admin/reports/' + id + '/action', { body }),
  revokeSanction: (id) => request('POST', '/api/admin/sanctions/' + id + '/revoke'),

  // 资源审核
  assetQueue: (query) => request('GET', '/api/admin/assets/queue', { query }),
  assetDetail: (id) => request('GET', '/api/admin/assets/queue/' + id),
  batchReviewAssets: (body) => request('POST', '/api/admin/assets/batch-review', { body }),
  pendingVersions: (status) => request('GET', '/api/admin/asset-versions', { query: { status } }),
  batchReviewVersions: (body) => request('POST', '/api/admin/asset-versions/batch-review', { body }),
  searchAssets: (query) => request('GET', '/api/admin/assets/search', { query }),
  batchFeatured: (body) => request('POST', '/api/admin/assets/batch-featured', { body }),
  batchVisibility: (body) => request('POST', '/api/admin/assets/batch-visibility', { body }),
  assetReviews: (query) => request('GET', '/api/admin/asset-reviews', { query }),
  collections: () => request('GET', '/api/admin/asset-collections'),
  createCollection: (body) => request('POST', '/api/admin/asset-collections', { body }),
  patchCollection: (id, body) => request('PATCH', '/api/admin/asset-collections/' + id, { body }),
  deleteCollection: (id) => request('DELETE', '/api/admin/asset-collections/' + id),
  collectionItems: (id) => request('GET', '/api/admin/asset-collections/' + id + '/items'),
  addCollectionItem: (id, body) => request('POST', '/api/admin/asset-collections/' + id + '/items', { body }),
  removeCollectionItem: (id, assetId) => request('DELETE', '/api/admin/asset-collections/' + id + '/items/' + assetId),
  assetReports: (status) => request('GET', '/api/admin/asset-reports', { query: { status } }),
  handleAssetReport: (id, status) => request('PATCH', '/api/admin/asset-reports/' + id, { body: { status } }),

  // 公告与版本
  platform: () => request('GET', '/api/admin/platform'),
  patchPlatform: (body) => request('PATCH', '/api/admin/platform', { body }),
  notices: (query) => request('GET', '/api/admin/notices', { query }),
  restoreNotice: (id, note) => request('POST', '/api/admin/notices/' + id + '/restore', { body: { note } }),
  releases: (query) => request('GET', '/api/admin/releases', { query }),
  createRelease: (body) => request('POST', '/api/admin/releases', { body }),
  patchRelease: (id, body) => request('PATCH', '/api/admin/releases/' + id, { body }),
  deleteRelease: (id) => request('DELETE', '/api/admin/releases/' + id),
  publishRelease: (id, setLatest) => request('POST', '/api/admin/releases/' + id + '/publish', { body: { setLatest } }),
  updateFiles: () => request('GET', '/api/admin/updates/files'),
  verifyUpdate: () => request('GET', '/api/admin/updates/verify'),

  // 运维日志
  audit: (query) => request('GET', '/api/admin/audit', { query }),
  auditFacets: () => request('GET', '/api/admin/audit/facets'),
  events: (query) => request('GET', '/api/admin/events', { query }),
};
