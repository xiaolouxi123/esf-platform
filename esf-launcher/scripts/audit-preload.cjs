/**
 * 审计用假 electronAPI。
 *
 * 在 scripts/mock-preload.cjs 的基础上补齐 0.6.65 新增的接口面（私聊、举报治理、
 * 资源库 v2、管理台新分区、2FA/会话、更新安装等），并对没有显式实现的调用返回安全空值，
 * 同时把未实现的调用打到 console，方便 capture 脚本发现缺口。
 *
 * 只给 scripts/audit-capture.cjs 用，不参与打包。
 */
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { contextBridge } = require('electron');

/* 场景通过 URL 参数传进来（单窗口多次 loadFile，避免多窗口竞态）：
   index.html?audit=<scenario>&state=<login|dashboard> */
try {
  const params = new URLSearchParams(window.location.search);
  const audit = params.get('audit');
  if (audit) {
    process.env.MOCK_SCENARIO = audit;
    process.env.MOCK_STATE = params.get('state') || 'dashboard';
    process.env.MOCK_ROLE = params.get('role') || 'owner';
  }
} catch {
  /* 拿不到 location 就用外部环境变量 */
}

const captured = {};
const origLoad = Module._load;
Module._load = function patched(request, parent, isMain) {
  const exported = origLoad.apply(this, arguments);
  if (request === 'electron') {
    return Object.assign({}, exported, {
      contextBridge: {
        exposeInMainWorld: (key, value) => {
          captured[key] = value;
        },
      },
    });
  }
  return exported;
};
require('./mock-preload.cjs');
Module._load = origLoad;

const base = captured.electronAPI || {};
const scenario = process.env.MOCK_SCENARIO || 'dashboard';
/* 模拟线上仍是旧版：/members/presence 不含新增字段；用来验证 800ms 轮询不会冲掉本地选择。 */
const legacyPresenceServer = scenario === 'presence-legacy';

/* 每个场景都要干净状态：更新公告弹窗等被 localStorage 记忆挡住 */
try {
  localStorage.clear();
} catch {
  /* 拿不到 localStorage 就算了 */
}

const now = Date.now();
const iso = (min) => new Date(now - min * 60000).toISOString();
const noop = async () => ({});
const off = () => () => {};
const auditLaunchJoinCalls = [];

const me = {
  id: 2,
  username: 'demo',
  gameName: '测试玩家',
  avatar: '🐉',
  avatarUrl: '',
  titleId: 1,
  role: process.env.MOCK_ROLE || 'owner',
  combatLevel: 2,
  coins: 128,
};
const peers = [
  { id: 6, username: 'yun', gameName: 'yun', avatar: '🥋', titleId: 2, role: 'admin', combatLevel: 4 },
  { id: 10, username: 'goku', gameName: '悟空', avatar: '🐒', titleId: 4, role: 'creator', combatLevel: 3 },
  { id: 9, username: 'krillin', gameName: '克林', avatar: '', titleId: 5, role: 'user', combatLevel: 0 },
];

/* ---------------- 私聊 ---------------- */
const dmThreads = {
  501: {
    peer: peers[0],
    unread: 2,
    messages: [
      { id: 9001, senderId: 6, body: '晚上 8 点打 2v2 吗？', createdAt: iso(22) },
      { id: 9002, senderId: 2, body: '来，我先去约战开房', createdAt: iso(20) },
      { id: 9003, senderId: 6, body: '好，房号发我，我直接进', createdAt: iso(18) },
    ],
  },
  502: {
    peer: peers[1],
    unread: 0,
    messages: [
      { id: 9101, senderId: 10, body: '新模型包传上去了，等审核', createdAt: iso(180) },
      { id: 9102, senderId: 2, body: '收到，我明天看', createdAt: iso(170) },
    ],
  },
  503: {
    peer: peers[2],
    unread: 1,
    messages: [{ id: 9201, senderId: 9, body: '带新手吗？', createdAt: iso(640) }],
  },
};
const dmConversations = () =>
  Object.entries(dmThreads).map(([id, thread]) => ({
    id: Number(id),
    peer: thread.peer,
    unread: thread.unread,
    lastMessage: {
      body: thread.messages[thread.messages.length - 1].body,
      createdAt: thread.messages[thread.messages.length - 1].createdAt,
      mine: Number(thread.messages[thread.messages.length - 1].senderId) === Number(me.id),
    },
  }));

