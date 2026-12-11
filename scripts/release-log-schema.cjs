#!/usr/bin/env node
'use strict';

/**
 * 发布记录的数据结构定义与校验（release-log.cjs 与 check-release-log.cjs 共用一份）。
 *
 * 记录文件：docs/kb/release/releases.jsonl —— 追加式 JSON Lines，一行一条发布记录。
 * 痛点词表：docs/kb/release/pain-points.json —— 受控 code 列表，词表外只能走 custom。
 *
 * 约定（来自事项简报）：
 *   - 阶段名固定，不允许自由填写；
 *   - 每段耗时必须标来源 auto（自动打点）/ manual（人工补填），统计时分开看；
 *   - 痛点必须用受控词表，否则自由文本无法统计高频；
 *   - custom 痛点必须带分类（配置 / 权限 / 网络 / 工具 / 流程 / 沟通 / 外部依赖）。
 */

const fs = require('fs');
const path = require('path');

const STAGES = ['预检', '备份', '停服', '迁移', '起服', '核对', '实点'];
const STAGE_SET = new Set(STAGES);
const STATUSES = ['success', 'partial', 'failed'];
const SEVERITIES = ['blocker', 'high', 'low'];
const SOURCES = ['auto', 'manual'];
const CATEGORIES = ['配置', '权限', '网络', '工具', '流程', '沟通', '外部依赖'];
const CUSTOM_CODE = 'custom';
// 更新难度 / 运维分档（小 / 中 / 大），由发布人在记录里标注，工具不自动推断
const TIERS = ['small', 'medium', 'large'];

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_DIR = path.join(ROOT, 'docs', 'kb', 'release');

function resolvePaths(opts = {}) {
  const dir = opts.dir ? path.resolve(opts.dir) : DEFAULT_DIR;
  return {
    dir,
    records: opts.records ? path.resolve(opts.records) : path.join(dir, 'releases.jsonl'),
    vocab: opts.vocab ? path.resolve(opts.vocab) : path.join(dir, 'pain-points.json'),
    pending: path.join(dir, '.pending'),
    examples: path.join(dir, 'examples'),
    report: path.join(ROOT, 'docs', 'kb', 'decision', 'release-time-analysis.md'),
  };
}

function loadVocabulary(file) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`痛点词表读取失败 (${file}): ${err.message}`);
  }
  const points = Array.isArray(raw.points) ? raw.points : [];
  const codes = new Set(points.map((p) => p && p.code).filter(Boolean));
  codes.add(CUSTOM_CODE);
  const categories = Array.isArray(raw.categories) && raw.categories.length ? raw.categories : CATEGORIES;
  return { file, raw, points, codes, categories };
}

function isIso(s) {
  if (typeof s !== 'string' || !s) return false;
  const t = Date.parse(s);
  return Number.isFinite(t);
}

function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

/**
 * 校验一条发布记录。
 * @param {object} rec 记录对象
 * @param {object} vocab loadVocabulary 的返回值
 * @param {object} [opts] { partial: true } 时允许尚未结束的记录（endedAt / status 可空）
 * @returns {string[]} 错误列表，空数组表示通过
 */
