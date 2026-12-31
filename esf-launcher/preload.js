const { contextBridge, ipcRenderer, webUtils } = require('electron');

/**
 * 渲染层唯一能碰到的主进程能力。
 * 所有调用统一返回 { ok, data | code, message, status? }，这里把它转成 Promise，
 * 失败时抛出带 code/status 的普通对象，前端只管 try/catch。
 * 注意：contextBridge 跨桥复制 Error 时只保留 message（2026-12-17 实测 code/status 全丢），
 * 所以这里必须抛可结构化克隆的 plain object，否则错误分类和状态码在渲染层永远看不到。
 */
async function call(channel, payload) {
  const res = await ipcRenderer.invoke(channel, payload);
  if (!res || res.ok !== true) {
    const error = {
      name: 'Error',
      message: (res && res.message) || '操作失败',
      code: (res && res.code) || 'UNKNOWN',
    };
    if (Number.isInteger(res && res.status)) error.status = res.status;
    throw error;
  }
  return res.data;
}

contextBridge.exposeInMainWorld('electronAPI', {
  app: {
    info: () => call('app:info'),
    config: () => call('config:get'),
    exportDiagnosis: () => call('app:export-diagnosis'),
  },

  releases: () => call('releases:list'),

  settings: {
    get: () => call('settings:get'),
    update: (patch) => call('settings:update', patch),
  },

  dialog: {
    pickGameDir: () => call('dialog:pick-game-dir'),
    autoFindGameDir: () => call('dialog:auto-find-game-dir'),
  },

  auth: {
    login: (username, password) => call('auth:login', { username, password }),
    register: (payload) => call('auth:register', payload),
    me: () => call('auth:me'),
    logout: () => call('auth:logout'),
    updateProfile: (patch) => call('auth:update-profile', patch),
    forgotSend: (account) => call('auth:forgot-send', { account }),
    forgotVerify: (account, code) => call('auth:forgot-verify', { account, code }),
    forgotReset: (token, password) => call('auth:forgot-reset', { token, password }),
    bindEmailCode: (email) => call('auth:email-code', { email }),
    bindEmail: (email, code) => call('auth:email-bind', { email, code }),
    bindEmailCodeWithPassword: (username, password, email) =>
      call('auth:email-code-with-password', { username, password, email }),
    bindEmailWithPassword: (username, password, email, code) =>
      call('auth:email-bind-with-password', { username, password, email, code }),
    twoFactor: (challengeToken, code) => call('auth:2fa-verify', { challengeToken, code }),
    totpSetup: () => call('auth:2fa-setup'),
    totpEnable: (code) => call('auth:2fa-enable', { code }),
    totpDisable: (password) => call('auth:2fa-disable', { password }),
    sessions: () => call('auth:sessions'),
    revokeSession: (id) => call('auth:revoke-session', { id }),
    revokeOtherSessions: () => call('auth:revoke-others'),
  },

  presence: {
    ping: (payload) => call('presence:ping', payload),
    list: () => call('presence:list'),
  },

  members: {
    list: (params) => call('members:list', params),
    presence: (params) => call('members:presence', params),
    detail: (id) => call('members:detail', { id }),
    setCombatLevel: (id, combatLevel) => call('members:set-combat-level', { id, combatLevel }),
    setStatus: (text) => call('members:set-status', { text }),
  },

  economy: {
    summary: () => call('economy:summary'),
  },

  ranked: {
    state: (mode) => call('ranked:state', { mode }),
    queue: (mode) => call('ranked:queue', { mode }),
    cancel: (matchId, mode) => call('ranked:cancel', { matchId, mode }),
    ready: () => call('ranked:ready'),
    bet: (matchId, team, amount) => call('ranked:bet', { matchId, team, amount }),
    spectate: (matchId) => call('ranked:spectate', { matchId }),
    finish: (matchId, winner) => call('ranked:finish', { matchId, winner }),
    leaderboard: (limit, mode) => call('ranked:leaderboard', { limit, mode }),
    history: (limit, mode) => call('ranked:history', { limit, mode }),
  },

  chat: {
    list: (after) => call('chat:list', { after }),
    send: (body) => call('chat:send', { body }),
    state: () => call('chat:state'),
    read: (messageId) => call('chat:read', { messageId }),
    report: (messageId, reason) => call('chat:report', { messageId, reason }),
  },

  dm: {
    summary: () => call('dm:summary'),
    conversations: () => call('dm:conversations'),
    start: (userId) => call('dm:start', { userId }),
    messages: (conversationId, after) => call('dm:messages', { conversationId, after }),
    send: (conversationId, body) => call('dm:send', { conversationId, body }),
    read: (conversationId, messageId) => call('dm:read', { conversationId, messageId }),
    typing: (conversationId) => call('dm:typing', { conversationId }),
    block: (conversationId, blocked) => call('dm:block', { conversationId, blocked }),
    report: (messageId, reason) => call('dm:report', { messageId, reason }),
  },

  titles: {
    list: () => call('titles:list'),
    create: (payload) => call('titles:create', payload),
    update: (payload) => call('titles:update', payload),
    remove: (id) => call('titles:remove', { id }),
    assign: (userId, titleId) => call('titles:assign', { userId, titleId }),
  },

  update: {
    check: () => call('update:check'),
    autoCheck: () => call('update:auto-check'),
    install: () => call('update:auto-install'),
    pause: () => call('update:pause'),
    resume: () => call('update:resume'),
    dismiss: () => call('update:dismiss'),
    status: () => call('update:status'),
    onStatus: (callback) => {
      const handler = (_event, data) => callback(data);
      ipcRenderer.on('update:status', handler);
      return () => ipcRenderer.removeListener('update:status', handler);
    },
  },

  stats: {
    get: () => call('stats:get'),
  },

  ui: {
    onOpenSettings: (callback) => {
      const handler = () => callback();
      ipcRenderer.on('ui:open-settings', handler);
      return () => ipcRenderer.removeListener('ui:open-settings', handler);
    },
  },

  servers: {
    list: () => call('servers:list'),
    lookup: (address) => call('servers:lookup', { address }),
    detail: (params) => call('servers:detail', params),
    customList: () => call('servers:custom-list'),
    customAdd: (fields) => call('servers:custom-add', fields),
    customRemove: (address) => call('servers:custom-remove', { address }),
    claim: (fields) => call('servers:claim', fields),
    claimVerify: (fields) => call('servers:claim-verify', fields),
    mine: () => call('servers:mine'),
    mineSettings: (fields) => call('servers:mine-settings', fields),
    claimRevoke: (fields) => call('servers:claim-revoke', fields),
  },

  ranks: {
    list: () => call('ranks:list'),
  },

  favorites: {
    list: () => call('favorites:list'),
    set: (serverKeys) => call('favorites:set', { serverKeys }),
    add: (serverKey) => call('favorites:add', { serverKey }),
    remove: (serverKey) => call('favorites:remove', { serverKey }),
  },

  challenges: {
    state: () => call('challenges:state'),
    create: (payload) => call('challenges:create', payload),
    join: (id, password) => call('challenges:join', { id, password }),
    leave: (id) => call('challenges:leave', { id }),
    close: (id) => call('challenges:close', { id }),
    transfer: (id, userId) => call('challenges:transfer', { id, userId }),
    history: (limit) => call('challenges:history', { limit }),
    invite: (id, userId) => call('challenges:invite', { id, userId }),
    respond: (id, action) => call('challenges:respond', { id, action }),
    ready: (id, ready = true) => call('challenges:ready', { id, ready }),
    team: (id, team) => call('challenges:team', { id, team }),
    start: (id) => call('challenges:start', { id }),
    spectate: (id) => call('challenges:spectate', { id }),
    leaveSpectate: () => call('challenges:leave-spectate'),
    rematch: (id) => call('challenges:rematch', { id }),
    queueJoin: (serverKey, kind) => call('challenges:queue-join', { serverKey, kind }),
    queueLeave: (serverKey) => call('challenges:queue-leave', { serverKey }),
    queue: (serverKey) => call('challenges:queue', { serverKey }),
  },

  maps: {
    scan: () => call('maps:scan'),
  },

  assets: {
    list: (params) => call('assets:list', params),
    detail: (id) => call('assets:detail', { id }),
    pick: (kind) => call('assets:pick', { kind }),
    pathForFile: (file) => {
      try {
        return webUtils.getPathForFile(file) || '';
      } catch {
        return (file && file.path) || '';
      }
    },
    addDropped: (paths, kind) => call('assets:add-dropped', { paths, kind }),
    upload: (fields) => call('assets:upload', fields),
    uploadCancel: (uploadId) => call('assets:upload-cancel', { uploadId }),
    pickCover: () => call('assets:pick-cover'),
    install: (id) => call('assets:install', { id }),
    uninstall: (id) => call('assets:uninstall', { id }),
    receipts: () => call('assets:receipts'),
    restore: (id) => call('assets:restore', { id }),
    tags: () => call('assets:tags'),
    collections: () => call('assets:collections'),
    collection: (slug) => call('assets:collection', { slug }),
    mine: () => call('assets:mine'),
    author: (id) => call('assets:author', { id }),
    rate: (id, stars) => call('assets:rate', { id, stars }),
    comments: (id, params) => call('assets:comments', { id, params }),
    comment: (id, body) => call('assets:comment', { id, body }),
    deleteComment: (id, commentId) => call('assets:delete-comment', { id, commentId }),
    report: (id, reason) => call('assets:report', { id, reason }),
    update: (id, patch) => call('assets:update', { id, patch }),
    remove: (id) => call('assets:remove', { id }),
    setFeatured: (id, featured) => call('assets:set-featured', { id, featured }),
    setVersionStatus: (id, version, status, note) =>
      call('assets:set-version-status', { id, version, status, note }),
    setHidden: (id, hidden) => call('assets:set-hidden', { id, hidden }),
    onUploadProgress: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('assets:upload-progress', listener);
      return () => ipcRenderer.removeListener('assets:upload-progress', listener);
    },
  },

  admin: {
    capabilities: () => call('admin:capabilities'),
    overview: () => call('admin:overview'),
    occupancy: () => call('admin:occupancy'),
    users: (params) => call('admin:users', params),
    reports: (params) => call('admin:reports', params),
    pullEvents: () => call('admin:pull-events'),
    report: (id) => call('admin:report', { id }),
    reportAction: (id, action, days, note) => call('admin:report-action', { id, action, days, note }),
    userSanctions: (userId) => call('admin:user-sanctions', { userId }),
    revokeSanction: (id) => call('admin:revoke-sanction', { id }),
    updateUser: (id, patch) => call('admin:update-user', { id, ...patch }),
    kickUser: (id) => call('admin:kick-user', { id }),
    resetPassword: (id) => call('admin:reset-password', { id }),
    deleteUser: (id) => call('admin:delete-user', { id }),
    invites: () => call('admin:invites'),
    inviteCreate: (count) => call('admin:invite-create', { count }),
    inviteToggle: (enabled) => call('admin:invite-toggle', { enabled }),
    inviteDisable: (code) => call('admin:invite-disable', { code }),
    assets: (status) => call('admin:assets', { status }),
    setAssetStatus: (id, status) => call('admin:asset-status', { id, status }),
    assetVersions: (status) => call('admin:asset-versions', { status }),
    assetReports: (status) => call('admin:asset-reports', { status }),
    resolveReport: (id, status) => call('admin:resolve-report', { id, status }),
    collections: () => call('admin:collections'),
    createCollection: (body) => call('admin:collection-create', body),
    updateCollection: (id, patch) => call('admin:collection-update', { id, patch }),
    deleteCollection: (id) => call('admin:collection-delete', { id }),
    addCollectionItem: (id, assetId, sort) => call('admin:collection-add', { id, assetId, sort }),
    removeCollectionItem: (id, assetId) => call('admin:collection-remove', { id, assetId }),
    audit: (params) => call('admin:audit', params),
    transferOwner: (userId) => call('admin:transfer-owner', { userId }),
    platform: () => call('admin:platform'),
    updatePlatform: (patch) => call('admin:update-platform', patch),
    servers: () => call('admin:servers'),
    createServer: (payload) => call('admin:create-server', payload),
    updateServer: (serverKey, patch) => call('admin:update-server', { serverKey, ...patch }),
    ranks: () => call('admin:ranks'),
    saveRanks: (ranks) => call('admin:save-ranks', { ranks }),
    openDevTools: () => call('devtools:open'),
  },

  launch: {
    token: (serverKey) => call('launch:token', { serverKey }),
    join: (payload) => call('launch:join', payload),
    spectate: (payload) => call('launch:spectate', payload),
    joinCustom: (address) => call('launch:join-custom', { address }),
    local: (map, mode) => call('launch:local', { map, mode }),
    guest: () => call('launch:guest'),
    stop: () => call('launch:stop'),
  },

  game: {
    onMatchEnd: (callback) => {
      const handler = (_event, data) => callback(data);
      ipcRenderer.on('game:match-end', handler);
      return () => ipcRenderer.removeListener('game:match-end', handler);
    },
  },

  plugins: {
    status: () => call('plugins:status'),
    observe: (serverKey) => call('plugins:observe', { serverKey }),
    setEnforce: (enforce) => call('plugins:set-enforce', { enforce }),
    openDir: () => call('plugins:open-dir'),
    openLogs: () => call('plugins:open-logs'),
    tailLog: () => call('plugins:tail-log'),
  },

  shell: {
    openDataDir: () => call('shell:open-data-dir'),
    openGameDir: () => call('shell:open-game-dir'),
    openExternal: (url) => call('shell:open-external', { url }),
  },

  win: {
    minimize: () => call('window:minimize'),
    close: () => call('window:close'),
  },
});
