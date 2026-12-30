import { mapMeta } from './maps.js';
import { normalizePresence, presenceMeta } from './presenceMode.js';

/**
 * 成员名单里一个在线成员此刻的「状态」优先级：
 *   1) 已确认连进房间（state === 'connected'）或游戏进程正在运行（state === 'ingame'）
 *   2) 平台房间状态（约战/排位）
 *   3) 正在启动游戏（state === 'starting'）
 *   4) 平台手动状态：先看头像状态 专注 / 请勿打扰，再看自定义状态文字
 * 游戏/房间状态永远盖过手动状态；选了专注/请勿打扰后不能再被旧 statusText 盖回去。
 *
 * 2026-12-30（P0）新增 starting / connected 两态。服务端这一轮**没有**改 presence 的
 * ENUM 列，connected 落库时归一成 ingame，所以 ingame 的文案仍然是「游戏中 · 服务器/地图」——
 * 改成「游戏已启动 · 未进服」会让真正在房里的人也被显示成没进房。
 * 等第二步把列改成四态之后，再把 ingame 的文案拆开。
 */
export function activityOf(member) {
  if (!member?.online) return '离线';
  if (member.state === 'connected' || member.state === 'ingame') {
    if (member.serverMap) return `游戏中 · ${mapMeta(member.serverMap).name}`;
    if (member.serverName) return `游戏中 · ${member.serverName}`;
    return '游戏中';
  }
  if (member.challenge) {
    const c = member.challenge;
    if (c.status === 'live') {
      return `约战游戏中 · ${c.mode || '1v1'}${c.map ? ` · ${mapMeta(c.map).name}` : ''}`;
    }
    return c.ready ? '约战中 · 已准备' : '约战中 · 未准备';
  }
  if (member.ranked) {
    const label =
      member.ranked.status === 'queued'
        ? '匹配中'
        : member.ranked.status === 'waiting'
          ? '待准备'
          : '比赛中';
    return `${label} · ${member.ranked.mode}`;
  }
  // 正在启动游戏：比手动状态优先，但不比约战/排位房间优先
  if (member.state === 'starting') return '正在启动游戏';
  const mode = normalizePresence(member.presenceMode);
  if (mode === 'focus' || mode === 'dnd') return presenceMeta(mode).label;
  if (member.statusText) return member.statusText;
  return '在大厅';
}

/**
 * 只有真正轮到「手动状态」展示时，专注/请勿打扰才拿到底色。
 * 在线（online）、游戏中（connected/ingame）、约战中、排位中返回 null：保留原来的身份色与状态底色。
 * starting 等同大厅：手动状态照常染色。
 */
export function presenceToneFor(member) {
  if (!member?.online) return null;
  if (member.state === 'connected' || member.state === 'ingame') return null;
  if (member.challenge || member.ranked) return null;
  const mode = normalizePresence(member.presenceMode);
  return mode === 'focus' || mode === 'dnd' ? mode : null;
}

/**
 * 在线组内的排序权重：游戏中/正在对局优先，其次准备/排队，再是普通在线。
 * connected 等同 ingame（权重 2）；starting 等同大厅（走下面的普通在线逻辑）。
 */
export function activityWeight(member) {
  if (!member?.online) return 9;
  if (member.state === 'connected' || member.state === 'ingame') return 2;
  if (member.challenge?.status === 'live' || member.ranked?.status === 'live') return 2;
  if (member.ranked?.status === 'waiting') return 3;
  if (member.ranked?.status === 'queued') return 4;
  if (member.statusText) return 1;
  if (presenceToneFor(member)) return 1;
  return 0;
}

/**
 * 800ms presence 轮询可能来自还没升级的旧服务端：旧 /members/presence
 * 不带 presenceMode / statusText 字段。缺字段 = “不知道”，不能当成 online/空，
 * 否则刚选好或刚显示的 manual 状态会瞬间被冲回去。
 */
export function mergePresenceFields(previous, incoming) {
  if (!incoming?.online) return { presenceMode: 'online', statusText: '' };
  const hasMode = incoming.presenceMode !== undefined;
  const hasText = incoming.statusText !== undefined;
  return {
    presenceMode: hasMode ? normalizePresence(incoming.presenceMode) : normalizePresence(previous?.presenceMode),
    statusText: hasText ? String(incoming.statusText || '') : String(previous?.statusText || ''),
  };
}