function validateRecord(rec, vocab, opts = {}) {
  const partial = !!opts.partial;
  const errs = [];
  const push = (msg) => errs.push(msg);
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) {
    return ['记录必须是 JSON 对象'];
  }

  for (const key of ['id', 'version', 'env', 'operator']) {
    if (typeof rec[key] !== 'string' || !rec[key].trim()) push(`字段 ${key} 缺失或不是非空字符串`);
  }
  if (!isIso(rec.startedAt)) push('字段 startedAt 缺失或不是合法时间字符串');

  if (partial) {
    if (rec.endedAt != null && !isIso(rec.endedAt)) push('字段 endedAt 不是合法时间字符串');
  } else {
    if (!isIso(rec.endedAt)) push('字段 endedAt 缺失或不是合法时间字符串');
    if (typeof rec.status !== 'string' || !STATUSES.includes(rec.status)) {
      push(`字段 status 缺失或不在 ${STATUSES.join('/')} 之内`);
    }
  }
  if (isIso(rec.startedAt) && isIso(rec.endedAt) && Date.parse(rec.endedAt) < Date.parse(rec.startedAt)) {
    push('endedAt 早于 startedAt');
  }

  if (!Array.isArray(rec.content)) push('字段 content 必须是数组');
  else if (rec.content.some((c) => typeof c !== 'string')) push('content 里的每一项都必须是字符串');

  if (!Array.isArray(rec.stages)) push('字段 stages 必须是数组');
  else {
    rec.stages.forEach((st, i) => {
      const at = `stages[${i}]`;
      if (!st || typeof st !== 'object') { push(`${at} 必须是对象`); return; }
      if (!STAGE_SET.has(st.name)) push(`${at}.name 不在固定阶段列表内（${STAGES.join('/')}）`);
      if (st.startedAt != null && !isIso(st.startedAt)) push(`${at}.startedAt 不是合法时间字符串`);
      if (st.endedAt != null && !isIso(st.endedAt)) push(`${at}.endedAt 不是合法时间字符串`);
      if (!isNum(st.durationSec) || st.durationSec < 0) push(`${at}.durationSec 缺失或不是非负数字`);
      if (typeof st.source !== 'string' || !SOURCES.includes(st.source)) {
        push(`${at}.source 缺失或不是 ${SOURCES.join('/')}`);
      }
      // 时间顺序：结束不得早于开始；起止时间不得落在未来
      if (isIso(st.startedAt) && isIso(st.endedAt) && Date.parse(st.endedAt) < Date.parse(st.startedAt)) {
        push(`${at}.endedAt 早于 startedAt`);
      }
      if (isIso(st.endedAt) && Date.parse(st.endedAt) > Date.now()) {
        push(`${at}.endedAt 落在未来（${st.endedAt}），不应记录尚未发生的结束时间`);
      }
      // 显式给了起止时间的阶段（补录历史发布）：时刻必须落在本次发布的时间窗内
      if (st.timeSource === 'explicit') {
        if (!isIso(st.startedAt) || !isIso(st.endedAt)) {
          push(`${at} 标了 timeSource=explicit，必须同时有 startedAt 与 endedAt`);
        } else if (isIso(rec.startedAt) && isIso(rec.endedAt)) {
          if (Date.parse(st.startedAt) < Date.parse(rec.startedAt)
            || Date.parse(st.endedAt) > Date.parse(rec.endedAt)) {
            push(`${at} 的显式起止时间落在本次发布的时间窗（${rec.startedAt} ~ ${rec.endedAt}）之外`);
          }
        }
      }
    });
  }

  if (!partial && !isNum(rec.downtimeSec)) push('字段 downtimeSec 缺失或不是数字');
  else if (rec.downtimeSec != null && (!isNum(rec.downtimeSec) || rec.downtimeSec < 0)) {
    push('字段 downtimeSec 不是非负数字');
  }

  if (rec.onlineAtStart !== null && rec.onlineAtStart !== undefined && typeof rec.onlineAtStart !== 'boolean') {
    push('字段 onlineAtStart 必须是 true / false / null');
  }

  // 更新难度 / 运维分档：缺档允许（旧记录没有这个字段），但写了必须是合法档位
  if (rec.updateTier !== undefined && rec.updateTier !== null) {
    if (typeof rec.updateTier !== 'string' || !TIERS.includes(rec.updateTier)) {
      push('字段 updateTier 必须是 ' + TIERS.join(' / ') + ' 之一');
    }
  }
  if (rec.tierBasis !== undefined && rec.tierBasis !== null && typeof rec.tierBasis !== 'string') {
    push('字段 tierBasis 必须是字符串');
  }
  if (rec.note !== undefined && rec.note !== null && typeof rec.note !== 'string') {
    push('字段 note 必须是字符串');
  }

  // 协调侧耗时与尝试次数（2026-12-11 用户拍板新增）：
  // 缺字段不算错（旧记录没有这两个字段），只是无法参与统计；
  // 写了就必须合法，且耗时必须标来源（auto / manual），否则统计时无法分开看。
  if (rec.coordinationSec !== undefined && rec.coordinationSec !== null) {
    if (!isNum(rec.coordinationSec) || rec.coordinationSec < 0) {
      push('字段 coordinationSec 不是非负数字');
    }
    if (typeof rec.coordinationSource !== 'string' || !SOURCES.includes(rec.coordinationSource)) {
      push(`字段 coordinationSec 存在时必须带 coordinationSource（${SOURCES.join('/')}）`);
    }
  } else if (rec.coordinationSource !== undefined && rec.coordinationSource !== null) {
    if (typeof rec.coordinationSource !== 'string' || !SOURCES.includes(rec.coordinationSource)) {
      push(`字段 coordinationSource 必须是 ${SOURCES.join('/')} 之一`);
    }
  }
  if (rec.coordinationNote !== undefined && rec.coordinationNote !== null
    && typeof rec.coordinationNote !== 'string') {
    push('字段 coordinationNote 必须是字符串');
  }
  if (rec.attempts !== undefined && rec.attempts !== null) {
    if (!Number.isInteger(rec.attempts) || rec.attempts < 1) {
      push('字段 attempts 必须是 >= 1 的整数');
    }
  }
  if (rec.attemptsNote !== undefined && rec.attemptsNote !== null && typeof rec.attemptsNote !== 'string') {
    push('字段 attemptsNote 必须是字符串');
  }

  if (!Array.isArray(rec.painPoints)) push('字段 painPoints 必须是数组');
  else {
    rec.painPoints.forEach((p, i) => {
      const at = `painPoints[${i}]`;
      if (!p || typeof p !== 'object') { push(`${at} 必须是对象`); return; }
      if (typeof p.code !== 'string' || !p.code.trim()) push(`${at}.code 缺失`);
      else if (!vocab.codes.has(p.code)) push(`${at}.code "${p.code}" 不在痛点词表内（词表外请用 custom）`);
      if (p.code === CUSTOM_CODE) {
        if (typeof p.category !== 'string' || !vocab.categories.includes(p.category)) {
          push(`${at} 是 custom 痛点，必须带合法 category（${vocab.categories.join('/')}）`);
        }
      }
      if (typeof p.stage !== 'string' || !STAGE_SET.has(p.stage)) {
        push(`${at}.stage 不在固定阶段列表内（${STAGES.join('/')}）`);
      }
      if (typeof p.title !== 'string' || !p.title.trim()) push(`${at}.title 缺失或不是非空字符串`);
      if (typeof p.severity !== 'string' || !SEVERITIES.includes(p.severity)) {
        push(`${at}.severity 缺失或不是 ${SEVERITIES.join('/')}`);
      }
      if (p.costSec != null && (!isNum(p.costSec) || p.costSec < 0)) push(`${at}.costSec 不是非负数字`);
      if (p.resolution != null && typeof p.resolution !== 'string') push(`${at}.resolution 必须是字符串`);
      if (p.resolved != null && typeof p.resolved !== 'boolean') push(`${at}.resolved 必须是布尔值`);
    });
  }

  if (!Array.isArray(rec.failures)) push('字段 failures 必须是数组');
  else {
    rec.failures.forEach((f, i) => {
      const at = `failures[${i}]`;
      if (!f || typeof f !== 'object') { push(`${at} 必须是对象`); return; }
      if (typeof f.stage !== 'string' || !STAGE_SET.has(f.stage)) {
        push(`${at}.stage 不在固定阶段列表内（${STAGES.join('/')}）`);
      }
      for (const key of ['reason', 'error', 'handling', 'result']) {
        if (typeof f[key] !== 'string' || !f[key].trim()) push(`${at}.${key} 缺失或不是非空字符串`);
      }
      if (f.costSec != null && (!isNum(f.costSec) || f.costSec < 0)) push(`${at}.costSec 不是非负数字`);
    });
  }

  return errs;
}