/* ---------------- 成员 ---------------- */
const memberRows = [
  {
    id: 2,
    username: 'demo',
    gameName: '测试玩家',
    avatar: '🐉',
    titleId: 1,
    role: 'owner',
    combatLevel: 2,
    online: true,
    state: 'lobby',
    statusText: '',
    sessions: 12,
    totalSeconds: 19800,
    createdAt: iso(60 * 24 * 30),
    lastLoginAt: iso(60),
  },
  {
    id: 6,
    username: 'yun',
    gameName: 'yun',
    avatar: '🥋',
    titleId: 2,
    role: 'admin',
    combatLevel: 4,
    online: true,
    state: 'ingame',
    statusText: '',
    challenge: { status: 'live', mode: '2v2', map: 'ape_foreshadow', ready: true },
    serverKey: 'fcx-1v1-1',
    serverName: '[ESF-FCX]单挑房[1]',
    serverMap: 'ape_foreshadow',
    sessions: 31,
    totalSeconds: 86400,
    createdAt: iso(60 * 24 * 60),
    lastLoginAt: iso(5),
  },
  {
    id: 10,
    username: 'goku',
    gameName: '悟空',
    avatar: '🐒',
    titleId: 4,
    role: 'creator',
    combatLevel: 3,
    online: true,
    state: 'lobby',
    statusText: '在做模型',
    ranked: { status: 'queued', mode: '1v1' },
    sessions: 8,
    totalSeconds: 36000,
    createdAt: iso(60 * 24 * 20),
    lastLoginAt: iso(30),
  },
  {
    id: 7,
    username: 'xiao_k',
    gameName: '小K',
    avatar: '⚡',
    titleId: 3,
    role: 'ops',
    combatLevel: 1,
    online: true,
    state: 'lobby',
    statusText: '',
    sessions: 20,
    totalSeconds: 72000,
    createdAt: iso(60 * 24 * 45),
    lastLoginAt: iso(120),
  },
  {
    id: 9,
    username: 'krillin',
    gameName: '克林',
    avatar: '',
    titleId: 5,
    role: 'user',
    combatLevel: 0,
    online: false,
    state: 'offline',
    statusText: '',
    sessions: 3,
    totalSeconds: 5400,
    createdAt: iso(60 * 24 * 10),
    lastLoginAt: iso(60 * 30),
  },
  {
    id: 8,
    username: 'gohan',
    gameName: '悟饭',
    avatar: '',
    titleId: 5,
    role: 'user',
    combatLevel: 1,
    online: false,
    state: 'offline',
    statusText: '',
    sessions: 1,
    totalSeconds: 1800,
    createdAt: iso(60 * 24 * 3),
    lastLoginAt: iso(60 * 50),
  },
];

/* 每个成员都带三态同步字段；在线端收到别处客户端改状态后即按 priority 显示。 */
memberRows.forEach((row) => { if (!row.presenceMode) row.presenceMode = 'online'; });
if (scenario === 'presence-remote-focus') memberRows[3].presenceMode = 'focus';
if (scenario === 'presence-remote-dnd') memberRows[3].presenceMode = 'dnd';
if (legacyPresenceServer) memberRows[0].statusText = '苦逼的程序员';

/* ---------------- 资源库 ---------------- */
const cover = (label, hue) =>
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='320' height='180'%3E%3Crect width='320' height='180' fill='%23131722'/%3E%3Ccircle cx='160' cy='90' r='52' fill='none' stroke='hsl(" +
  hue +
  ",80%,62%)' stroke-width='4'/%3E%3Ctext x='160' y='96' font-size='18' fill='%23eef1f7' text-anchor='middle' font-family='sans-serif'%3E" +
  label +
  '%3C/text%3E%3C/svg%3E';

/* 审计样张：封面优先读取 217 线上资源的原始封面文件（只读本地副本），失败时才退回占位图。 */
const auditCover = (fileName, fallbackLabel, hue) => {
  try {
    const coverPath = path.resolve(__dirname, '..', '..', 'design', 'asset-covers-2026-12-20', 'source', fileName);
    return 'data:image/png;base64,' + fs.readFileSync(coverPath).toString('base64');
  } catch {
    return cover(fallbackLabel, hue);
  }
};

