// 展示层格式化：时间、时长、字节、状态文案。
// 界面上不出现英文枚举：后端给的是状态值，这里统一翻成人话。

const pad = (n) => String(n).padStart(2, '0');

export function toDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function fmtDateTime(value) {
  const d = toDate(value);
  if (!d) return '—';
  return (
    d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' +
    pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds())
  );
}

export function fmtDate(value) {
  const d = toDate(value);
  if (!d) return '—';
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

export function fmtTime(value) {
  const d = toDate(value);
  if (!d) return '—';
  return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

/** 多久之前 */
export function fmtRelative(value) {
  const d = toDate(value);
  if (!d) return '—';
  const sec = Math.round((Date.now() - d.getTime()) / 1000);
  if (sec < 10) return '刚刚';
  if (sec < 60) return sec + ' 秒前';
  if (sec < 3600) return Math.floor(sec / 60) + ' 分钟前';
  if (sec < 86400) return Math.floor(sec / 3600) + ' 小时前';
  if (sec < 86400 * 30) return Math.floor(sec / 86400) + ' 天前';
  return fmtDate(value);
}

/** 已经持续了多久（对局、票据的存续时间） */
export function fmtAgeSec(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 60) return s + ' 秒';
  if (s < 3600) return Math.floor(s / 60) + ' 分 ' + pad(s % 60) + ' 秒';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h + ' 小时 ' + pad(m) + ' 分';
}

/** 累计时长（在服总时长） */
export function fmtDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 60) return s + ' 秒';
  if (s < 3600) return Math.floor(s / 60) + ' 分钟';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h < 24) return h + ' 小时 ' + pad(m) + ' 分';
  const days = Math.floor(h / 24);
  return days + ' 天 ' + (h % 24) + ' 小时';
}

export function fmtBytes(bytes) {
  const b = Number(bytes) || 0;
  if (b < 1024) return b + ' B';
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = b / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return value.toFixed(digits) + ' ' + units[i];
}

export function fmtNumber(n) {
  return (Number(n) || 0).toLocaleString('zh-CN');
}

export const ROLE_LABELS = { owner: '所有者', admin: '管理员', ops: '运营', creator: '作者', user: '玩家' };
export const ROLE_TONES = { owner: 'amber', admin: 'bad', ops: 'info', creator: 'ok', user: '' };
export const USER_STATUS = { active: '正常', banned: '已封禁' };
export const MATCH_STATUS = { waiting: '等待开赛', live: '进行中', finished: '已结束', cancelled: '已作废' };
export const MATCH_TYPE = { queue: '排位', arena: '擂台' };
export const TICKET_STATES = {
  waiting: '等进服',
  in_server: '在服',
  queued: '排队中',
  matched: '已配对',
  spectating: '观战中',
  closed: '已关闭',
};
export const TICKET_PURPOSE = { join: '进服', spectate: '观战', queue: '排队' };
export const ASSET_KINDS = { map: '地图', model: '模型', sound: '音效', sprite: '贴图', other: '其它' };
export const ASSET_STATUS = { pending: '待审', approved: '已通过', rejected: '已驳回', hidden: '已下架', all: '全部' };
export const VERSION_STATUS = { pending: '待审', approved: '已通过', rejected: '已驳回' };
export const VERDICT = { ok: '正常', warn: '需要注意', bad: '有异常' };
export const EVENT_TYPES = { match: '对局', ticket: '票据', room: '约战房', token: '进服凭证', session: '在服', admin: '管理台处置' };
export const EVENT_NAMES = {
  created: '创建',
  started: '开始',
  finished: '结束',
  issued: '签发',
  updated: '更新',
  used: '使用',
  joined: '进服',
  left: '离服',
  closed: '关闭',
};
export const SANCTION_KINDS = { warn: '警告', mute: '禁言', ban: '封禁' };

/** 房态对账结论 → 一句话处置建议 */
export const ISSUE_HINTS = {
  OFFLINE_WITH_STATE: '服务器离线却还挂着对局或票据：先复位房间，等服务器恢复再放人。',
  WAITING_TOO_LONG: '等开赛等太久了：取消这局（不计分、退还竞猜），让玩家重新排。',
  LIVE_BUT_EMPTY: '平台记为进行中，服务器上却没人：确认后由管理员作废这局。',
  ARENA_WAITING: '擂台局在等开赛：看谁没准备，催一下或直接取消。',
  SPECTATORS_OVER_LIMIT: '观战人数超上限：清掉多出来的观战票据。',
  QUEUE_OVER_LIMIT: '排队人数超上限：清掉滞留的排队票据。',
  TICKETS_TOO_OLD: '有票据滞留（拿了凭证没进服，或上局留下的）：一键清理滞留票据，不碰正在进行的对局。',
  TICKETS_ORPHANED: '票据还挂在上局，找不到对局：清理滞留票据即可。',
  CHALLENGE_LIVE_BUT_EMPTY: '约战记为进行中，服务器上却没人：复位房间。',
};

const ACTION_LABELS = {
  'user.role': '调整角色',
  'user.ban': '封禁账号',
  'user.unban': '解封账号',
  'user.kick': '强制下线',
  'user.delete': '注销账号',
  'user.reset_password': '重置密码',
  'user.batch.warn': '批量警告',
  'user.batch.mute': '批量禁言',
  'user.batch.ban': '批量封禁',
  'user.batch.unban': '批量解封',
  'user.batch.kick': '批量强制下线',
  'user.batch.role': '批量改角色',
  'moderation.warn': '警告',
  'moderation.mute': '禁言',
  'moderation.ban': '封禁',
  'moderation.dismiss': '驳回举报',
  'moderation.revoke.warn': '撤销警告',
  'moderation.revoke.mute': '撤销禁言',
  'moderation.revoke.ban': '撤销封禁',
  'room.reset': '复位房间',
  'room.match.cancel': '取消对局',
  'room.ticket.close': '关闭票据',
  'room.kick': '撤销房间准入',
  'server.add': '登记服务器',
  'server.update': '修改服务器',
  'server.enable': '上架服务器',
  'server.disable': '下架服务器',
  'asset.approve': '通过资源',
  'asset.reject': '驳回资源',
  'asset.version.approve': '通过新版本',
  'asset.version.reject': '驳回新版本',
  'asset.feature': '设为精选',
  'asset.unfeature': '取消精选',
  'asset.hide': '下架资源',
  'asset.unhide': '恢复资源',
  'platform.update': '修改公告 / 维护模式',
  'notice.restore': '回滚公告',
  'release.create': '新建版本记录',
  'release.update': '修改版本记录',
  'release.delete': '删除版本记录',
  'release.publish': '发布版本',
  'release.publish_latest': '发布并设为当前版本',
  'update.upload': '上传更新包',
  'rank.update': '调整格斗等级',
  'audit.export': '导出日志',
  'owner.transfer': '转让所有权',
  'invite.create': '生成邀请码',
  'invite.toggle': '切换邀请码门槛',
  'invite.disable': '停用邀请码',
  'ops.': '远程命令',
};

export function actionLabel(action) {
  const name = String(action || '');
  if (ACTION_LABELS[name]) return ACTION_LABELS[name];
  if (name.startsWith('ops.')) return ACTION_LABELS['ops.'];
  return name || '—';
}

export const CATEGORY_LABELS = {
  security: '账号与权限',
  user: '玩家与处罚',
  room: '房间与服务器',
  asset: '资源审核',
  platform: '公告与版本',
  other: '其他',
};

/** 把对象拼成查询串；空值不参与 */
export function toQuery(params) {
  if (!params) return '';
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '' || value === false) continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? '?' + text : '';
}
