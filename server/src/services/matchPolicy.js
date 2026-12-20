'use strict';

/**
 * 对局/票据回收的时间策略（2026-12-21）。
 *
 * - 平台侧等待 60 秒：玩家在平台侧等待（未准备或未进服）超过该时长，
 *   回收该对局与票据（waiting 对局取消、未进局/无对局的票据关闭）。
 * - 进游戏 180 秒：玩家进服后 3 分钟内没有进入比赛状态，视为弃权并结束比赛。
 *   这一条必须以插件上报信号为准；默认关闭（INGAME_FORFEIT_ENABLED=0），
 *   未接入插件信号时绝不单方面把正常对局判弃权。
 * - 插件练习窗口：平台计时起点必须晚于插件练习窗口（由插件信号给出窗口结束时间），
 *   另可用 INGAME_PRACTICE_GRACE_SEC 追加平台侧安全余量，默认 0。
 */
const DEFAULT_PLATFORM_WAIT_SECONDS = 60;
const DEFAULT_INGAME_FORFEIT_SECONDS = 180;
const DEFAULT_INGAME_PRACTICE_GRACE_SECONDS = 0;

function positiveInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function platformWaitTimeoutSeconds() {
  return positiveInt(process.env.PLATFORM_WAIT_TIMEOUT_SEC, DEFAULT_PLATFORM_WAIT_SECONDS);
}

function ingameForfeitSeconds() {
  return positiveInt(process.env.INGAME_FORFEIT_SEC, DEFAULT_INGAME_FORFEIT_SECONDS);
}

function ingameForfeitEnabled() {
  return String(process.env.INGAME_FORFEIT_ENABLED || '0') === '1';
}

function ingamePracticeGraceSeconds() {
  const n = Number(process.env.INGAME_PRACTICE_GRACE_SEC);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : DEFAULT_INGAME_PRACTICE_GRACE_SECONDS;
}

module.exports = {
  DEFAULT_PLATFORM_WAIT_SECONDS,
  DEFAULT_INGAME_FORFEIT_SECONDS,
  DEFAULT_INGAME_PRACTICE_GRACE_SECONDS,
  platformWaitTimeoutSeconds,
  ingameForfeitSeconds,
  ingameForfeitEnabled,
  ingamePracticeGraceSeconds,
};
