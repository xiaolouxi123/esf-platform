// 头像状态：本地记录并同步到在线成员名单；不修改平台成员资料，也不参与匹配/排位。
export const PRESENCE_KEY = 'esf.memberPresence.v1';

export const PRESENCE_MODES = [
  { id: 'online', label: '在线', desc: '随时可开局', color: '#52e0a1' },
  { id: 'focus', label: '专注', desc: '专注游戏中', color: '#ffbc57' },
  { id: 'dnd', label: '请勿打扰', desc: '暂免打扰', color: '#ff6a73' },
];

export function normalizePresence(value) {
  return PRESENCE_MODES.some((item) => item.id === value) ? value : 'online';
}

export function presenceMeta(value) {
  return PRESENCE_MODES.find((item) => item.id === value) || PRESENCE_MODES[0];
}

export function readPresenceMode(userId) {
  try {
    const all = JSON.parse(window.localStorage.getItem(PRESENCE_KEY) || '{}');
    return normalizePresence(all[String(userId ?? 'guest')]);
  } catch {
    return 'online';
  }
}

export function writePresenceMode(userId, value) {
  try {
    const all = JSON.parse(window.localStorage.getItem(PRESENCE_KEY) || '{}');
    all[String(userId ?? 'guest')] = normalizePresence(value);
    window.localStorage.setItem(PRESENCE_KEY, JSON.stringify(all));
  } catch {
    // localStorage 不可用时仍保留本次会话内的本地展示状态。
  }
}