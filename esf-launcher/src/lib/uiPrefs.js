/**
 * 界面偏好：字号三档 + 减少动效。
 * 只存本机 localStorage，不走账号后端；App 启动时套用一次，设置抽屉改动时立即生效。
 * 实现方式是给 <html> 打 data-font-scale / data-motion，由 App.css 覆盖 --fs-* 与 --dur-*。
 */
const KEY = 'esf.uiPrefs';

export const FONT_SCALES = [
  { key: 'base', label: '标准', desc: '默认字号，信息密度最高' },
  { key: 'lg', label: '大', desc: '整体大一号，长时间看更轻松' },
  { key: 'xl', label: '更大', desc: '演示或高分屏缩放时用' },
];

const FALLBACK = { fontScale: 'base', reduceMotion: false };

export function readUiPrefs() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) || '{}');
    return { ...FALLBACK, ...raw };
  } catch {
    return { ...FALLBACK };
  }
}

export function applyUiPrefs(prefs) {
  const root = document.documentElement;
  const fontScale = prefs?.fontScale || 'base';
  root.dataset.fontScale = fontScale;
  root.dataset.motion = prefs?.reduceMotion ? 'reduced' : 'full';
}

export function saveUiPrefs(prefs) {
  const next = { ...FALLBACK, ...prefs };
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* 存储不可用时只影响下次启动，本次仍然生效 */
  }
  applyUiPrefs(next);
  return next;
}
