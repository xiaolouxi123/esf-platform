// 审核版演示用的能力矩阵：与 server/src/services/permissions.js 逐项一致。
//
// 演示版里「运营看得到什么、点什么会 403」全靠这份表，所以不能手抄了事：
// 构建审核版时 scripts/check-demo.mjs 会拿服务端那份逐项比对，不一致就构建失败。

export const CAPABILITIES = {
  'console.access': ['ops', 'admin', 'owner'],

  'overview.view': ['ops', 'admin', 'owner'],

  // 房间与服务器运维
  'rooms.view': ['ops', 'admin', 'owner'],
  'rooms.tickets.close': ['ops', 'admin', 'owner'],
  'rooms.match.cancel_waiting': ['ops', 'admin', 'owner'],
  'rooms.match.void_live': ['admin', 'owner'],
  'ranked.settle': ['admin', 'owner'],
  'rooms.reset': ['ops', 'admin', 'owner'],
  'rooms.kick': ['ops', 'admin', 'owner'],
  'servers.manage': ['ops', 'admin', 'owner'],

  // 玩家与账号
  'users.view': ['ops', 'admin', 'owner'],
  'users.detail': ['ops', 'admin', 'owner'],
  'users.sanction': ['ops', 'admin', 'owner'],
  'users.ban': ['ops', 'admin', 'owner'],
  'users.unban': ['ops', 'admin', 'owner'],
  'users.kick': ['ops', 'admin', 'owner'],
  'users.batch': ['ops', 'admin', 'owner'],
  'users.role': ['admin', 'owner'],
  'users.reset_password': ['admin', 'owner'],
  'users.delete': ['owner'],
  'users.security': ['admin', 'owner'],

  // 举报与处罚
  'reports.view': ['ops', 'admin', 'owner'],
  'reports.action': ['ops', 'admin', 'owner'],
  'sanctions.revoke': ['admin', 'owner'],

  // 资源审核
  'assets.review': ['ops', 'admin', 'owner'],
  'assets.batch_review': ['ops', 'admin', 'owner'],
  'assets.featured': ['ops', 'admin', 'owner'],
  'assets.collections': ['ops', 'admin', 'owner'],
  'assets.collections.delete': ['admin', 'owner'],
  'assets.reviews.view': ['ops', 'admin', 'owner'],

  // 公告与版本
  'notices.edit': ['ops', 'admin', 'owner'],
  'notices.history': ['ops', 'admin', 'owner'],
  'releases.view': ['ops', 'admin', 'owner'],
  'releases.manage': ['admin', 'owner'],
  'releases.publish': ['admin', 'owner'],
  'updates.upload': ['admin', 'owner'],

  // 运维日志
  'logs.view': ['ops', 'admin', 'owner'],
  'logs.export': ['ops', 'admin', 'owner'],
  'logs.security': ['admin', 'owner'],
  'events.view': ['ops', 'admin', 'owner'],
  'ops.channel': ['admin', 'owner'],

  // 平台配置
  'ranks.manage': ['admin', 'owner'],
  'invites.manage': ['owner'],
  'owner.transfer': ['owner'],
};

export const CAPABILITY_LABELS = {
  'console.access': '进入管理台',
  'overview.view': '查看概览',
  'rooms.view': '查看房态',
  'rooms.tickets.close': '关闭票据',
  'rooms.match.cancel_waiting': '取消等待中的对局',
  'rooms.match.void_live': '作废进行中的对局',
  'ranked.settle': '结算排位赛',
  'rooms.reset': '复位房间',
  'rooms.kick': '把玩家移出房间',
  'servers.manage': '登记与上下架服务器',
  'users.view': '查看玩家',
  'users.detail': '查看玩家详情',
  'users.sanction': '警告与禁言',
  'users.ban': '封禁账号',
  'users.unban': '解封账号',
  'users.kick': '强制下线',
  'users.batch': '批量操作',
  'users.role': '调整角色',
  'users.reset_password': '重置密码',
  'users.delete': '注销账号',
  'users.security': '查看账号安全信息',
  'reports.view': '查看举报',
  'reports.action': '处理举报',
  'sanctions.revoke': '撤销处罚',
  'assets.review': '审核资源',
  'assets.batch_review': '批量审核',
  'assets.featured': '设置精选',
  'assets.collections': '管理合集',
  'assets.collections.delete': '删除合集',
  'assets.reviews.view': '查看审核记录',
  'notices.edit': '编辑公告与维护模式',
  'notices.history': '查看公告历史',
  'releases.view': '查看版本记录',
  'releases.manage': '维护版本记录',
  'releases.publish': '发布版本',
  'updates.upload': '上传更新包',
  'logs.view': '查看运维日志',
  'logs.export': '导出运维日志',
  'logs.security': '查看安全类日志',
  'events.view': '查看房间与对局事件',
  'ops.channel': '使用 114 远程通道',
  'ranks.manage': '配置格斗等级',
  'invites.manage': '管理邀请码',
  'owner.transfer': '转让所有权',
};

export const STAFF_ROLES = ['ops', 'admin', 'owner'];
export const ADMIN_ROLES = ['admin', 'owner'];
export const OPS_TARGET_ROLES = ['user', 'creator'];

export function hasCapability(role, capability) {
  const allowed = CAPABILITIES[capability];
  return Boolean(allowed && allowed.includes(role));
}

export function capabilitiesFor(role) {
  return Object.keys(CAPABILITIES).filter((capability) => hasCapability(role, capability));
}

/** ops 只能处置 user / creator；owner 账号谁都不能处置 */
export function canActOnRole(actorRole, targetRole) {
  if (!STAFF_ROLES.includes(actorRole)) return false;
  if (targetRole === 'owner') return false;
  if (actorRole === 'ops') return OPS_TARGET_ROLES.includes(targetRole);
  return true;
}
