/**
 * 平台错误文案收口（2026-12-10 · 平台设计师任务）
 *
 * 收口前的现状：全站 80 多处 catch 直接把 err.message 甩给玩家，
 * 有的来自后端业务（"房间已被锁定"），有的是接口层抛出来的英文技术串
 * （"fetch failed" / "socket hang up" / "平台服务返回异常（HTTP 500）"），
 * 同一类失败在不同页面说法都不一样，玩家看到的是接口日志，不是界面语言。
 *
 * 收口后的三条规则：
 *   1. 技术性失败 → 走下面这张统一文案表：一句结论 + 一个下一步；
 *   2. 后端业务中文（带中文的完整短句）→ 原样保留，那是业务事实不是错误分类；
 *   3. 什么都判断不出来 → 落到调用方给的场景兜底文案，不写"未知错误"。
 *
 * 另有一条硬约束：错误文案里不出现"服务器状态 / 还在服务器里 / 已退出"这类
 * 会让玩家以为界面还停在服务器状态的措辞——出了错就是出了错，不牵扯服务器状态。
 */

/** 统一文案表：结论 + 下一步，句式全站一致 */
export const ERROR_TEXT = {
  network: '连不上平台服务器，请检查网络后重试',
  timeout: '请求超时了，请稍后再试',
  unauthorized: '登录状态已失效，请重新登录',
  forbidden: '这个操作需要更高权限',
  notFound: '没找到要操作的内容',
  conflict: '和当前状态冲突了，刷新后再试',
  tooMany: '操作太频繁了，稍等一下再试',
  tooLarge: '内容太大了，请精简后再试',
  server: '平台服务暂时不可用，请稍后再试',
  unknown: '操作没成功，请稍后再试',
  // 2026-12-12 打磨：补账号锁、密码错、验证码错三类「玩家自己能解决」的错误。
  // 原来这几类都落到兜底「操作没成功，请稍后再试」，玩家不知道是自己密码打错
  // 还是该等一会儿，白白重试。
  accountLocked: '账号已被锁定，请稍后再试或联系管理员',
  wrongPassword: '账号或密码不对，请重新输入',
  codeInvalid: '验证码不对或已过期，请重新获取',
};

/** HTTP 状态码 → 文案 */
const STATUS_TEXT = {
  400: '提交的内容不合法，请检查后重试',
  401: ERROR_TEXT.unauthorized,
  403: ERROR_TEXT.forbidden,
  404: ERROR_TEXT.notFound,
  409: ERROR_TEXT.conflict,
  413: ERROR_TEXT.tooLarge,
  422: '提交的内容不合法，请检查后重试',
  429: ERROR_TEXT.tooMany,
};

/**
 * 接口层错误码 → 文案（api.cjs 的 ApiError.code）。
 * 2026-12-12 补齐：ACCOUNT_LOCKED / VALIDATION_FAILED / BAD_JSON /
 * INTERNAL_ERROR / TIMEOUT / BACKEND_UNREACHABLE / UPLOAD_FAILED /
 * DOWNLOAD_FAILED 原来都没进表，会掉到「未知错误」兜底。
 */
const CODE_TEXT = {
  UNAUTHORIZED: ERROR_TEXT.unauthorized,
  FORBIDDEN: ERROR_TEXT.forbidden,
  NOT_FOUND: ERROR_TEXT.notFound,
  CONFLICT: ERROR_TEXT.conflict,
  RATE_LIMITED: ERROR_TEXT.tooMany,
  TOO_MANY_REQUESTS: ERROR_TEXT.tooMany,
  VALIDATION_ERROR: '提交的内容不合法，请检查后重试',
  VALIDATION_FAILED: '提交的内容不合法，请检查后重试',
  INVALID_INPUT: '提交的内容不合法，请检查后重试',
  BAD_REQUEST: '提交的内容不合法，请检查后重试',
  BAD_JSON: '提交的内容格式不对，请检查后重试',
  ACCOUNT_LOCKED: ERROR_TEXT.accountLocked,
  INTERNAL_ERROR: ERROR_TEXT.server,
  TIMEOUT: ERROR_TEXT.timeout,
  BACKEND_UNREACHABLE: ERROR_TEXT.network,
  NETWORK_ERROR: ERROR_TEXT.network,
  UPLOAD_FAILED: '上传没成功，请检查网络后重试',
  DOWNLOAD_FAILED: '下载没成功，请检查网络后重试',
  // 登录失败：账号不存在 / 密码错，后端统一给 401 + 这条 code
  INVALID_CREDENTIALS: ERROR_TEXT.wrongPassword,
  WRONG_PASSWORD: ERROR_TEXT.wrongPassword,
  INVALID_PASSWORD: ERROR_TEXT.wrongPassword,
  // 验证码 / 动态码 / 重置令牌
  INVALID_CODE: ERROR_TEXT.codeInvalid,
  CODE_EXPIRED: ERROR_TEXT.codeInvalid,
  INVALID_RESET_TOKEN: ERROR_TEXT.codeInvalid,
  INVALID_OTP: ERROR_TEXT.codeInvalid,
};

