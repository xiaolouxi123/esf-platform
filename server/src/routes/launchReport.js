'use strict';

const express = require('express');
const { z } = require('zod');

const { q } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { launchReportLimiter } = require('../middleware/rateLimit');

const router = express.Router();

/**
 * 启动失败上报（方案《点进服必须真的连到票指定的房间》§3.5 / §3.6）。
 *
 * 玩家在平台点「进入房间」之后，客户端启动游戏可能失败：参数没送到真正的游戏进程、
 * 连不上票指定的房间、服务端拒绝凭证…… 过去这些失败平台侧完全看不见（客户端不写日志、
 * 服务器不记请求日志），值班台只能找玩家要日志和截图。这个接口把**已脱敏**的失败现场收进库。
 *
 * 隐私边界（方案 §3.5「不上传 IP、昵称全文、token、引擎日志原文」）：
 *   1. 任何字段里出现 32 位 hex 凭证 → 直接 400 拒绝（不落库）；
 *   2. detail 里出现 IP 形态字符串（1.2.3.4:27015 / 裸 IPv4）→ 400 拒绝；
 *   3. schema 用 .strict()：未知字段（玩家 IP、昵称等）根本进不来；
 *   4. entryExe / realExe 只收纯文件名，不收路径。
 *   5. address 落库（迁移 064 补的列），但它是**客户端上报值、服务端未校验**：.strict() 只挡
 *      未知字段名，挡不住 address 里的内容。玩家 IP 不由平台采集，但客户端可以往这个字段
 *      写任意不超过 64 字符的文本。要不要按票取权威地址、要不要加格式与一致性校验，
 *      留到统一发版前由用户定，这轮不改行为。
 *
 * 限流按用户维度（launchReportLimiter 挂在 requireAuth 之后，拿得到 req.user）。
 */

/** 32 位 hex 凭证：launch_tokens.token 就是 CHAR(32)（16 字节随机 hex），见 sql/001_schema.sql */
const TOKEN_RE = /(?:^|[^0-9a-fA-F])[0-9a-fA-F]{32}(?![0-9a-fA-F])/;

/** IP 形态：裸 IPv4 或带端口的 IPv4（127.0.0.1:27015） */
const IP_RE = /(?:^|[^\d.])((?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?)(?![\d.])/;

/** exe 只收纯文件名：字母数字、空格、点、下划线、括号、加减号 */
const EXE_CHARS_RE = /^[A-Za-z0-9][A-Za-z0-9 ._()+-]*$/;

/** 收集 body 里所有字符串（含 signals 的键与值、missingArgs 的元素），用来扫凭证 */
function collectStrings(value, out) {
  const list = out || [];
  if (typeof value === 'string') {
    list.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, list);
  } else if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      list.push(key);
      collectStrings(value[key], list);
    }
  }
  return list;
}

/** exe 文件名校验：路径分隔符 / .. / 冒号 一律拒绝 */
function exeName(field) {
  return z
    .string()
    .trim()
    .min(1)
    .max(128)
    .superRefine((value, ctx) => {
      const bad = [];
      if (/[\\/]/.test(value)) bad.push('路径分隔符');
      if (value.includes('..')) bad.push('..');
      if (value.includes(':')) bad.push('冒号');
      if (bad.length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${field} 只接受纯文件名，不允许 ${bad.join('、')}`,
        });
        return;
      }
      if (!EXE_CHARS_RE.test(value) || !/\.exe$/i.test(value)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${field} 只接受 .exe 文件名`,
        });
      }
    });
}

/** signals：引擎日志分类等信号，键值都是 string / boolean，最多 8 个键，整体不超过 1024 字节 */
const signalsSchema = z
  .record(z.union([z.string(), z.boolean()]))
  .refine((value) => Object.keys(value).length <= 8, { message: 'signals 最多 8 个键' })
  .refine((value) => Buffer.byteLength(JSON.stringify(value), 'utf8') <= 1024, {
    message: 'signals 序列化后不得超过 1024 字节',
  });

const reportSchema = z
  .object({
    serverKey: z.string().trim().max(32).nullish(),
    // address 落库（064 迁移补的列）：客户端上报值，服务端不校验 —— 只限 64 字符，
    // 不做格式与一致性校验。玩家 IP 不由平台采集，但客户端可以往这里写任意文本。
    address: z.string().trim().max(64).nullish(),
    purpose: z.enum(['join', 'spectate', 'custom', 'local', 'guest']).nullish(),
    stage: z.string().trim().min(1).max(32),
    reasonCode: z.string().trim().min(1).max(48),
    detail: z.string().max(2048).nullish(),
    launcherVersion: z.string().trim().max(32).nullish(),
    entryExe: exeName('entryExe').nullish(),
    realExe: exeName('realExe').nullish(),
    argsDelivered: z.boolean().nullish(),
    missingArgs: z.array(z.string().max(128)).max(16).nullish(),
    signals: signalsSchema.nullish(),
    elapsedMs: z.number().int().min(0).max(600000).nullish(),
    clientOs: z.string().trim().max(64).nullish(),
  })
  .strict()
  .superRefine((body, ctx) => {
    const strings = collectStrings(body, []);
    if (strings.some((text) => TOKEN_RE.test(text))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: '上报内容里不能出现凭证明文（32 位 hex），请脱敏后再上报',
      });
    }
    if (body.detail && IP_RE.test(body.detail)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'detail 里不能出现 IP 地址，请脱敏后再上报',
      });
    }
  });

/**
 * missing_args 列是 VARCHAR(2048)：16 项 × 128 字符加上 JSON 的引号逗号可能超。
 * 装不下就从尾部丢项 —— 写失败等于丢掉现场，比少几个参数项糟糕得多。
 */
function packMissingArgs(items) {
  if (!Array.isArray(items) || items.length === 0) return null;
  const kept = items.slice();
  let json = JSON.stringify(kept);
  while (json.length > 2048 && kept.length > 1) {
    kept.pop();
    json = JSON.stringify(kept);
  }
  return json.length > 2048 ? null : json;
}

/** 玩家点了「进入房间」但没进成：收一条已脱敏的失败报告 */
router.post('/launch-report', requireAuth, launchReportLimiter, async (req, res, next) => {
  try {
    const body = reportSchema.parse(req.body || {});

    const result = await q(
      `INSERT INTO launch_reports
         (user_id, server_key, address, purpose, stage, reason_code, detail, launcher_version,
          entry_exe, real_exe, args_delivered, missing_args, signals, elapsed_ms, client_os)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.user.id,
        body.serverKey || null,
        body.address || null,
        body.purpose || null,
        body.stage,
        body.reasonCode,
        body.detail || null,
        body.launcherVersion || null,
        body.entryExe || null,
        body.realExe || null,
        body.argsDelivered ? 1 : 0,
        packMissingArgs(body.missingArgs),
        body.signals ? JSON.stringify(body.signals) : null,
        body.elapsedMs === undefined || body.elapsedMs === null ? null : body.elapsedMs,
        body.clientOs || null,
      ]
    );

    res.status(201).json({ ok: true, data: { id: Number(result.insertId) } });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
