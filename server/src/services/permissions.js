'use strict';

/**
 * 管理台能力矩阵（唯一事实来源）。
 *
 * 背景：以前前端按「角色」猜能不能做，后端按「角色」守，两边各写一套，
 * 于是出现 ops 看得见举报处理按钮、点了才 403 这类不一致。
 * 现在能力只在这里定义一次：
 *   - 后端每个接口用 requireCapability('xxx') 守卫；
 *   - 前端启动时拉 GET /api/admin/capabilities，按能力渲染，不看角色。
 *
 * 边界一句话：
 *   ops   = 值班 / 客服 / 审核：可逆、单点、不碰账号安全与权限的处置；
 *   admin = 运维 / 管理：不可逆、跨账号、账号安全、权限、远程命令、发布；
 *   owner = 所有者：注册门槛、注销账号、转让所有权。
 * ops 的处置对象只限 user / creator（见 canActOnRole）。
 */

const crypto = require('crypto');
const { forbidden } = require('../lib/errors');

/** 能力 -> 允许的角色 */
const CAPABILITIES = {
  'console.access': ['ops', 'admin', 'owner'],

  'overview.view': ['ops', 'admin', 'owner'],

  // 房间与服务器运维
  'rooms.view': ['ops', 'admin', 'owner'],
  'rooms.tickets.close': ['ops', 'admin', 'owner'],
  'rooms.match.cancel_waiting': ['ops', 'admin', 'owner'],
  'rooms.match.void_live': ['admin', 'owner'],
  // 排位赛管理员结算（2027-01-01 用户拍板走能力守卫 B 方案）：只给 admin / owner，
  // 可访问范围与原先的 requireAtLeast('admin') 完全一致，ops 的边界不变。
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

/** 能力的中文名：403 时告诉对方「缺哪个能力」，而不是一句权限不足 */
const CAPABILITY_LABELS = {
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

/** 能力清单的契约版本：能力名、标签或角色名单发生语义变化时 +1。 */
const CAPABILITIES_VERSION = 2;

// 启动自检：能力与中文名必须一一对应，路由里写错能力名会在启动时就炸。
for (const capability of Object.keys(CAPABILITIES)) {
  if (!CAPABILITY_LABELS[capability]) {
    throw new Error('能力 ' + capability + ' 缺少中文名（services/permissions.js）');
  }
}
for (const capability of Object.keys(CAPABILITY_LABELS)) {
  if (!CAPABILITIES[capability]) {
    throw new Error('能力名 ' + capability + ' 只有标签没有定义（services/permissions.js）');
  }
}

const STAFF_ROLES = ['ops', 'admin', 'owner'];
const ADMIN_ROLES = ['admin', 'owner'];

/** ops 只能处置的玩家角色 */
const OPS_TARGET_ROLES = ['user', 'creator'];

function hasCapability(role, capability) {
  const allowed = CAPABILITIES[capability];
  return Boolean(allowed && allowed.includes(role));
}

function capabilitiesFor(role) {
  return Object.keys(CAPABILITIES).filter((capability) => hasCapability(role, capability));
}

/**
 * 路由守卫：缺能力时 403，并说明缺的是哪一个。
 * 返回的中间件带 guard / capability 标记，路由守卫测试靠它逐条核对
 * （见 test/admin-route-guards.test.js）。
 */
function requireCapability(capability) {
  if (!CAPABILITIES[capability]) {
    throw new Error('未定义的能力：' + capability + '（services/permissions.js）');
  }
  function capabilityGuard(req, res, next) {
    if (!req.user || !hasCapability(req.user.role, capability)) {
      const label = CAPABILITY_LABELS[capability] || capability;
      return next(forbidden('当前角色不能「' + label + '」'));
    }
    next();
  }
  capabilityGuard.guard = 'capability';
  capabilityGuard.capability = capability;
  return capabilityGuard;
}

/**
 * 能力矩阵的指纹：前端构建时写进 bundle，运行时与接口返回的比对。
 * 不一致说明服务端能力矩阵变了而前端没跟着发版，界面「按能力渲染」的假设不再成立，
 * 前端必须降级为只读，不能默认放行。
 */
function capabilitiesDigest() {
  const payload = JSON.stringify({
    version: CAPABILITIES_VERSION,
    capabilities: Object.keys(CAPABILITIES)
      .sort()
      .map((name) => [name, CAPABILITIES[name]]),
    labels: Object.keys(CAPABILITY_LABELS)
      .sort()
      .map((name) => [name, CAPABILITY_LABELS[name]]),
    opsTargetRoles: OPS_TARGET_ROLES,
  });
  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 16);
}

/** 对外的能力清单（/api/admin/capabilities 的主体）：带版本与指纹。 */
function describeCapabilities(role) {
  return {
    role,
    version: CAPABILITIES_VERSION,
    digest: capabilitiesDigest(),
    capabilities: capabilitiesFor(role),
    labels: CAPABILITY_LABELS,
    limits: { opsTargetRoles: OPS_TARGET_ROLES },
  };
}

/**
 * 能不能处置某个角色的账号。
 * owner 自己不能被别人处置；ops 只能碰 user / creator。
 */
function canActOnRole(actorRole, targetRole) {
  if (!STAFF_ROLES.includes(actorRole)) return false;
  if (targetRole === 'owner') return false;
  if (actorRole === 'ops') return OPS_TARGET_ROLES.includes(targetRole);
  return true;
}

function requireTargetAllowed(actor, targetRole, what = '处置') {
  if (!canActOnRole(actor.role, targetRole)) {
    throw forbidden(
      actor.role === 'ops'
        ? `运营只能${what}玩家或作者账号`
        : `不能${what}所有者账号`
    );
  }
}

module.exports = {
  CAPABILITIES,
  CAPABILITY_LABELS,
  CAPABILITIES_VERSION,
  capabilitiesDigest,
  describeCapabilities,
  STAFF_ROLES,
  ADMIN_ROLES,
  OPS_TARGET_ROLES,
  hasCapability,
  capabilitiesFor,
  requireCapability,
  canActOnRole,
  requireTargetAllowed,
};
