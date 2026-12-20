/**
 * 失败 toast 短时间去重（2026-12-21）。
 * 同一条错误文案在 windowMs 内重复触发时只弹一次，避免连点/重复请求刷屏。
 */
export const TOAST_DEDUPE_WINDOW_MS = 3000;

export function isDuplicateErrorToast(last, message, now = Date.now(), windowMs = TOAST_DEDUPE_WINDOW_MS) {
  if (!last || !message) return false;
  if (last.message !== message) return false;
  if (last.tone !== 'error') return false;
  const elapsed = Number(now) - Number(last.at);
  return Number.isFinite(elapsed) && elapsed >= 0 && elapsed < windowMs;
}

export default isDuplicateErrorToast;