/* 两条真实资源：字段与 217 线上 GET /api/assets/1、/api/assets/3 对齐。 */
const assetRows = [
  {
    id: 1, kind: 'model', name: 'GT大悟空模型', slug: 'gt', version: '1.0.0', compat: 'all',
    targetPath: 'models/player/goku/goku.mdl', description: '自主替换', tags: [], featured: false,
    fileName: 'gokugt1.mdl', fileSize: 1201324, fileCount: 1,
    sha256: 'e747c2267936d6225749bd7d42df75971ce3d0c2bc0d500727bc0df1f89c0360',
    status: 'approved', hidden: false, downloads: 19, rating: { average: 0, count: 0 }, ratingCount: 0, commentCount: 0,
    authorId: 4, authorName: 'lkyiu', authorGameName: 'Y', authorAvatar: null,
    coverUrl: auditCover('prod-cover-1.png', 'GOKU', 28), coverMime: 'image/png', coverSize: 1662831,
    createdAt: '2026-11-17T10:52:55.000Z', updatedAt: '2026-12-11T12:04:16.000Z',
    files: [{ id: 11, path: 'models/player/goku/goku.mdl', size: 1201324, sha256: 'e747c2267936d6225749bd7d42df75971ce3d0c2bc0d500727bc0df1f89c0360', mime: 'application/octet-stream' }],
    versions: [{ version: '1.0.0', changelog: '', totalSize: 1201324, fileCount: 1, status: 'approved', reviewNote: null, createdAt: '2026-11-17T10:52:55.000Z' }],
  },
  {
    id: 3, kind: 'map', name: 'pkwlz_9', slug: 'pkwlz-9', version: '1.0.0', compat: 'all',
    targetPath: 'maps/pkwlz_9.bsp', description: null, tags: ['map'], featured: false,
    fileName: 'pkwlz_9.bsp', fileSize: 1710616, fileCount: 1,
    sha256: 'a23b766258dcb1cb9dfa5e65b191458fcb1da855833f613b35d0d4cc055b182a',
    status: 'approved', hidden: false, downloads: 2, rating: { average: 0, count: 0 }, ratingCount: 0, commentCount: 0,
    authorId: 1, authorName: 'yun', authorGameName: 'yun', authorAvatar: null,
    coverUrl: auditCover('prod-cover-3.png', 'MAP', 150), coverMime: 'image/png', coverSize: 758461,
    createdAt: '2026-11-21T23:21:38.000Z', updatedAt: '2026-11-30T17:08:29.000Z',
    files: [{ id: 31, path: 'maps/pkwlz_9.bsp', size: 1710616, sha256: 'a23b766258dcb1cb9dfa5e65b191458fcb1da855833f613b35d0d4cc055b182a', mime: 'application/octet-stream' }],
    versions: [{ version: '1.0.0', changelog: '', totalSize: 1710616, fileCount: 1, status: 'approved', reviewNote: null, createdAt: '2026-11-21T23:21:38.000Z' }],
  },
  /* 模板示例：明确标注 template: true，用于展示无封面分类海报、状态与分页，不代表线上真实投稿。 */
  {
    id: 101, kind: 'sound', name: '示例：龟派气功蓄力音效', slug: 'tpl-sound', version: '1.0.0', compat: 'all',
    targetPath: 'sound/esf/kamehameha_charge.wav', description: '模板示例：展示声音分类在没有封面时的兜底海报与详情布局。',
    tags: ['技能', '音效'], featured: false, fileName: 'kamehameha_charge.wav', fileSize: 204800, fileCount: 1,
    sha256: '', status: 'approved', hidden: false, downloads: 0, rating: { average: 4.5, count: 2 }, ratingCount: 2, commentCount: 23,
    authorId: null, authorName: 'ESF 平台示例', authorGameName: 'ESF 平台示例', authorAvatar: null,
    coverUrl: null, coverMime: null, coverSize: null, template: true,
    createdAt: '2026-11-12T09:00:00.000Z', updatedAt: '2026-11-12T09:00:00.000Z',
    files: [{ id: 1011, path: 'sound/esf/kamehameha_charge.wav', size: 204800, sha256: '', mime: 'audio/wav' }],
    versions: [{ version: '1.0.0', changelog: '模板示例版本', totalSize: 204800, fileCount: 1, status: 'approved', reviewNote: null, createdAt: '2026-11-12T09:00:00.000Z' }],
  },
  {
    id: 102, kind: 'sprite', name: '示例：气功波特效贴图', slug: 'tpl-sprite', version: '1.0.0', compat: 'fcx',
    targetPath: 'sprites/kamehameha.spr', description: '模板示例：展示特效分类兜底海报，以及 FCX 兼容标记。',
    tags: ['特效'], featured: false, fileName: 'kamehameha.spr', fileSize: 131072, fileCount: 1,
    sha256: '', status: 'approved', hidden: false, downloads: 0, rating: { average: 0, count: 0 }, ratingCount: 0, commentCount: 0,
    authorId: null, authorName: 'ESF 平台示例', authorGameName: 'ESF 平台示例', authorAvatar: null,
    coverUrl: null, coverMime: null, coverSize: null, template: true,
    createdAt: '2026-11-10T09:00:00.000Z', updatedAt: '2026-11-10T09:00:00.000Z',
    files: [{ id: 1021, path: 'sprites/kamehameha.spr', size: 131072, sha256: '', mime: 'application/octet-stream' }],
    versions: [{ version: '1.0.0', changelog: '模板示例版本', totalSize: 131072, fileCount: 1, status: 'approved', reviewNote: null, createdAt: '2026-11-10T09:00:00.000Z' }],
  },
  {
    id: 103, kind: 'other', name: '示例：天空环境贴图', slug: 'tpl-other', version: '1.0.0', compat: 'evm',
    targetPath: 'gfx/env/sky.tga', description: '模板示例：展示其它分类兜底海报，以及 EVM 兼容标记。',
    tags: ['环境'], featured: false, fileName: 'sky.tga', fileSize: 65536, fileCount: 1,
    sha256: '', status: 'approved', hidden: false, downloads: 0, rating: { average: 0, count: 0 }, ratingCount: 0, commentCount: 0,
    authorId: null, authorName: 'ESF 平台示例', authorGameName: 'ESF 平台示例', authorAvatar: null,
    coverUrl: null, coverMime: null, coverSize: null, template: true,
    createdAt: '2026-11-08T09:00:00.000Z', updatedAt: '2026-11-08T09:00:00.000Z',
    files: [{ id: 1031, path: 'gfx/env/sky.tga', size: 65536, sha256: '', mime: 'image/tga' }],
    versions: [{ version: '1.0.0', changelog: '模板示例版本', totalSize: 65536, fileCount: 1, status: 'approved', reviewNote: null, createdAt: '2026-11-08T09:00:00.000Z' }],
  },
  {
    id: 104, kind: 'other', name: '示例：我的待审投稿', slug: 'tpl-mine-pending', version: '1.0.0', compat: 'all',
    targetPath: 'gfx/env/my_sky.tga', description: '模板示例：展示「我的投稿」里审核中资源的状态与作者管理入口。',
    tags: ['示例'], featured: false, fileName: 'my_sky.tga', fileSize: 40960, fileCount: 1,
    sha256: '', status: 'pending', hidden: false, downloads: 0, rating: { average: 0, count: 0 }, ratingCount: 0, commentCount: 0,
    authorId: 2, authorName: '测试玩家', authorGameName: '测试玩家', authorAvatar: '🐉',
    coverUrl: null, coverMime: null, coverSize: null, template: true,
    createdAt: '2026-11-20T09:00:00.000Z', updatedAt: '2026-11-20T09:00:00.000Z',
    files: [{ id: 1041, path: 'gfx/env/my_sky.tga', size: 40960, sha256: '', mime: 'image/tga' }],
    versions: [{ version: '1.0.0', changelog: '模板示例版本', totalSize: 40960, fileCount: 1, status: 'pending', reviewNote: null, createdAt: '2026-11-20T09:00:00.000Z' }],
  },
];

