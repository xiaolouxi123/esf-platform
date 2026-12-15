/**
 * 排位页数据的内存缓存。
 *
 * 问题：每次点开「排位」都要等 state / 排行榜 / 战绩三个请求回来才显示内容，
 * 其中战绩一次 88KB、后端约 50 条 SQL，网络往返加上渲染能明显感觉到空等。
 * 做法：登录进大厅后后台预取一次，排位页先用缓存立即渲染，再静默刷新（stale-while-revalidate）。
 */
const TTL_MS = 90 * 1000;

// 按模式区分缓存：1v1 沿用 state/leaderboard/history，2v2 使用 ...:2v2。
// 用无原型对象接受动态 key，切模式不会互相覆盖。
const store = Object.create(null);
const savedAt = Object.create(null);

export function readRankedCache(key, ttlMs = TTL_MS) {
  if (!(key in store)) return null;
  const at = savedAt[key] || 0;
  if (!at || Date.now() - at > ttlMs) return null;
  return store[key];
}

export function writeRankedCache(key, value) {
  store[key] = value;
  savedAt[key] = Date.now();
}

export function clearRankedCache() {
  for (const key of Object.keys(store)) {
    store[key] = null;
    savedAt[key] = 0;
  }
}