/** 连接层错误码 → 文案 */
const NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'ETIMEDOUT',
  'ERR_NETWORK',
  'NETWORK_ERROR',
  'NETWORK',
]);

const HAS_CN = /[\u4e00-\u9fa5]/;

const statusOf = (err) => Number(err?.status || err?.statusCode || 0);
const codeOf = (err) => String(err?.code || '').toUpperCase();

/** 用户自己取消了（选文件、关弹窗）——不是错误，不弹提示 */
export function isCanceled(err) {
  const code = codeOf(err);
  return code === 'CANCELED' || code === 'ERR_CANCELED' || err?.name === 'AbortError';
}

/**
 * 把任意异常收成一句玩家看得懂的话。
 *
 * @param {*} err 捕获到的异常
 * @param {string} [fallback] 场景兜底文案（按场景写，不要写"未知错误"）
 * @returns {string}
 */
export function errorText(err, fallback = ERROR_TEXT.unknown) {
  if (!err) return fallback;

  const status = statusOf(err);
  const code = codeOf(err);
  const raw = String(err?.message || err || '').trim();

  // 后端已经给出可执行的中文业务原因（如「该服务器正在进行排位赛，只有本场参赛玩家可以进入」）
  // 必须原样保留；否则 /ranked 的 BAD_REQUEST / 409 会被通用表覆盖成一句「提交的内容不合法」。
  // 只放行短句；网络/服务端壳层的技术文案仍走统一分类表。
  if (
    HAS_CN.test(raw) &&
    raw.length <= 60 &&
    !/^(平台服务返回异常|网络错误|连接平台服务超时|连不上平台服务|服务器内部错误)/.test(raw)
  ) return raw;

  if (status && STATUS_TEXT[status]) return STATUS_TEXT[status];
  if (code && CODE_TEXT[code]) return CODE_TEXT[code];
  if (code.startsWith('HTTP_')) {
    const httpStatus = Number(code.slice(5));
    if (STATUS_TEXT[httpStatus]) return STATUS_TEXT[httpStatus];
    if (httpStatus >= 500) return ERROR_TEXT.server;
  }
  if (NETWORK_CODES.has(code)) return ERROR_TEXT.network;

  if (/timeout|timed out|超时/i.test(raw)) return ERROR_TEXT.timeout;
  if (/unauthor|not logged|登录(状态)?(已)?(失效|过期)|token (expired|invalid)|\b401\b/i.test(raw)) {
    return ERROR_TEXT.unauthorized;
  }
  // 2026-12-12 打磨：账号锁 / 密码错 / 验证码错三类自己就能解决的情况，
  // 原来会一路掉到「未知错误」兜底，玩家不知道自己该改什么。
  if (/account.{0,6}lock|locked|锁定|封禁/i.test(raw)) return ERROR_TEXT.accountLocked;
  if (/invalid.{0,10}credential|wrong.{0,6}password|密码(错|不正确|错误)|账号(不存在|或密码)/i.test(raw)) {
    return ERROR_TEXT.wrongPassword;
  }
  if (/invalid.{0,10}(code|otp|token)|验证码(不对|错误|无效|已过期)|动态码(不对|错误)/i.test(raw)) {
    return ERROR_TEXT.codeInvalid;
  }
  if (/forbidden|permission denied|权限不足|没有权限|\b403\b/i.test(raw)) return ERROR_TEXT.forbidden;
  if (/too many|rate limit|too frequent|操作太频繁|\b429\b/i.test(raw)) return ERROR_TEXT.tooMany;
  if (/conflict|冲突|\b409\b/i.test(raw)) return ERROR_TEXT.conflict;
  if (/not found|找不到|没有找到|\b404\b/i.test(raw)) return ERROR_TEXT.notFound;
  if (/payload too large|too large|内容太大|\b413\b/i.test(raw)) return ERROR_TEXT.tooLarge;
  if (/internal server|bad gateway|service unavailable|gateway timeout|\b50[0-4]\b|服务(器)?(异常|不可用|繁忙)/i.test(raw)) {
    return ERROR_TEXT.server;
  }
  if (/fetch failed|socket hang up|network|getaddrinfo|self signed|证书|ECONN|EPIPE/i.test(raw)) {
    return ERROR_TEXT.network;
  }

  return fallback;
}

/**
 * 错误编号：给管理员一个能对照日志的短码。
 *
 * 界面上不再显示原始技术错误串（那是接口日志，不是界面语言），
 * 但出问题时还能定位到具体那一次崩溃：同一个错误算出来的编号是固定的，
 * 管理员拿编号去 console 里搜就能对上原始堆栈。
 */
export function errorCode(err) {
  const raw = String(err?.stack || err?.message || err || '');
  let hash = 0;
  for (let i = 0; i < raw.length; i += 1) {
    hash = (hash * 31 + raw.charCodeAt(i)) >>> 0;
  }
  return 'EB-' + hash.toString(16).toUpperCase().padStart(8, '0');
}

/** 提示语气：全站只认这四个（ok / error / info / loading） */
export const TOAST_TONE = {
  ok: 'ok',
  error: 'error',
  info: 'info',
  loading: 'loading',
};