/** 校验词表本身：code 唯一、分类在固定列表内。 */
function validateVocabulary(vocab) {
  const errs = [];
  const seen = new Set();
  for (const p of vocab.points) {
    if (!p || typeof p.code !== 'string' || !p.code.trim()) {
      errs.push('词表条目缺少 code');
      continue;
    }
    if (seen.has(p.code)) errs.push(`词表 code 重复: ${p.code}`);
    seen.add(p.code);
    if (p.code === CUSTOM_CODE) errs.push('词表不应包含 custom（custom 是保留字）');
    if (typeof p.title !== 'string' || !p.title.trim()) errs.push(`词表条目 ${p.code} 缺少 title`);
    if (typeof p.category !== 'string' || !vocab.categories.includes(p.category)) {
      errs.push(`词表条目 ${p.code} 的 category 不在 ${vocab.categories.join('/')} 之内`);
    }
  }
  return errs;
}

module.exports = {
  STAGES,
  STAGE_SET,
  STATUSES,
  TIERS,
  SEVERITIES,
  SOURCES,
  CATEGORIES,
  CUSTOM_CODE,
  ROOT,
  DEFAULT_DIR,
  resolvePaths,
  loadVocabulary,
  validateRecord,
  validateVocabulary,
  isIso,
  isNum,
};