const commentStore = new Map();
commentStore.set(101, Array.from({ length: 23 }).map((_, index) => ({
  id: 500 + index,
  body: index === 0 ? '模板示例评论：卡片和兜底海报看起来很统一。' : index === 1 ? '示例评论：声音分类的波形条和底图识别度不错。' : '示例评论 #' + (index + 1) + '：用于验证评论分页与加载更多。',
  createdAt: new Date(Date.UTC(2026, 10, 14, 12, 0) - index * 3600000).toISOString(),
  userId: index % 2 === 0 ? 6 : 9,
  userName: index % 2 === 0 ? 'yun' : '克林',
  avatar: '',
})));

const receipts = [
  { id: 1, assetId: 1, slug: 'gt', version: '1.0.0', installedAt: '2026-12-15T10:00:00.000Z', targetPath: 'models/player/goku/goku.mdl', files: [{ path: 'models/player/goku/goku.mdl', size: 1201324, exists: true, backupAvailable: true }], exists: true, backupAvailable: true },
  { id: 3, assetId: 3, slug: 'pkwlz-9', version: '1.0.0', installedAt: '2026-12-16T10:00:00.000Z', targetPath: 'maps/pkwlz_9.bsp', files: [{ path: 'maps/pkwlz_9.bsp', size: 1710616, exists: true, backupAvailable: false }], exists: true, backupAvailable: false },
];

const publicRows = () => assetRows.filter((row) => row.status === 'approved' && !row.hidden);
const statsOf = (rows) => {
  const counts = { map: 0, model: 0, sound: 0, sprite: 0, other: 0 };
  let totalDownloads = 0;
  let featuredCount = 0;
  const authors = new Set();
  rows.forEach((row) => {
    const key = counts[row.kind] === undefined ? 'other' : row.kind;
    counts[key] += 1;
    totalDownloads += Number(row.downloads || 0);
    if (row.featured) featuredCount += 1;
    if (row.authorId != null) authors.add(Number(row.authorId));
  });
  return { counts, totalDownloads, authorCount: authors.size, featuredCount };
};
const sortRows = (rows, sort) => {
  const list = rows.slice();
  if (sort === 'downloads') list.sort((a, b) => (b.downloads - a.downloads) || String(b.updatedAt).localeCompare(String(a.updatedAt)));
  else if (sort === 'rating') list.sort((a, b) => ((b.rating?.average || 0) - (a.rating?.average || 0)) || ((b.rating?.count || 0) - (a.rating?.count || 0)) || String(b.updatedAt).localeCompare(String(a.updatedAt)));
  else if (sort === 'name') list.sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh'));
  else list.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return list;
};
/* ---------------- 举报治理 ---------------- */
const reports = [
  {
    id: 31,
    targetType: 'chat',
    targetId: 12,
    reason: '广告 / 拉人',
    status: 'open',
    createdAt: iso(25),
    reporter: { id: 9, gameName: '克林' },
    target: { id: 12, gameName: '路人甲' },
    action: null,
    snapshot: { body: '加群 12345 领皮肤', createdAt: iso(40), user: { id: 12, gameName: '路人甲' } },
  },
  {
    id: 30,
    targetType: 'dm',
    targetId: 15,
    reason: '骚扰',
    status: 'open',
    createdAt: iso(95),
    reporter: { id: 7, gameName: '小K' },
    target: { id: 15, gameName: '路人乙' },
    action: null,
    snapshot: { body: '你到底打不打？', createdAt: iso(110), user: { id: 15, gameName: '路人乙' } },
  },
  {
    id: 29,
    targetType: 'asset',
    targetId: 3,
    reason: '文件损坏',
    status: 'resolved',
    createdAt: iso(60 * 20),
    reporter: { id: 6, gameName: 'yun' },
    target: { id: 3, gameName: 'pkwlz_9' },
    action: 'warn',
    snapshot: null,
  },
];

