'use strict';

/** 统一的业务错误：带 HTTP 状态码和机器可读 code，前端按 code 做文案/分支 */
class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const badRequest = (message, details) => new ApiError(400, 'BAD_REQUEST', message, details);
const unauthorized = (message) => new ApiError(401, 'AUTH_REQUIRED', message);
const forbidden = (message) => new ApiError(403, 'FORBIDDEN', message);
const notFound = (message) => new ApiError(404, 'NOT_FOUND', message);
const conflict = (message) => new ApiError(409, 'CONFLICT', message);

/**
 * MySQL 唯一键冲突 → 与既有应用层检查一致的 409 文案。
 *
 * 应用层「先查后写」挡不住并发：两个请求可能同时通过存在性检查。
 * 唯一索引（uk_game_name 等）兜底之后，写入会抛 ER_DUP_ENTRY，
 * 这里把它翻译成用户看得懂的提示，而不是笼统的「数据已存在」。
 *
 * keyMap 形如 { uk_game_name: '游戏昵称已被使用，请换一个' }；
 * 认不出是哪个键就返回 null，交给全局 errorHandler 的兜底（它还兜着其它唯一键）。
 *
 * 键名匹配必须是**精确匹配**：MySQL 报错里的键名形如 `users.uk_game_name`（带表名前缀），
 * 少数情况不带前缀就是 `uk_game_name`。用子串匹配的话，将来出现 `uk_game_name_history`
 * 这种以 uk_game_name 开头的索引名，会被误翻译成「昵称已被使用」——文案说谎，
 * 而且会把本该走全局兜底的其它唯一键错误地报成昵称冲突。
 * 判定：键名 == 目标名，或键名以 `.` + 目标名 结尾。
 */
function duplicateConflict(err, keyMap) {
  if (!err || err.code !== 'ER_DUP_ENTRY') return null;
  const message = String(err.sqlMessage || err.message || '');
  const matched = /for key '([^']+)'/.exec(message);
  const key = matched ? matched[1] : '';
  if (!key) return null;
  for (const [name, text] of Object.entries(keyMap || {})) {
    if (key === name || key.endsWith('.' + name)) return conflict(text);
  }
  return null;
}

module.exports = {
  ApiError,
  badRequest,
  unauthorized,
  forbidden,
  notFound,
  conflict,
  duplicateConflict,
};