/* ---------------- 组装 ---------------- */
const extensions = {
  openExternal: async () => true,
  ui: { onOpenSettings: off, onNavigate: off },
  game: { onMatchEnd: off, onState: off },

  auth: {
    me: async () => {
      if (process.env.MOCK_STATE === 'login') {
        const error = new Error('未登录');
        error.code = 'AUTH_REQUIRED';
        throw error;
      }
      return { user: me, sanctions: [] };
    },
    twoFactor: async () => ({ user: me }),
    sessions: async () => ({
      sessions: [
        { id: 's1', device: 'Windows 10 · Chrome 140', ip: '114.132.84.150', createdAt: iso(60 * 24 * 3), lastSeenAt: iso(2), current: true },
        { id: 's2', device: 'Windows 11 · Chrome 139', ip: '1.2.3.4', createdAt: iso(60 * 24 * 9), lastSeenAt: iso(60 * 30), current: false },
      ],
    }),
    revokeSession: async () => ({ ok: true }),
    revokeOtherSessions: async () => ({ ok: true, revoked: 1 }),
    totpSetup: async () => ({ secret: 'JBSWY3DPEHPK3PXP', otpauth: 'otpauth://totp/ESF:demo?secret=JBSWY3DPEHPK3PXP' }),
    totpEnable: async () => ({ ok: true }),
    totpDisable: async () => ({ ok: true }),
    bindEmailCode: async () => ({ ok: true }),
    bindEmail: async () => ({ ok: true, email: 'demo@example.com' }),
  },

  chat: {
    state: async () => ({
      channel: { id: 'lobby', name: '大厅频道', topic: '公开频道 · 所有人可见' },
      lastMessageId: 3,
      lastReadMessageId: 2,
      unread: 1,
    }),
    read: async () => ({ ok: true }),
    report: async () => ({ ok: true }),
  },

  dm: {
    conversations: async () => ({ conversations: dmConversations() }),
    summary: async () => ({ totalUnread: 3 }),
    messages: async (conversationId, after = 0) => {
      const thread = dmThreads[conversationId] || dmThreads[501];
      const list = thread.messages.filter((item) => Number(item.id) > Number(after || 0));
      const last = thread.messages[thread.messages.length - 1];
      return {
        messages: list,
        peer: thread.peer,
        peerTyping: false,
        blockedByMe: false,
        blockedByPeer: false,
        myReadId: last.id,
        peerReadId: last.id,
      };
    },
    read: async () => ({ myReadId: 9003, peerReadId: 9003 }),
    start: async (peerId) => ({ conversationId: 501, peerId }),
    typing: noop,
    send: async (conversationId, body) => {
      const thread = dmThreads[conversationId] || dmThreads[501];
      const message = { id: 9900 + thread.messages.length, senderId: me.id, body, createdAt: new Date().toISOString() };
      thread.messages.push(message);
      return { message };
    },
    block: async () => ({ blocked: true }),
    report: async () => ({ ok: true }),
  },

  members: {
    list: async () => ({ members: memberRows }),
    presence: async () => ({
      members: memberRows.filter((row) => row.online).map((row) => {
        if (!legacyPresenceServer) return row;
        const { presenceMode, ...legacyRow } = row;
        return legacyRow;
      }),
    }),
    detail: async (id) => ({
      member: {
        ...(memberRows.find((row) => Number(row.id) === Number(id)) || memberRows[0]),
        sessions: 12,
        totalSeconds: 19800,
        createdAt: iso(60 * 24 * 30),
        lastLoginAt: iso(60),
      },
    }),
    setStatus: async (text) => ({ statusText: text }),
    setCombatLevel: async (id, combatLevel) => ({ id, combatLevel }),
  },

  presence: {
    ping: async (payload = {}) => {
      const mode = ['online', 'focus', 'dnd'].includes(payload?.presenceMode) ? payload.presenceMode : null;
      if (mode) memberRows[0].presenceMode = mode;
      const reply = { state: memberRows[0].state || 'lobby', serverKey: null, presenceMode: mode || memberRows[0].presenceMode, wallet: { coins: 128, totalEarned: 328 } };
      if (legacyPresenceServer) delete reply.presenceMode;
      return reply;
    },
    list: async () => ({ online: memberRows.filter((row) => row.online) }),
  },

  challenges: {
    state: async () => {
      const data = await base.challenges.state();
      if (scenario === 'challenge-result') {
        data.lastResult = {
          roomId: 401,
          displayNo: 21,
          title: '测试玩家的小房间',
          mode: '2v2',
          map: 'ape_foreshadow',
          serverName: '[ESF-FCX]单挑房[1]',
          winner: 'a',
          scoreA: 10,
          scoreB: 6,
          victoryType: 'deaths',
          victoryLimit: 10,
          bestOf: 3,
          startedAt: iso(22),
          endedAt: iso(4),
          players: [
            { id: 2, gameName: '测试玩家', avatar: '🐉', team: 'a', kills: 7, deaths: 4 },
            { id: 10, gameName: '悟空', avatar: '🐒', team: 'a', kills: 3, deaths: 5 },
            { id: 6, gameName: 'yun', avatar: '🥋', team: 'b', kills: 4, deaths: 6 },
            { id: 9, gameName: '克林', avatar: '', team: 'b', kills: 2, deaths: 4 },
          ],
          rounds: [
            { no: 1, scoreA: 4, scoreB: 2, winner: 'a' },
            { no: 2, scoreA: 3, scoreB: 3, winner: null },
            { no: 3, scoreA: 3, scoreB: 1, winner: 'a' },
          ],
        };
      }
      return data;
    },
    queue: async () => ({ entries: [{ mine: false, position: 1, user: peers[0] }], count: 1 }),
    queueJoin: async () => ({ position: 2, count: 2 }),
    queueLeave: async () => ({ ok: true }),
    spectate: async () => ({ ok: true }),
    transfer: async () => ({ ok: true }),
    team: async () => ({ ok: true }),
    history: async () => ({
      matches: [
        { id: 71, mode: '2v2', map: 'ape_foreshadow', result: 'win', finishedAt: iso(60 * 5), score: { a: 10, b: 6 }, server: { name: '[ESF-FCX]单挑房[1]' } },
        { id: 70, mode: '1v1', map: 'esf_city', result: 'loss', finishedAt: iso(60 * 26), score: { a: 7, b: 10 }, server: { name: '[ESF-FCX]新手房' } },
      ],
    }),
    rematch: async () => ({ ok: true }),
  },

  ranked: require('./audit-ranked-mock.cjs')({ me, iso, scenario }),

  ranks: {
    list: async () => ({
      ranks: [
        { id: 1, name: '青铜', minRating: 0, maxRating: 999, color: '#b08d57' },
        { id: 2, name: '白银', minRating: 1000, maxRating: 1299, color: '#c9d1e3' },
        { id: 3, name: '黄金', minRating: 1300, maxRating: 1499, color: '#ffc861' },
        { id: 4, name: '铂金', minRating: 1500, maxRating: 1799, color: '#3fd0ff' },
        { id: 5, name: '钻石', minRating: 1800, maxRating: 9999, color: '#b79dff' },
      ],
    }),
  },

  assets: {
    list: async (params = {}) => {
      const { kind, q, tag, featured, sort = 'recent', limit = 12, offset = 0 } = params || {};
      let rows = publicRows();
      if (kind) rows = rows.filter((row) => row.kind === kind);
      if (featured) rows = rows.filter((row) => row.featured);
      if (tag) rows = rows.filter((row) => Array.isArray(row.tags) && row.tags.includes(tag));
      if (q) {
        const needle = String(q).toLowerCase();
        rows = rows.filter((row) => [row.name, row.slug, row.description, (row.tags || []).join(',')].some((value) => String(value || '').toLowerCase().includes(needle)));
      }
      const sorted = sortRows(rows, sort);
      return {
        assets: sorted.slice(offset, offset + limit).map((row) => ({ ...row })),
        total: sorted.length,
        limit,
        offset,
        stats: statsOf(publicRows()),
      };
    },
    detail: async (id) => {
      const row = assetRows.find((item) => Number(item.id) === Number(id));
      if (!row) return { asset: null };
      const manager = row.authorId === me.id || ['owner', 'admin'].includes(me.role);
      return { asset: { ...row, files: row.files || [], versions: row.versions || [], pendingVersion: null, myRating: 0, canManage: manager } };
    },
    mine: async () => ({ assets: assetRows.filter((row) => Number(row.authorId) === Number(me.id)).map((row) => ({ ...row, canManage: true })) }),
    receipts: async () => ({ receipts, modDir: 'C:/ESF-MOD-AUDIT', conflicts: [] }),
    tags: async () => {
      const counter = new Map();
      publicRows().forEach((row) => (row.tags || []).forEach((tag) => counter.set(tag, (counter.get(tag) || 0) + 1)));
      return { tags: [...counter.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh')).map(([name, count]) => ({ name, count })) };
    },
    collections: async () => ({ collections: [{ id: 1, slug: 'starter', title: '新手整合包', description: '悟空模型 + 首张地图，装好就能进服开打', count: 2, featured: false }] }),
    collection: async (slug) => ({
      collection: { id: 1, slug, title: '新手整合包', description: '悟空模型 + 首张地图，装好就能进服开打', featured: false },
      assets: publicRows().filter((row) => [1, 3].includes(Number(row.id))).map((row) => ({ ...row })),
    }),
    comments: async (assetId, opts = {}) => {
      const list = commentStore.get(Number(assetId)) || [];
      const limit = Number(opts.limit) || 20;
      const offset = Number(opts.offset) || 0;
      return { comments: list.slice(offset, offset + limit), total: list.length, limit, offset };
    },
    author: async (id) => {
      const meta = {
        4: { id: 4, username: 'lkyiu', gameName: 'Y', avatar: '', role: 'creator', joinedAt: '2026-11-03T17:10:50.000Z' },
        1: { id: 1, username: 'yun', gameName: 'yun', avatar: '', role: 'owner', joinedAt: '2026-11-02T17:50:40.000Z' },
      }[Number(id)] || { id: Number(id), username: '示例作者', gameName: '示例作者', avatar: '', role: 'creator', joinedAt: '2026-11-01T00:00:00.000Z' };
      const rows = publicRows().filter((row) => Number(row.authorId) === Number(id));
      return { author: { ...meta, assetCount: rows.length, downloads: rows.reduce((sum, row) => sum + Number(row.downloads || 0), 0) }, assets: rows.map((row) => ({ ...row })) };
    },
    rate: async (id, stars) => {
      const row = assetRows.find((item) => Number(item.id) === Number(id));
      if (!row) return { rating: { average: Number(stars), count: 1 } };
      const prev = row.rating || { average: 0, count: 0 };
      const count = prev.count + 1;
      const average = Math.round((((prev.average * prev.count) + Number(stars)) / count) * 10) / 10;
      row.rating = { average, count };
      row.ratingCount = count;
      return { rating: row.rating };
    },
    comment: async (id, body) => {
      const list = commentStore.get(Number(id)) || [];
      const comment = { id: 900 + list.length, body, createdAt: new Date().toISOString(), userId: me.id, userName: me.gameName, avatar: me.avatar || '' };
      list.unshift(comment);
      commentStore.set(Number(id), list);
      const row = assetRows.find((item) => Number(item.id) === Number(id));
      if (row) row.commentCount = list.length;
      return { comment };
    },
    deleteComment: async (id, commentId) => {
      const list = (commentStore.get(Number(id)) || []).filter((item) => Number(item.id) !== Number(commentId));
      commentStore.set(Number(id), list);
      const row = assetRows.find((item) => Number(item.id) === Number(id));
      if (row) row.commentCount = list.length;
      return { ok: true };
    },
    report: async () => ({ ok: true }),
    install: async (id) => {
      const row = assetRows.find((item) => Number(item.id) === Number(id)) || assetRows[0];
      return { targetPath: row.targetPath, bytes: row.fileSize, backedUp: true };
    },
    uninstall: async () => ({ ok: true, files: [] }),
    restore: async () => ({ ok: true, files: [] }),
    remove: async (id) => {
      const idx = assetRows.findIndex((item) => Number(item.id) === Number(id));
      if (idx >= 0) assetRows.splice(idx, 1);
      return { ok: true };
    },
    setHidden: async (id, hidden) => {
      const row = assetRows.find((item) => Number(item.id) === Number(id));
      if (row) row.hidden = Boolean(hidden);
      return { ok: true };
    },
    update: async (id, patch = {}) => {
      const row = assetRows.find((item) => Number(item.id) === Number(id));
      if (!row) return { asset: null };
      if (patch.name !== undefined) row.name = patch.name;
      if (patch.description !== undefined) row.description = patch.description;
      if (patch.compat !== undefined) row.compat = patch.compat;
      if (patch.tags !== undefined) row.tags = Array.isArray(patch.tags) ? patch.tags : String(patch.tags || '').split(',').map((item) => item.trim()).filter(Boolean);
      row.updatedAt = new Date().toISOString();
      return { asset: { ...row, canManage: true } };
    },
    pick: async () => [],
    pickCover: async () => null,
    pathForFile: () => '',
    addDropped: async () => [],
    upload: async () => ({ id: 99, name: '新资源', version: '1.0.0', status: 'pending' }),
    setVersionStatus: async () => ({ ok: true }),
    setFeatured: async () => ({ ok: true }),
    onUploadProgress: off,
  },
  admin: {
    assetVersions: async () => ({ versions: [{ id: 1, assetId: 4, version: '1.0.0', status: 'pending', fileSize: 4_194_304, createdAt: iso(60 * 6), assetName: '待审模型' }] }),
    assetReports: async () => ({ reports: [] }),
    collections: async () => ({ collections: [{ id: 1, slug: 'starter', title: '新手整合包', count: 3 }] }),
    pullEvents: async () => ({ events: [{ id: 1, kind: 'push', title: '推送了 3 个模型', createdAt: iso(60 * 3), actor: '模型作者' }] }),
    occupancy: async () => ({
      servers: [
        { serverKey: 'fcx-1v1-1', name: '[ESF-FCX]单挑房[1]', players: 4, maxPlayers: 12, queue: 0, locked: true, updatedAt: iso(1) },
        { serverKey: 'fcx-1v1-2', name: '[ESF-FCX]新手房', players: 0, maxPlayers: 12, queue: 0, locked: false, updatedAt: iso(1) },
      ],
      totals: { players: 4, capacity: 24, queued: 0 },
    }),
    invites: async () => ({ required: true, codes: [{ code: 'ESF-8F3K-2LQ9', usedBy: null, createdAt: iso(60 * 24), expiresAt: null }] }),
    inviteToggle: async (required) => ({ required }),
    inviteCreate: async (count) => ({ codes: [{ code: 'ESF-NEW1-AAAA', usedBy: null, createdAt: new Date().toISOString() }], count }),
    inviteDisable: async () => ({ ok: true }),
    deleteUser: async () => ({ ok: true }),
    resetPassword: async () => ({ tempPassword: 'ESF-1234-5678' }),
    resolveReport: async () => ({ ok: true }),
    createCollection: async () => ({ collection: { id: 2, slug: 'new', title: '新合集', count: 0 } }),
    addCollectionItem: async () => ({ ok: true }),
    deleteCollection: async () => ({ ok: true }),
    reports: async ({ status = 'open' } = {}) => ({
      reports: reports.filter((row) => (status === 'all' ? true : row.status === status)),
      totals: { open: 2, resolved: 5, dismissed: 1 },
    }),
    report: async (id) => ({
      report: reports.find((row) => Number(row.id) === Number(id)) || reports[0],
      snapshot: (reports.find((row) => Number(row.id) === Number(id)) || reports[0]).snapshot,
      sanctions: [{ id: 5, kind: 'mute', days: 7, reason: '广告', expiresAt: iso(-60 * 24 * 7), revokedAt: null, createdAt: iso(60 * 24 * 2) }],
    }),
    reportAction: async () => ({ ok: true }),
    revokeSanction: async () => ({ ok: true }),
    ranks: async () => ({
      ranks: [
        { id: 1, name: '青铜', minRating: 0, maxRating: 999, color: '#b08d57' },
        { id: 2, name: '白银', minRating: 1000, maxRating: 1299, color: '#c9d1e3' },
        { id: 3, name: '黄金', minRating: 1300, maxRating: 1499, color: '#ffc861' },
      ],
    }),
    saveRanks: async () => ({ ok: true }),
    createServer: async () => ({ server: { id: 9, key: 'new', name: '新服', ip: '1.2.3.4', port: 27016, mode: '混战', enabled: true, sort: 9 } }),
    updateServer: async () => ({ ok: true }),
  },

  plugins: {
    openLogs: async () => ({ ok: true }),
    tailLog: async () => ({ lines: ['[10:21:04] esf_platform_auth loaded', '[10:21:05] test_ranked r16 ready'] }),
  },

  update: {
    install: async () => ({ ok: true }),
    autoCheck: async () => ({ enabled: true }),
    onStatus: (cb) => {
      if (scenario === 'update' && typeof cb === 'function') {
        setTimeout(
          () => cb({ status: 'error', code: 'UPDATE_NO_WRITE', version: '0.2.0', message: '没有写入权限' }),
          400
        );
      }
      return () => {};
    },
    pause: async () => ({ ok: true }),
    resume: async () => ({ ok: true }),
  },

  app: {
    exportDiagnosis: async () => ({ ok: true, path: 'C:\\Users\\Administrator\\Desktop\\esf-diagnosis.zip' }),
  },

  settings: {
    // 登录页「未设置游戏目录」场景：让 GameDirCallout 走 missing 分支，验证引导框真的渲染出来
    get: async () =>
      scenario === 'login-nogamedir' ? { hlPath: '', esfModDir: '' } : (base.settings?.get?.() ?? {}),
  },

  launch: {
    stop: async () => ({ stopped: true }),
    spectate: async ({ ip, port }) => ({ address: ip + ':' + port, maskedToken: 'a1b2c3…', switched: false }),
    join: async (payload = {}) => {
      auditLaunchJoinCalls.push({ serverKey: payload.serverKey, ip: payload.ip, port: payload.port, at: Date.now() });
      if (scenario === 'ranked-auto-live-fail') throw new Error('模拟启动失败：请检查游戏目录');
      // 必须抛 plain object：contextBridge 跨桥复制 Error 会丢掉 code/status（实测 keys=[]）。
      if (scenario === 'lobby-join-denied') throw { name: 'Error', message: '该服务器正在进行约战，只有参赛玩家或观战者可以进入', code: 'BAD_REQUEST', status: 409 };
      if (scenario === 'lobby-join-denied-object') throw { message: '该服务器正在进行约战，只有参赛玩家或观战者可以进入', code: 'BAD_REQUEST', status: 409 };
      return { address: `${payload.ip}:${payload.port}`, maskedToken: 'a1b2c3…', switched: false };
    },
  },
};

/* 合并：extensions 覆盖 base 的同名命名空间里的同名方法 */
function mergeNamespace(baseNs, extNs) {
  if (!extNs) return baseNs;
  const out = Object.assign({}, baseNs || {});
  for (const [key, value] of Object.entries(extNs)) out[key] = value;
  return out;
}

const api = Object.assign({}, base);
for (const [ns, value] of Object.entries(extensions)) {
  if (value && typeof value === 'object' && !Array.isArray(value) && typeof value !== 'function' && base[ns] && typeof base[ns] === 'object') {
    api[ns] = mergeNamespace(base[ns], value);
  } else {
    api[ns] = value;
  }
}

/* 兜底：按源码扫描出的方法表补空实现。
   注意不能用 Proxy —— contextBridge 克隆不了 Proxy，preload 会直接加载失败。 */
const methodTable = require('./audit-methods.json');
const missing = new Set();
for (const [ns, methods] of Object.entries(methodTable.namespaces || {})) {
  if (!api[ns] || typeof api[ns] !== 'object') api[ns] = {};
  for (const method of methods) {
    if (typeof api[ns][method] === 'function') continue;
    api[ns][method] = noop;
    const key = ns + '.' + method;
    if (!missing.has(key)) {
      missing.add(key);
      console.warn('[audit-mock] stub ' + key);
    }
  }
}
for (const name of methodTable.topLevel || []) {
  if (typeof api[name] === 'function') continue;
  api[name] = noop;
  console.warn('[audit-mock] stub ' + name);
}

api.auditProbe = () => ({ launchJoinCalls: auditLaunchJoinCalls.map((call) => ({ ...call })) });
contextBridge.exposeInMainWorld('electronAPI', api);
