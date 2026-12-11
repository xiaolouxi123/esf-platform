#!/usr/bin/env node
'use strict';

/**
 * 发布流程记录与发布时间优化工具。
 *
 * 用法：
 *   node scripts/release-log.cjs start --version 0.6.67 --content "启动器修复" [--env prod] [--operator 心雨]
 *   node scripts/release-log.cjs stage <id> <阶段>                      # 开始该阶段（自动打点）
 *   node scripts/release-log.cjs stage <id> <阶段> --end                 # 结束该阶段（自动算耗时）
 *   node scripts/release-log.cjs stage <id> <阶段> --duration-sec 120    # 人工补填该阶段耗时
 *   node scripts/release-log.cjs run <id> --stage 预检 -- npm run build   # 包住一条命令自动计时
 *   node scripts/release-log.cjs pain <id> --stage 预检 --code build_failed --title "构建失败" --severity high [--cost-sec 300] [--resolution "修依赖后重跑"]
 *   node scripts/release-log.cjs fail <id> --stage 迁移 --reason "迁移脚本报错" --error "ER_DUP_ENTRY" --handling "改脚本重跑" --result "已恢复" [--cost-sec 420]
 *   node scripts/release-log.cjs finish <id> --status success
 *   node scripts/release-log.cjs list [--last 20]
 *   node scripts/release-log.cjs analyze [--last 30] [--out docs/kb/decision/release-time-analysis.md]
 *
 * 记录文件（追加式 JSON Lines，一行一条）：
 *   docs/kb/release/releases.jsonl
 * 痛点词表（受控 code）：
 *   docs/kb/release/pain-points.json
 * 进行中的记录放在 docs/kb/release/.pending/<id>.json，finish 时才写进 releases.jsonl。
 * 示例记录在 docs/kb/release/examples/ 下，analyze 默认不读。
 *
 * 阶段名固定：预检 / 备份 / 停服 / 迁移 / 起服 / 核对 / 实点
 * 痛点必须用受控词表；词表外只能用 custom，且必须带分类。
 * 耗时来源标 auto（自动打点）/ manual（人工补填），统计时分开看。
 *
 * 本工具只写仓库内文件，不连生产、不碰远端。
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const S = require('./release-log-schema.cjs');

const NOW = () => new Date().toISOString();

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--') {
      flags._rest = argv.slice(i + 1);
      break;
    }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      let key;
      let val;
      if (eq >= 0) {
        key = a.slice(2, eq);
        val = a.slice(eq + 1);
      } else {
        key = a.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          val = next;
          i += 1;
        } else {
          val = true;
        }
      }
      if (flags[key] === undefined) flags[key] = val;
      else if (Array.isArray(flags[key])) flags[key].push(val);
      else flags[key] = [flags[key], val];
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

function asArray(v) {
  if (v === undefined || v === true) return [];
  return Array.isArray(v) ? v : [v];
}

function die(msg, code) {
  console.error('[release-log] 错误: ' + msg);
  process.exit(code === undefined ? 1 : code);
}

function loadJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    return null;
  }
}

function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n', 'utf8');
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function makeId(version) {
  const d = new Date();
  const stamp = d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate())
    + '-' + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds());
  const rand = Math.random().toString(36).slice(2, 5);
  const v = String(version || 'rel').replace(/[^0-9A-Za-z._-]/g, '');
  return 'r-' + stamp + '-' + v + '-' + rand;
}

/* ------------------------------------------------------------------ *
 * 记录读写
 * ------------------------------------------------------------------ */

function ctxOf(flags) {
  const paths = S.resolvePaths({
    dir: typeof flags.dir === 'string' ? flags.dir : undefined,
    records: typeof flags.file === 'string' ? flags.file : undefined,
    vocab: typeof flags.vocab === 'string' ? flags.vocab : undefined,
  });
  if (typeof flags['state-dir'] === 'string') {
    paths.pending = path.resolve(flags['state-dir']);
  }
  return paths;
}

function pendingFile(paths, id) {
  return path.join(paths.pending, id + '.json');
}

function readPending(paths, id) {
  const rec = loadJson(pendingFile(paths, id));
  if (!rec) die('找不到进行中的记录 ' + id + '（可能已 finish，或 --state-dir 指错了）');
  return rec;
}

function savePending(paths, rec) {
  writeJson(pendingFile(paths, rec.id), rec);
}

function listPendingIds(paths) {
  try {
    return fs.readdirSync(paths.pending).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''));
  } catch (err) {
    return [];
  }
}

function readRecords(file) {
  const out = [];
  const bad = [];
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    return { records: [], bad: [], missing: true };
  }
  text.split(/\r?\n/).forEach((line, i) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      out.push(JSON.parse(trimmed));
    } catch (err) {
      bad.push({ line: i + 1, error: err.message });
    }
  });
  return { records: out, bad, missing: false };
}

function appendRecord(file, rec) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(rec) + '\n', 'utf8');
}

/* ------------------------------------------------------------------ *
 * 子命令
 * ------------------------------------------------------------------ */

// 协调侧耗时（coordinationSec）与尝试次数（attempts）：start / finish / patch 共用同一套入参校验。
// 口径：coordinationSec = 从用户口令到本次发布收尾的端到端墙钟 − 部署脚本执行时长；
//       attempts = 本次发布对生产执行部署脚本的尝试次数（含失败重跑）。
function applyCoordinationFlags(rec, flags) {
  if (flags['coordination-sec'] !== undefined) {
    const n = Number(flags['coordination-sec']);
    if (!Number.isFinite(n) || n < 0) die('--coordination-sec 必须是非负数字');
    rec.coordinationSec = n;
  }
  if (flags['coordination-source'] !== undefined) {
    const s = String(flags['coordination-source']).trim();
    if (!S.SOURCES.includes(s)) die('--coordination-source 必须是 ' + S.SOURCES.join(' / ') + ' 之一');
    rec.coordinationSource = s;
  }
  if (typeof flags['coordination-note'] === 'string') rec.coordinationNote = flags['coordination-note'].trim();
  if (flags.attempts !== undefined) {
    const n = Number(flags.attempts);
    if (!Number.isInteger(n) || n < 1) die('--attempts 必须是 >= 1 的整数');
    rec.attempts = n;
  }
  if (typeof flags['attempts-note'] === 'string') rec.attemptsNote = flags['attempts-note'].trim();
  if (rec.coordinationSec !== undefined && rec.coordinationSource === undefined) {
    die('给了 --coordination-sec 就必须同时给 --coordination-source（' + S.SOURCES.join(' / ') + '）');
  }
}

function cmdStart(flags) {
  const paths = ctxOf(flags);
  const version = flags.version;
  if (typeof version !== 'string' || !version.trim()) die('start 需要 --version');
  const content = asArray(flags.content).map((c) => String(c));
  const id = makeId(version);
  const rec = {
    id: id,
    version: version.trim(),
    content: content,
    env: typeof flags.env === 'string' ? flags.env.trim() : 'prod',
    operator: typeof flags.operator === 'string' ? flags.operator.trim() : 'unknown',
    startedAt: typeof flags['started-at'] === 'string' ? flags['started-at'] : NOW(),
    endedAt: null,
    status: null,
    stages: [],
    downtimeSec: 0,
    onlineAtStart: typeof flags['online-at-start'] === 'string' ? flags['online-at-start'] === 'true' : null,
    painPoints: [],
    failures: [],
  };
  if (typeof flags.scale === 'string') {
    const sc = loadJson(path.resolve(flags.scale));
    if (sc) rec.scale = sc;
  }
  if (typeof flags['update-tier'] === 'string') {
    const tier = flags['update-tier'].trim();
    if (!S.TIERS.includes(tier)) {
      die('--update-tier 必须是 ' + S.TIERS.join(' / ') + ' 之一');
    }
    rec.updateTier = tier;
  }
  if (typeof flags['tier-basis'] === 'string') rec.tierBasis = flags['tier-basis'].trim();
  if (typeof flags.note === 'string') rec.note = flags.note.trim();
  applyCoordinationFlags(rec, flags);
  savePending(paths, rec);
  console.log('已创建发布记录 ' + id);
  console.log('  版本: ' + rec.version);
  console.log('  内容: ' + (content.length ? content.join('; ') : '(未填)'));
  console.log('  记录文件: ' + paths.records);
  return 0;
}

function findStage(rec, name) {
  for (let i = rec.stages.length - 1; i >= 0; i -= 1) {
    if (rec.stages[i].name === name) return { entry: rec.stages[i], index: i };
  }
  return { entry: null, index: -1 };
}

function cmdStage(positional, flags) {
  const paths = ctxOf(flags);
  const id = positional[0];
  const stageName = positional[1];
  if (!id || !stageName) die('用法: stage <id> <阶段> [--end | --duration-sec N]');
  if (!S.STAGE_SET.has(stageName)) die('阶段名 "' + stageName + '" 不在固定列表内（' + S.STAGES.join(' / ') + '）');
  const rec = readPending(paths, id);
  const found = findStage(rec, stageName);
  const entry = found.entry;
  const open = entry && entry.endedAt == null;

  if (flags['duration-sec'] !== undefined) {
    const n = Number(flags['duration-sec']);
    if (!Number.isFinite(n) || n < 0) die('--duration-sec 必须是非负数字');
    const nowMs = Date.now();
    // 显式给了起止时间（补录历史发布时用）：保留给定时刻，不再由 finish 归位。
    const hasStart = typeof flags['started-at'] === 'string';
    const hasEnd = typeof flags['ended-at'] === 'string';
    if (hasStart !== hasEnd) {
      die('--started-at 与 --ended-at 必须同时给（补录历史发布时给出该阶段的真实起止时刻）');
    }
    let explicitStart = null;
    let explicitEnd = null;
    if (hasStart) {
      explicitStart = Date.parse(flags['started-at']);
      explicitEnd = Date.parse(flags['ended-at']);
      if (!Number.isFinite(explicitStart) || !Number.isFinite(explicitEnd)) {
        die('--started-at / --ended-at 必须是合法时间字符串');
      }
      if (explicitEnd < explicitStart) die('--ended-at 不能早于 --started-at');
      const span = Math.round((explicitEnd - explicitStart) / 1000);
      if (span !== n) {
        console.warn('[release-log] 注意：--duration-sec 填的是 ' + n + ' 秒，'
          + '与 --started-at/--ended-at 相差 ' + span + ' 秒；耗数值以 --duration-sec 为准。');
      }
    }
    if (entry) {
      // 已有该阶段的记录：就地修正，绝不追加第二条。
      // 追加会造成同一阶段重复，且按「现在 + N」算出的结束时间会落到未来。
      entry.durationSec = n;
      entry.source = 'manual';
      if (explicitStart !== null) {
        entry.startedAt = new Date(explicitStart).toISOString();
        entry.endedAt = new Date(explicitEnd).toISOString();
        entry.timeSource = 'explicit';
      } else if (entry.endedAt == null) {
        const candidate = Date.parse(entry.startedAt) + n * 1000;
        if (candidate <= nowMs) {
          entry.endedAt = new Date(candidate).toISOString();
        } else {
          entry.endedAt = new Date(nowMs).toISOString();
          console.warn('[release-log] 注意：填入的耗时 ' + n + ' 秒超过该阶段开始后到现在的用时，'
            + '结束时间取当前时刻；耗数值以填入值为准。');
        }
      } else {
        const real = Math.round((Date.parse(entry.endedAt) - Date.parse(entry.startedAt)) / 1000);
        if (real !== n) {
          console.warn('[release-log] 注意：阶段「' + stageName + '」已有实测起止时间（' + real + ' 秒），'
            + '本次只把耗数值改为 ' + n + ' 秒（source=manual），起止时间保持原样。');
        }
      }
      savePending(paths, rec);
      console.log('已人工补填 ' + id + ' 阶段「' + stageName + '」耗时 ' + n + ' 秒（就地更新已有阶段记录，未新增）');
      return 0;
    }
    let startedAt;
    let endedAt;
    if (explicitStart !== null) {
      startedAt = explicitStart;
      endedAt = explicitEnd;
    } else {
      // 该阶段还没有记录：新增一条，起止时间落在「本次发布开始」到「现在」之间，绝不落在未来。
      startedAt = Math.max(Date.parse(rec.startedAt) || nowMs, nowMs - n * 1000);
      endedAt = startedAt + n * 1000;
      if (endedAt > nowMs) {
        endedAt = nowMs;
        console.warn('[release-log] 注意：填入的耗时 ' + n + ' 秒超出本次发布开始到现在的时长，'
          + '结束时间取当前时刻；耗数值以填入值为准。');
      }
    }
    const st = {
      name: stageName,
      startedAt: new Date(startedAt).toISOString(),
      endedAt: new Date(endedAt).toISOString(),
      durationSec: n,
      source: 'manual',
    };
    if (explicitStart !== null) st.timeSource = 'explicit';
    rec.stages.push(st);
    savePending(paths, rec);
    console.log('已人工补填 ' + id + ' 阶段「' + stageName + '」耗时 ' + n + ' 秒'
      + (explicitStart !== null ? '（保留给定的起止时间）' : ''));
    return 0;
  }

  if (flags.end) {
    if (!open) die('阶段「' + stageName + '」没有在计时中，先跑 stage ' + id + ' ' + stageName);
    const endedAt = NOW();
    entry.endedAt = endedAt;
    entry.durationSec = Math.max(0, Math.round((Date.parse(endedAt) - Date.parse(entry.startedAt)) / 1000));
    entry.source = 'auto';
    savePending(paths, rec);
    console.log('阶段「' + stageName + '」结束，耗时 ' + entry.durationSec + ' 秒（auto）');
    return 0;
  }

  if (open) die('阶段「' + stageName + '」已经在计时中（--end 结束，或 --duration-sec 人工补填）');
  rec.stages.push({ name: stageName, startedAt: NOW(), endedAt: null, durationSec: null, source: 'auto' });
  savePending(paths, rec);
  console.log('阶段「' + stageName + '」开始计时');
  return 0;
}

function cmdRun(positional, flags) {
  const paths = ctxOf(flags);
  const id = positional[0];
  if (!id) die('用法: run <id> --stage <阶段> -- <命令>');
  const stageName = flags.stage;
  if (typeof stageName !== 'string' || !S.STAGE_SET.has(stageName)) {
    die('run 需要 --stage <阶段>，阶段名必须固定（' + S.STAGES.join(' / ') + '）');
  }
  const rest = flags._rest || [];
  if (!rest.length) die('run 需要在 -- 之后给出要执行的命令');
  const rec = readPending(paths, id);
  const found = findStage(rec, stageName);
  if (found.entry && found.entry.endedAt == null) die('阶段「' + stageName + '」已在计时中，先结束它');

  const command = rest.join(' ');
  const startedAt = NOW();
  const t0 = Date.now();
  console.log('[run] ' + command);
  const child = spawn(command, {
    shell: true,
    stdio: ['ignore', 'inherit', 'inherit'],
    env: process.env,
  });
  child.on('exit', (code) => {
    const endedAt = NOW();
    const durationSec = Math.max(0, Math.round((Date.now() - t0) / 1000));
    rec.stages.push({
      name: stageName,
      startedAt: startedAt,
      endedAt: endedAt,
      durationSec: durationSec,
      source: 'auto',
      command: command,
      exitCode: code === null ? 1 : code,
    });
    savePending(paths, rec);
    console.log('[run] 阶段「' + stageName + '」耗时 ' + durationSec + ' 秒（auto），退出码 ' + code);
    process.exitCode = code === null ? 1 : code;
  });
  child.on('error', (err) => {
    console.error('[run] 命令执行失败: ' + err.message);
    process.exitCode = 1;
  });
  return null;
}

function cmdPain(positional, flags) {
  const paths = ctxOf(flags);
  const vocab = S.loadVocabulary(paths.vocab);
  const id = positional[0];
  if (!id) die('用法: pain <id> --stage <阶段> --code <code> --title <标题> --severity <blocker|high|low>');
  const stageName = flags.stage;
  if (typeof stageName !== 'string' || !S.STAGE_SET.has(stageName)) {
    die('pain 需要 --stage <阶段>，阶段名必须固定（' + S.STAGES.join(' / ') + '）');
  }
  const code = flags.code;
  if (typeof code !== 'string' || !code.trim()) die('pain 需要 --code');
  if (!vocab.codes.has(code)) {
    die('痛点 code "' + code + '" 不在痛点词表内（' + paths.vocab + '）；词表外请用 --code custom 并带 --category');
  }
  const title = flags.title;
  if (typeof title !== 'string' || !title.trim()) die('pain 需要 --title');
  const severity = flags.severity;
  if (typeof severity !== 'string' || !S.SEVERITIES.includes(severity)) {
    die('--severity 必须是 ' + S.SEVERITIES.join(' / '));
  }
  let category = typeof flags.category === 'string' ? flags.category.trim() : undefined;
  if (code === S.CUSTOM_CODE) {
    if (!category) die('custom 痛点必须带 --category（' + vocab.categories.join(' / ') + '）');
    if (!vocab.categories.includes(category)) die('--category "' + category + '" 不在分类列表内');
  }
  const rec = readPending(paths, id);
  const point = {
    code: code,
    stage: stageName,
    title: title.trim(),
    severity: severity,
    costSec: flags['cost-sec'] !== undefined ? Number(flags['cost-sec']) : 0,
    resolution: typeof flags.resolution === 'string' ? flags.resolution.trim() : '',
    resolved: flags.resolved === undefined ? true : flags.resolved !== 'false' && flags.resolved !== false,
  };
  if (!Number.isFinite(point.costSec) || point.costSec < 0) die('--cost-sec 必须是非负数字');
  if (category) point.category = category;
  rec.painPoints.push(point);
  savePending(paths, rec);
  console.log('已记录痛点 [' + code + '] ' + stageName + ' / ' + severity);
  return 0;
}

function cmdFail(positional, flags) {
  const paths = ctxOf(flags);
  const id = positional[0];
  if (!id) die('用法: fail <id> --stage <阶段> --reason <原因> --error <报错> --handling <处理> --result <结果>');
  const stageName = flags.stage;
  if (typeof stageName !== 'string' || !S.STAGE_SET.has(stageName)) {
    die('fail 需要 --stage <阶段>，阶段名必须固定（' + S.STAGES.join(' / ') + '）');
  }
  for (const k of ['reason', 'error', 'handling', 'result']) {
    if (typeof flags[k] !== 'string' || !flags[k].trim()) die('fail 需要 --' + k);
  }
  const rec = readPending(paths, id);
  const item = {
    stage: stageName,
    reason: flags.reason.trim(),
    error: flags.error.trim(),
    handling: flags.handling.trim(),
    result: flags.result.trim(),
  };
  if (flags['cost-sec'] !== undefined) {
    const n = Number(flags['cost-sec']);
    if (!Number.isFinite(n) || n < 0) die('--cost-sec 必须是非负数字');
    item.costSec = n;
  }
  rec.failures.push(item);
  savePending(paths, rec);
  console.log('已记录失败 [' + stageName + '] ' + item.reason);
  return 0;
}

function cmdFinish(positional, flags) {
  const paths = ctxOf(flags);
  const vocab = S.loadVocabulary(paths.vocab);
  const id = positional[0];
  if (!id) die('用法: finish <id> --status success|partial|failed');
  const status = flags.status;
  if (typeof status !== 'string' || !S.STATUSES.includes(status)) {
    die('--status 必须是 ' + S.STATUSES.join(' / '));
  }
  const rec = readPending(paths, id);
  rec.endedAt = typeof flags['ended-at'] === 'string' ? flags['ended-at'] : NOW();
  rec.status = status;
  applyCoordinationFlags(rec, flags);
  for (const st of rec.stages) {
    if (st.endedAt == null) {
      st.endedAt = rec.endedAt;
      if (!Number.isFinite(st.durationSec)) {
        st.durationSec = Math.max(0, Math.round((Date.parse(st.endedAt) - Date.parse(st.startedAt)) / 1000));
      }
      st.source = st.source || 'auto';
    }
  }
  if (flags['downtime-sec'] !== undefined) {
    const n = Number(flags['downtime-sec']);
    if (!Number.isFinite(n) || n < 0) die('--downtime-sec 必须是非负数字');
    rec.downtimeSec = n;
  } else {
    const down = rec.stages.find((st) => st.name === '停服');
    rec.downtimeSec = down && Number.isFinite(down.durationSec) ? down.durationSec : 0;
  }
  if (flags['online-at-start'] !== undefined) {
    rec.onlineAtStart = flags['online-at-start'] === true || flags['online-at-start'] === 'true';
  }
  // 人工补填的阶段（source=manual）起止时间归位到本次发布的时间窗内：
  // 补录历史发布时，填入的耗时可能超出墙钟时长，时间戳不能落到发布结束之后。
  // 耗数值本身不变（那是要统计的量），只校正时间戳。
  // 例外：显式给了 --started-at/--ended-at 的阶段（timeSource=explicit）是补录者给的真实时刻，
  // 原样保留，不做归位。
  if (rec.startedAt && rec.endedAt) {
    const winStart = Date.parse(rec.startedAt);
    const winEnd = Date.parse(rec.endedAt);
    for (const st of rec.stages) {
      if (st.source !== 'manual' || !Number.isFinite(st.durationSec)) continue;
      if (st.timeSource === 'explicit') continue;
      let end = Date.parse(st.endedAt);
      if (!Number.isFinite(end)) continue;
      if (end > winEnd) end = winEnd;
      if (end < winStart) end = winStart;
      let begin = end - st.durationSec * 1000;
      if (begin < winStart) begin = winStart;
      st.endedAt = new Date(end).toISOString();
      st.startedAt = new Date(begin).toISOString();
    }
  }
  const errs = S.validateRecord(rec, vocab);
  if (errs.length) {
    console.error('[release-log] 记录不合法，未写入 releases.jsonl：');
    errs.forEach((e) => console.error('  - ' + e));
    process.exit(1);
  }
  appendRecord(paths.records, rec);
  try {
    fs.unlinkSync(pendingFile(paths, id));
  } catch (err) {
    /* 忽略 */
  }
  console.log('已完成 ' + id + '（' + status + '），已写入 ' + paths.records);
  return 0;
}

// patch：给「已经 finish 写进 releases.jsonl」的记录就地补录协调侧耗时 / 尝试次数。
// 仍然是一行一条：只重写目标那一行，其余行原样保留（不重新序列化、不改行尾）。
function cmdPatch(positional, flags) {
  const paths = ctxOf(flags);
  const vocab = S.loadVocabulary(paths.vocab);
  const id = positional[0];
  if (!id) {
    die('用法: patch <id> [--coordination-sec <秒> --coordination-source auto|manual] [--coordination-note <依据>]'
      + ' [--attempts <次数>] [--attempts-note <依据>]');
  }
  let raw = '';
  try {
    raw = fs.readFileSync(paths.records, 'utf8');
  } catch (err) {
    die('记录文件不存在或读不到：' + paths.records);
  }
  const eol = raw.indexOf('\r\n') >= 0 ? '\r\n' : '\n';
  const lines = raw.split(/\r?\n/);
  let hit = -1;
  let rec = null;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      die('记录文件第 ' + (i + 1) + ' 行不是合法 JSON，先修好再 patch');
    }
    if (parsed && parsed.id === id) {
      if (hit >= 0) die('记录文件里有两条 id=' + id + ' 的记录，先去重再 patch');
      hit = i;
      rec = parsed;
    }
  }
  if (hit < 0) die('记录文件里找不到 id=' + id + '（patch 只改已写进 releases.jsonl 的记录）');
  applyCoordinationFlags(rec, flags);
  const errs = S.validateRecord(rec, vocab);
  if (errs.length) {
    console.error('[release-log] 补录后记录不合法，未写回 releases.jsonl：');
    errs.forEach((e) => console.error('  - ' + e));
    process.exit(1);
  }
  lines[hit] = JSON.stringify(rec);
  fs.writeFileSync(paths.records, lines.join(eol), 'utf8');
  console.log('已就地补录 ' + id + '（仍是 一行一条，未新增记录）：'
    + (rec.coordinationSec === undefined ? '协调侧耗时 未填' : 'coordinationSec=' + rec.coordinationSec
      + '（' + rec.coordinationSource + '）')
    + '；' + (rec.attempts === undefined ? '尝试次数 未填' : 'attempts=' + rec.attempts));
  return 0;
}

function cmdList(flags) {
  const paths = ctxOf(flags);
  const res = readRecords(paths.records);
  const records = res.records;
  const last = flags.last !== undefined ? Number(flags.last) : 20;
  const rows = records.slice(-(Number.isFinite(last) && last > 0 ? last : 20));
  console.log('共 ' + records.length + ' 条记录（显示最近 ' + rows.length + ' 条）：');
  for (const r of rows) {
    const dur = r.startedAt && r.endedAt
      ? Math.round((Date.parse(r.endedAt) - Date.parse(r.startedAt)) / 1000)
      : null;
    console.log('  ' + r.id + '  v' + r.version + '  ' + String(r.status || '?').padEnd(7)
      + '  ' + r.startedAt + '  ' + (dur == null ? '时长?' : dur + 's')
      + '  痛点' + (r.painPoints || []).length + ' 失败' + (r.failures || []).length);
  }
  const pending = listPendingIds(paths);
  if (pending.length) console.log('进行中（未 finish）：' + pending.join(', '));
  return 0;
}

/* ------------------------------------------------------------------ *
 * 分析
 * ------------------------------------------------------------------ */

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const idx = ((sorted.length - 1) * p) / 100;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function stats(values) {
  const v = values.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!v.length) return { n: 0, avg: null, median: null, p90: null, min: null, max: null, sum: 0 };
  const sum = v.reduce((a, b) => a + b, 0);
  return {
    n: v.length,
    avg: sum / v.length,
    median: percentile(v, 50),
    p90: percentile(v, 90),
    min: v[0],
    max: v[v.length - 1],
    sum: sum,
  };
}

// 耗时展示口径：秒级起算。这些发布常常只有几十秒到几分钟，
// 只按分钟取整会把 7 秒显示成「0 分钟」，看不出真实量级。
function fmtDur(sec) {
  if (sec == null || !Number.isFinite(sec)) return '—';
  const s = Math.round(sec);
  if (s < 60) return s + ' 秒';
  const m = Math.floor(s / 60);
  const rest = s % 60;
  if (m < 60) return m + ' 分' + (rest ? ' ' + rest + ' 秒' : '');
  return Math.floor(m / 60) + ' 小时 ' + (m % 60) + ' 分';
}

const BUCKETS = [
  { label: '00:00-03:00', from: 0, to: 3 },
  { label: '03:00-06:00', from: 3, to: 6 },
  { label: '06:00-09:00', from: 6, to: 9 },
  { label: '09:00-12:00', from: 9, to: 12 },
  { label: '12:00-15:00', from: 12, to: 15 },
  { label: '15:00-18:00', from: 15, to: 18 },
  { label: '18:00-21:00', from: 18, to: 21 },
  { label: '21:00-24:00', from: 21, to: 24 },
];

function pct(v) {
  return v == null || !Number.isFinite(v) ? '—' : Math.round(v * 100) + '%';
}

function totalSec(rec) {
  if (!rec.startedAt || !rec.endedAt) return null;
  return Math.max(0, Math.round((Date.parse(rec.endedAt) - Date.parse(rec.startedAt)) / 1000));
}

function buildAnalysis(records, opts) {
  const o = opts || {};
  const sampleSize = records.length;
  const insufficient = sampleSize < 5;
  const notes = [];
  if (insufficient) {
    notes.push('样本不足：仅 ' + sampleSize + ' 条记录（少于 5 条），时段类结论只给描述统计与默认建议。');
  }

  const valid = records.filter((r) => r && r.startedAt);
  const durations = valid.map(totalSec).filter((n) => Number.isFinite(n));
  const downtimes = valid.map((r) => (Number.isFinite(r.downtimeSec) ? r.downtimeSec : null)).filter((n) => n !== null);
  const total = stats(durations);
  const downtime = stats(downtimes);

  const statusCount = { success: 0, partial: 0, failed: 0 };
  valid.forEach((r) => {
    if (statusCount[r.status] !== undefined) statusCount[r.status] += 1;
  });
  const rate = (k) => (valid.length ? statusCount[k] / valid.length : 0);

  // 阶段耗时分布（auto / manual 分开计数）
  const stageAll = new Map();
  const stageAuto = new Map();
  const stageManual = new Map();
  valid.forEach((rec) => {
    (rec.stages || []).forEach((st) => {
      if (!Number.isFinite(st.durationSec)) return;
      if (!stageAll.has(st.name)) stageAll.set(st.name, []);
      stageAll.get(st.name).push(st.durationSec);
      const bucket = st.source === 'manual' ? stageManual : stageAuto;
      if (!bucket.has(st.name)) bucket.set(st.name, []);
      bucket.get(st.name).push(st.durationSec);
    });
  });
  const stageSumTotal = [...stageAll.values()].reduce((acc, arr) => acc + arr.reduce((x, y) => x + y, 0), 0);
  const stageRows = [...stageAll.keys()].map((name) => {
    const s = stats(stageAll.get(name));
    return {
      name: name,
      n: s.n,
      avg: s.avg,
      median: s.median,
      p90: s.p90,
      share: stageSumTotal ? s.sum / stageSumTotal : null,
      auto: stats(stageAuto.get(name) || []).n,
      manual: stats(stageManual.get(name) || []).n,
      unstable: s.median ? s.p90 / s.median : null,
    };
  }).sort((a, b) => (b.avg || 0) - (a.avg || 0));

  // 痛点统计
  const painByCode = new Map();
  const painByStage = new Map();
  let blockerCount = 0;
  const unresolved = [];
  valid.forEach((rec) => {
    (rec.painPoints || []).forEach((p) => {
      const cost = Number.isFinite(p.costSec) ? p.costSec : 0;
      const cur = painByCode.get(p.code) || {
        code: p.code, count: 0, costSum: 0, blockers: 0, titles: new Set(),
      };
      cur.count += 1;
      cur.costSum += cost;
      if (p.severity === 'blocker') cur.blockers += 1;
      cur.titles.add(p.title);
      painByCode.set(p.code, cur);
      const sc = painByStage.get(p.stage) || new Map();
      sc.set(p.code, (sc.get(p.code) || 0) + 1);
      painByStage.set(p.stage, sc);
      if (p.severity === 'blocker') blockerCount += 1;
      if (p.resolved === false) {
        unresolved.push(Object.assign({}, p, { id: rec.id, version: rec.version }));
      }
    });
  });
  const painRows = [...painByCode.values()].map((c) => ({
    code: c.code,
    count: c.count,
    share: valid.length ? c.count / valid.length : 0,
    avgCost: c.count ? c.costSum / c.count : 0,
    totalCost: c.costSum,
    blockers: c.blockers,
    titles: [...c.titles].slice(0, 3),
  })).sort((a, b) => b.count - a.count || b.totalCost - a.totalCost);

  // 失败统计
  const failByReason = new Map();
  const failCosts = [];
  let rerunCount = 0;
  valid.forEach((rec) => {
    const list = rec.failures || [];
    if (list.length) rerunCount += 1;
    list.forEach((f) => {
      const cur = failByReason.get(f.reason) || { reason: f.reason, count: 0, costSum: 0 };
      cur.count += 1;
      const c = Number.isFinite(f.costSec) ? f.costSec : 0;
      cur.costSum += c;
      failCosts.push(c);
      failByReason.set(f.reason, cur);
    });
  });
  const failRows = [...failByReason.values()]
    .map((r) => Object.assign({}, r, { avgCost: r.count ? r.costSum / r.count : 0 }))
    .sort((a, b) => b.count - a.count);
  const failCost = stats(failCosts);

  // 时段分析
  const bucketRows = BUCKETS.map((b) => {
    const items = valid.filter((r) => {
      const h = new Date(r.startedAt).getHours();
      return h >= b.from && h < b.to;
    });
    const durs = items.map(totalSec).filter((n) => Number.isFinite(n));
    const s = stats(durs);
    const failed = items.filter((r) => r.status === 'failed').length;
    const partial = items.filter((r) => r.status === 'partial').length;
    const online = items.filter((r) => r.onlineAtStart === true).length;
    return {
      label: b.label,
      n: items.length,
      avg: s.avg,
      median: s.median,
      p90: s.p90,
      failRate: items.length ? failed / items.length : 0,
      partialRate: items.length ? partial / items.length : 0,
      successRate: items.length ? (items.length - failed - partial) / items.length : 0,
      onlineHits: online,
      onlineKnown: items.filter((r) => r.onlineAtStart !== null && r.onlineAtStart !== undefined).length,
      ids: items.map((r) => r.id),
      durations: durs,
    };
  });

  const groupStat = (arr) => {
    const durs = arr.map(totalSec).filter((n) => Number.isFinite(n));
    const s = stats(durs);
    const failed = arr.filter((r) => r.status === 'failed').length;
    return {
      n: arr.length,
      avg: s.avg,
      median: s.median,
      p90: s.p90,
      failRate: arr.length ? failed / arr.length : 0,
    };
  };
  const weekday = valid.filter((r) => {
    const d = new Date(r.startedAt).getDay();
    return d >= 1 && d <= 5;
  });
  const weekend = valid.filter((r) => {
    const d = new Date(r.startedAt).getDay();
    return d === 0 || d === 6;
  });
  const weekdayStat = groupStat(weekday);
  const weekendStat = groupStat(weekend);

  // 规模因素
  const withMigration = valid.filter((r) => r.scale && Number.isFinite(r.scale.migrationFiles));
  const withRebuild = valid.filter((r) => r.scale && r.scale.rebuildProcedures !== undefined);
  const sizeBuckets = [];
  if (withMigration.length >= 2) {
    const sorted = withMigration.map((r) => r.scale.migrationFiles).sort((a, b) => a - b);
    const split = sorted[Math.floor(sorted.length / 2)];
    const small = withMigration.filter((r) => r.scale.migrationFiles <= split);
    const large = withMigration.filter((r) => r.scale.migrationFiles > split);
    sizeBuckets.push({
      label: '迁移文件数 <= ' + split,
      n: small.length,
      avg: stats(small.map(totalSec).filter(Number.isFinite)).avg,
    });
    sizeBuckets.push({
      label: '迁移文件数 > ' + split,
      n: large.length,
      avg: stats(large.map(totalSec).filter(Number.isFinite)).avg,
    });
  }
  const scaleRecordCount = valid.filter((r) => r.scale).length;
  if (withRebuild.length >= 2) {
    const yes = withRebuild.filter((r) => r.scale.rebuildProcedures === true);
    const no = withRebuild.filter((r) => r.scale.rebuildProcedures !== true);
    sizeBuckets.push({
      label: '重建了存储过程',
      n: yes.length,
      avg: stats(yes.map(totalSec).filter(Number.isFinite)).avg,
    });
    sizeBuckets.push({
      label: '未重建存储过程',
      n: no.length,
      avg: stats(no.map(totalSec).filter(Number.isFinite)).avg,
    });
  }

  // 意外代价占比 =（实际总时长 − 各阶段基线中位之和）÷ 实际总时长
  // 取值口径：结果下限钳制在 -100%（即「实际总时长比阶段基线快 100% 以上」）。
  // 人工补填的耗时可能大于记录墙钟时长，此时原始比值会是无意义的大幅负值，
  // 钳制后只表达方向，不再放大失真幅度。
  const UNEXPECTED_FLOOR = -1;
  const stageBaseline = new Map();
  stageRows.forEach((row) => {
    if (Number.isFinite(row.median)) stageBaseline.set(row.name, row.median);
  });
  const baselineSum = [...stageBaseline.values()].reduce((a, b) => a + b, 0);
  const unexpectedRatios = [];
  let unexpectedClamped = 0;
  valid.forEach((rec) => {
    const d = totalSec(rec);
    if (!Number.isFinite(d) || baselineSum <= 0) return;
    const raw = (d - baselineSum) / d;
    if (raw < UNEXPECTED_FLOOR) unexpectedClamped += 1;
    unexpectedRatios.push(Math.max(raw, UNEXPECTED_FLOOR));
  });
  const unexpected = stats(unexpectedRatios);
  unexpected.clampedCount = unexpectedClamped;
  unexpected.floor = UNEXPECTED_FLOOR;
  const rawDowntimeShare = total.sum ? downtime.sum / total.sum : null;
  const downtimeShare = rawDowntimeShare == null ? null : Math.min(1, rawDowntimeShare);
  const downtimeShareOver = rawDowntimeShare != null && rawDowntimeShare > 1;

  // 玩家在线高峰（真实数据）
  const onlineKnownRecords = valid.filter((r) => r.onlineAtStart !== null && r.onlineAtStart !== undefined);
  const onlineBuckets = new Set();
  bucketRows.forEach((b) => {
    if (b.onlineHits > 0) onlineBuckets.add(b.label);
  });

  // 推荐窗口
  const globalMedian = total.median;
  const globalBadRate = rate('failed') + rate('partial');
  const slowExcluded = [];
  const peakExcluded = [];
  const candidates = [];
  bucketRows.forEach((b) => {
    if (b.n === 0) return;
    if (b.n >= 3) {
      const tooSlow = Number.isFinite(globalMedian) && b.avg >= globalMedian * 1.3;
      const tooBad = (b.failRate + b.partialRate) >= globalBadRate + 0.2;
      if (tooSlow || tooBad) {
        slowExcluded.push({
          label: b.label,
          reason: tooSlow ? '平均总时长 >= 全局中位 x1.3' : '失败率 >= 全局失败率 + 20 个百分点',
        });
        return;
      }
    }
    if (onlineBuckets.has(b.label)) {
      peakExcluded.push({ label: b.label, reason: '该时段有玩家在线（onlineAtStart=true）' });
      return;
    }
    candidates.push(b);
  });
  candidates.sort((a, b) => {
    if (b.successRate !== a.successRate) return b.successRate - a.successRate;
    const ad = Number.isFinite(a.avg) ? a.avg : Infinity;
    const bd = Number.isFinite(b.avg) ? b.avg : Infinity;
    if (bd !== ad) return bd - ad;
    return (a.median || 0) - (b.median || 0);
  });
  // 样本少于 5 条时不给具体时段窗口（只给描述统计 + 默认建议），时段类结论一律标注样本不足
  const recommendations = insufficient ? [] : candidates.slice(0, 3).map((b) => {
    const s = stats(b.durations);
    const useGlobal = b.n < 3;
    return {
      label: b.label,
      n: b.n,
      ids: b.ids,
      avg: b.avg,
      p50: useGlobal ? total.median : s.median,
      p90: useGlobal ? total.p90 : s.p90,
      successRate: b.successRate,
      failRate: b.failRate,
      partialRate: b.partialRate,
      basis: useGlobal ? '全局 P50-P90（该时段样本不足）' : '该时段样本 P50-P90',
    };
  });

  const defaultWindow = {
    label: '工作日凌晨 03:00-06:00',
    reason: '默认假设（缺少玩家在线真实数据时的兜底）',
  };
  const hasOnlineData = onlineKnownRecords.length > 0;

  // 阶段级省时建议
  const stageAdvice = [];
  if (stageRows.length) {
    const slowest = stageRows[0];
    stageAdvice.push('阶段「' + slowest.name + '」最耗时（平均 ' + fmtDur(slowest.avg)
      + '，占总量 ' + (slowest.share == null ? '—' : Math.round(slowest.share * 100) + '%')
      + '），建议挪到停服窗口之外提前做或并行做');
    const volatile = stageRows.filter((r) => r.unstable && r.unstable >= 1.5)
      .sort((a, b) => b.unstable - a.unstable)[0];
    if (volatile) {
      stageAdvice.push('阶段「' + volatile.name + '」最不稳定（P90/中位 = ' + volatile.unstable.toFixed(2)
        + '），建议先固化脚本或演练，把它挪到发布前完成');
    }
    if (downtimeShare != null && downtimeShare > 0.4) {
      stageAdvice.push('停服时长占总时长 ' + Math.round(downtimeShare * 100) + '%，建议压缩停服窗口内的步骤');
    }
  }

  // 发布前必做清单
  const checklist = [];
  const unresolvedSorted = unresolved.slice().sort((a, b) => (b.costSec || 0) - (a.costSec || 0));
  unresolvedSorted.slice(0, 5).forEach((p) => {
    checklist.push('处理未解决痛点 [' + p.code + '] ' + p.stage + '：' + p.title
      + '（记录 ' + p.id + '，累计代价 ' + fmtDur(p.costSec || 0) + '）');
  });
  painRows.slice(0, 3).forEach((p) => {
    checklist.push('预防高频痛点 [' + p.code + ']：历史出现 ' + p.count + ' 次，平均代价 ' + fmtDur(p.avgCost));
  });
  if (failRows.length) {
    checklist.push('针对高频失败原因「' + failRows[0].reason + '」预置处理方案（历史 ' + failRows[0].count
      + ' 次，平均恢复 ' + fmtDur(failRows[0].avgCost) + '）');
  }
  stageAdvice.forEach((a) => checklist.push(a));
  if (!checklist.length) checklist.push('（暂无足够历史数据，先补齐记录再谈清单）');

  // 风险提示：最近 3 次发布有 blocker 或失败
  const recent = valid.slice().sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt)).slice(-3);
  const risks = [];
  const risky = recent.filter((r) => r.status === 'failed'
    || (r.painPoints || []).some((p) => p.severity === 'blocker'));
  if (recent.length >= 2 && risky.length >= Math.ceil(recent.length / 2)) {
    risks.push('最近 ' + recent.length + ' 次发布里有 ' + risky.length + ' 次出现失败或 blocker（'
      + risky.map((r) => r.id).join('、') + '），建议先补一次演练再发版');
  }
  if (total.n >= 3 && downtimeShare != null && downtimeShare > 0.5) {
    risks.push('停服时长占比偏高，风险集中在停服期，建议安排值班盯服');
  }

  // 协调侧耗时与尝试次数（2026-12-11 新增维度）：缺字段不算错，但缺的记录不参与统计，
  // 报告里必须写明「无法分析」，绝不用 0 或平均值顶替。
  const coordAll = [];
  const coordAuto = [];
  const coordManual = [];
  const coordMissing = [];
  const coordRows = [];
  const attemptsAll = [];
  const attemptsMissing = [];
  const attemptsRows = [];
  valid.forEach((rec) => {
    if (Number.isFinite(rec.coordinationSec)) {
      coordAll.push(rec.coordinationSec);
      if (rec.coordinationSource === 'auto') coordAuto.push(rec.coordinationSec);
      else if (rec.coordinationSource === 'manual') coordManual.push(rec.coordinationSec);
      coordRows.push({
        id: rec.id,
        version: rec.version,
        sec: rec.coordinationSec,
        source: rec.coordinationSource || '',
        note: rec.coordinationNote || '',
      });
    } else {
      coordMissing.push({ id: rec.id, version: rec.version });
    }
    if (Number.isInteger(rec.attempts) && rec.attempts >= 1) {
      attemptsAll.push(rec.attempts);
      attemptsRows.push({
        id: rec.id,
        version: rec.version,
        attempts: rec.attempts,
        note: rec.attemptsNote || '',
      });
    } else {
      attemptsMissing.push({ id: rec.id, version: rec.version });
    }
  });
  const attemptsDistMap = new Map();
  attemptsAll.forEach((n) => attemptsDistMap.set(n, (attemptsDistMap.get(n) || 0) + 1));
  const coordination = {
    all: stats(coordAll),
    auto: stats(coordAuto),
    manual: stats(coordManual),
    missing: coordMissing,
    rows: coordRows,
    insufficient: coordAll.length < 5,
  };
  const attemptsStat = {
    all: stats(attemptsAll),
    missing: attemptsMissing,
    rows: attemptsRows,
    insufficient: attemptsAll.length < 5,
    dist: [...attemptsDistMap.entries()].map(([n, c]) => ({ attempts: n, records: c })).sort((x, y) => x.attempts - y.attempts),
    firstTryRate: attemptsAll.length ? attemptsAll.filter((n) => n === 1).length / attemptsAll.length : null,
  };
  // 分档（更新难度 / 运维评级）：由记录里的 updateTier 字段决定，缺档不猜。
  const tierGroups = { small: [], medium: [], large: [] };
  const untiered = [];
  valid.forEach((rec) => {
    if (S.TIERS.includes(rec.updateTier)) tierGroups[rec.updateTier].push(rec);
    else untiered.push(rec);
  });
  const tierStats = {};
  S.TIERS.forEach((t) => {
    const list = tierGroups[t];
    const durs = list.map(totalSec).filter((n) => Number.isFinite(n));
    const ds = stats(durs);
    const dts = stats(list.map((r) => (Number.isFinite(r.downtimeSec) ? r.downtimeSec : null)).filter((n) => n !== null));
    const sc = { success: 0, partial: 0, failed: 0 };
    list.forEach((r) => { if (sc[r.status] !== undefined) sc[r.status] += 1; });
    const pains = [];
    const fails = [];
    let blocker = 0;
    let unresolvedN = 0;
    list.forEach((r) => {
      (r.painPoints || []).forEach((p) => {
        pains.push({ code: p.code, stage: p.stage, severity: p.severity, costSec: Number.isFinite(p.costSec) ? p.costSec : 0 });
        if (p.severity === 'blocker') blocker += 1;
        if (p.resolved === false) unresolvedN += 1;
      });
      (r.failures || []).forEach((f) => fails.push({ reason: f.reason, costSec: Number.isFinite(f.costSec) ? f.costSec : 0 }));
    });
    const painAgg = new Map();
    pains.forEach((p) => {
      const cur = painAgg.get(p.code) || { code: p.code, count: 0, costSum: 0, blockers: 0 };
      cur.count += 1;
      cur.costSum += p.costSec;
      if (p.severity === 'blocker') cur.blockers += 1;
      painAgg.set(p.code, cur);
    });
    const painTop = [...painAgg.values()]
      .map((x) => Object.assign(x, { avgCost: x.count ? x.costSum / x.count : 0 }))
      .sort((a, b) => b.count - a.count || b.costSum - a.costSum);
    const failCount = new Map();
    fails.forEach((f) => failCount.set(f.reason, (failCount.get(f.reason) || 0) + 1));
    const failCosts = fails.map((f) => f.costSec);
    // 阶段分布（按该档自己的记录重算）
    const stageAcc = new Map();
    list.forEach((r) => {
      (r.stages || []).forEach((st) => {
        if (!Number.isFinite(st.durationSec)) return;
        if (!stageAcc.has(st.name)) stageAcc.set(st.name, []);
        stageAcc.get(st.name).push(st.durationSec);
      });
    });
    const stageList = [...stageAcc.keys()].map((name) => {
      const s = stats(stageAcc.get(name));
      return { name: name, n: s.n, avg: s.avg, median: s.median, p90: s.p90, sum: s.sum };
    }).sort((a, b) => (b.avg || 0) - (a.avg || 0));
    const stageSumTotal = stageList.reduce((acc, x) => acc + x.sum, 0);
    stageList.forEach((x) => { x.share = stageSumTotal ? x.sum / stageSumTotal : null; });
    // 迁移 / 存储过程规模（仅大更新用）
    const scales = list.map((r) => r.scale).filter(Boolean);
    const migFiles = scales.map((s) => s.migrationFiles).filter((n) => Number.isFinite(n));
    const rebuildN = scales.filter((s) => s.rebuildProcedures === true).length;
    // 回滚与核对成本
    const rollbackRecords = list.filter((r) => (r.stages || []).some((st) => st.name === '备份'));
    const verifyRecords = list.filter((r) => (r.stages || []).some((st) => st.name === '核对'));
    const verifySec = verifyRecords.map((r) => {
      const st = (r.stages || []).find((x) => x.name === '核对');
      return st && Number.isFinite(st.durationSec) ? st.durationSec : null;
    }).filter((n) => n !== null);
    const verifySecStat = stats(verifySec);
    const verifySecSum = verifySec.reduce((acc, x) => acc + x, 0);
    const scaleRecords = scales.length;
    const rebuildRecords = scales.filter((s) => s.rebuildProcedures === true).length;
    const failTop = [...failCount.entries()].map(([reason, count]) => ({ reason: reason, count: count }))
      .sort((a, b) => b.count - a.count);
    const tierBuckets = BUCKETS.map((b) => {
      const items = list.filter((r) => {
        const h = new Date(r.startedAt).getHours();
        return h >= b.from && h < b.to;
      });
      const durs = items.map(totalSec).filter((n) => Number.isFinite(n));
      const s = stats(durs);
      const failed = items.filter((r) => r.status === 'failed').length;
      const partial = items.filter((r) => r.status === 'partial').length;
      const online = items.filter((r) => r.onlineAtStart === true).length;
      return {
        label: b.label,
        n: items.length,
        avg: s.avg,
        median: s.median,
        p90: s.p90,
        successRate: items.length ? (items.length - failed - partial) / items.length : 0,
        failRate: items.length ? failed / items.length : 0,
        onlineHits: online,
        ids: items.map((r) => r.id),
        durations: durs,
      };
    });
    // 分档窗口建议：该档样本少于 5 条时一律不给具体窗口，只给描述统计
    const tierRecs = [];
    if (list.length >= 5) {
      const tierMedian = ds.median;
      const tierBad = list.length ? (sc.failed + sc.partial) / list.length : 0;
      const cands = tierBuckets.filter((b) => {
        if (b.n === 0) return false;
        if (b.n >= 3) {
          const tooSlow = Number.isFinite(tierMedian) && b.avg >= tierMedian * 1.3;
          const tooBad = b.failRate >= tierBad + 0.2;
          if (tooSlow || tooBad) return false;
        }
        if (b.onlineHits > 0) return false;
        return true;
      }).sort((x, y) => {
        if (y.successRate !== x.successRate) return y.successRate - x.successRate;
        const xa = Number.isFinite(x.avg) ? x.avg : Infinity;
        const ya = Number.isFinite(y.avg) ? y.avg : Infinity;
        if (ya !== xa) return ya - xa;
        return (x.median || 0) - (y.median || 0);
      });
      cands.slice(0, 3).forEach((b) => {
        const s = stats(b.durations);
        const useGlobal = b.n < 3;
        tierRecs.push({
          label: b.label,
          n: b.n,
          ids: b.ids,
          avg: b.avg,
          p50: useGlobal ? ds.median : s.median,
          p90: useGlobal ? ds.p90 : s.p90,
          successRate: b.successRate,
          failRate: b.failRate,
          basis: useGlobal ? '本档 P50-P90（该时段样本不足）' : '该档该时段样本 P50-P90',
        });
      });
    }
    const tierChecklist = [];
    painTop.slice(0, 3).forEach((p) => {
      tierChecklist.push('预防高频痛点 [' + p.code + ']：本档出现 ' + p.count + ' 次，平均代价 '
        + fmtDur(p.avgCost) + (p.blockers ? '，其中 blocker ' + p.blockers + ' 次' : ''));
    });
    if (unresolvedN) tierChecklist.push('本档还有 ' + unresolvedN + ' 条未解决痛点，发版前先处理');
    if (failTop.length) {
      tierChecklist.push('针对失败原因「' + failTop[0].reason + '」预置处理方案（本档出现 ' + failTop[0].count + ' 次）');
    }
    if (stageList.length) {
      tierChecklist.push('本档最耗时阶段「' + stageList[0].name + '」（平均 ' + fmtDur(stageList[0].avg)
        + '），挪到停服窗口之外提前做或并行做');
    }
    if (!tierChecklist.length) tierChecklist.push('（本档暂无足够历史数据，先补齐记录再谈清单）');
    tierStats[t] = {
      tier: t,
      n: list.length,
      records: list,
      insufficient: list.length < 5,
      duration: ds,
      downtime: dts,
      downtimeShare: ds.sum && dts.sum ? dts.sum / ds.sum : null,
      statusCount: sc,
      successRate: list.length ? sc.success / list.length : null,
      failRate: list.length ? (sc.failed + sc.partial) / list.length : null,
      painTop: painTop,
      painTotal: pains.length,
      painCostSum: pains.reduce((acc, p) => acc + p.costSec, 0),
      blockerCount: blocker,
      unresolvedCount: unresolvedN,
      failTop: failTop,
      failCount: fails.length,
      failCostMedian: stats(failCosts).median,
      failCostP90: stats(failCosts).p90,
      stageList: stageList,
      migrationFiles: migFiles,
      rebuildProcedures: rebuildN,
      rollbackPrepared: rollbackRecords.length,
      verifyCount: verifyRecords.length,
      verifySec: verifySecStat,
      verifySecSum: verifySecSum,
      verifyShare: ds.sum && verifySecSum ? verifySecSum / ds.sum : null,
      scaleRecords: scaleRecords,
      rebuildRecords: rebuildRecords,
      buckets: tierBuckets,
      recommendations: tierRecs,
      checklist: tierChecklist,
      tierBasisList: list.map((r) => ({ id: r.id, version: r.version, basis: r.tierBasis || '', note: r.note || '' })),
    };
  });

  return {
    sampleSize: sampleSize,
    insufficient: insufficient,
    notes: notes,
    sourceLabel: o.sourceLabel || 'docs/kb/release/releases.jsonl',
    sourceNote: o.sourceNote || '',
    tierGroups: tierGroups,
    tierStats: tierStats,
    untiered: untiered,
    valid: valid,
    total: total,
    downtime: downtime,
    statusCount: statusCount,
    rate: rate,
    stageRows: stageRows,
    painRows: painRows,
    painByStage: painByStage,
    blockerCount: blockerCount,
    unresolved: unresolved,
    failRows: failRows,
    failCost: failCost,
    rerunCount: rerunCount,
    bucketRows: bucketRows,
    weekdayStat: weekdayStat,
    weekendStat: weekendStat,
    sizeBuckets: sizeBuckets,
    scaleRecordCount: scaleRecordCount,
    unexpected: unexpected,
    coordination: coordination,
    attempts: attemptsStat,
    downtimeShare: downtimeShare,
    onlineKnownRecords: onlineKnownRecords,
    slowExcluded: slowExcluded,
    peakExcluded: peakExcluded,
    recommendations: recommendations,
    defaultWindow: defaultWindow,
    hasOnlineData: hasOnlineData,
    stageAdvice: stageAdvice,
    checklist: checklist,
    risks: risks,
    badLines: o.badLines || [],
  };
}

function renderReport(a) {
  const d = new Date();
  const now = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
    + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()) + '+08:00';
  const L = [];
  L.push('---');
  L.push('title: 发布耗时与发布时间分析');
  L.push('category: decision');
  L.push('tags: [release, timing, analysis]');
  L.push('updated: ' + now);
  L.push('---');
  L.push('');
  L.push('# 发布耗时与发布时间分析');
  L.push('');
  L.push('数据来源：' + a.sourceLabel
    + '，共 ' + a.sampleSize + ' 条发布记录。'
    + (a.sourceNote || '示例记录（docs/kb/release/examples/）不参与统计。'));
  L.push('');
  if (a.notes.length) {
    L.push('> **' + a.notes.join(' ') + '**');
    L.push('');
  }

  L.push('## 1. 总体');
  L.push('');
  L.push('| 指标 | 值 |');
  L.push('|---|---|');
  L.push('| 发布次数 | ' + a.sampleSize + ' |');
  L.push('| 成功 / 部分完成 / 失败 | ' + a.statusCount.success + ' / ' + a.statusCount.partial + ' / ' + a.statusCount.failed + ' |');
  L.push('| 成功率 / 部分完成率 / 失败率 | ' + Math.round(a.rate('success') * 100) + '% / '
    + Math.round(a.rate('partial') * 100) + '% / ' + Math.round(a.rate('failed') * 100) + '% |');
  L.push('| 总时长 平均 / 中位 / P90 | ' + fmtDur(a.total.avg) + ' / ' + fmtDur(a.total.median)
    + ' / ' + fmtDur(a.total.p90) + ' |');
  L.push('| 停服时长 平均 / 中位 / P90 | ' + fmtDur(a.downtime.avg) + ' / ' + fmtDur(a.downtime.median)
    + ' / ' + fmtDur(a.downtime.p90) + ' |');
  L.push('| 停服时长占比 | ' + (a.downtimeShare == null ? '—' : Math.round(a.downtimeShare * 100) + '%') + ' |');
  L.push('| 意外代价占比（实际 − 阶段基线中位）/ 总时长 | '
    + (a.unexpected.n ? Math.round(a.unexpected.avg * 100) + '%' : '—') + ' |');
  L.push('| 失败涉及的重跑次数 | ' + a.rerunCount + ' |');
  L.push('');
  L.push('- 意外代价占比口径：（该次发布实际总时长 − 各阶段历史中位耗时之和）÷ 该次发布实际总时长；'
    + '结果**下限钳制在 -100%**（表示实际总时长比阶段基线快 100% 以上）。'
    + '人工补填的阶段耗时若大于记录墙钟时长，原始比值会是大幅负值（无实际意义），钳制后只表达方向。');
  L.push('- 停服与停服窗口是两个口径：「停服」阶段的 durationSec 是停服命令本身的耗时；'
    + 'downtimeSec 是 API 从停止到重新监听的窗口（跨停服 / 迁移 / 起服）。两者不可互相替代，也不相加。');
  L.push('- 阶段时间戳分三种来源：source=auto 是自动打点的实测时刻；source=manual 是人工补填耗数值、'
    + '时间戳默认由工具归位到本次发布窗内；补录历史发布时用 stage --started-at/--ended-at 给出真实时刻的阶段标 '
    + 'timeSource=explicit，工具不再改写它的时间戳。');
  if (a.unexpected.clampedCount) {
    L.push('- 本次有 ' + a.unexpected.clampedCount + ' 条记录触发了下限钳制（人工补填耗时合计大于该次发布墙钟时长），'
      + '这些记录的意外代价占比按 -100% 计。');
  }
  L.push('');

  L.push('## 2. 阶段耗时分布');
  L.push('');
  if (!a.stageRows.length) {
    L.push('（暂无阶段数据）');
    L.push('');
  } else {
    L.push('| 阶段 | n | 平均 | 中位 | P90 | 占比 | auto | manual | P90/中位 |');
    L.push('|---|---|---|---|---|---|---|---|---|');
    a.stageRows.forEach((r) => {
      L.push('| ' + r.name + ' | ' + r.n + ' | ' + fmtDur(r.avg) + ' | ' + fmtDur(r.median)
        + ' | ' + fmtDur(r.p90) + ' | ' + (r.share == null ? '—' : Math.round(r.share * 100) + '%')
        + ' | ' + r.auto + ' | ' + r.manual + ' | ' + (r.unstable == null ? '—' : r.unstable.toFixed(2)) + ' |');
    });
    L.push('');
    L.push('- 最耗时阶段：' + a.stageRows[0].name + '（平均 ' + fmtDur(a.stageRows[0].avg) + '）。');
    const volatile = a.stageRows.filter((r) => r.unstable).sort((x, y) => y.unstable - x.unstable)[0];
    if (volatile) L.push('- 最不稳定阶段：' + volatile.name + '（P90/中位 = ' + volatile.unstable.toFixed(2) + '）。');
    L.push('- auto 与 manual 分开计数：自动打点越多的阶段统计越可信，manual 是人工估算，仅作参考。');
    L.push('');
  }

  L.push('## 3. 高频痛点');
  L.push('');
  if (!a.painRows.length) {
    L.push('（暂无痛点记录）');
    L.push('');
  } else {
    L.push('| code | 次数 | 占比 | 平均代价 | 累计代价 | blocker | 常见阶段 |');
    L.push('|---|---|---|---|---|---|---|');
    a.painRows.forEach((p) => {
      const stageHits = new Map();
      a.valid.forEach((rec) => {
        (rec.painPoints || []).forEach((x) => {
          if (x.code !== p.code) return;
          stageHits.set(x.stage, (stageHits.get(x.stage) || 0) + 1);
        });
      });
      const topStages = [...stageHits.entries()].sort((x, y) => y[1] - x[1]).slice(0, 3)
        .map((s) => s[0] + '(' + s[1] + ')').join('、');
      L.push('| ' + p.code + ' | ' + p.count + ' | ' + Math.round(p.share * 100) + '% | '
        + fmtDur(p.avgCost) + ' | ' + fmtDur(p.totalCost) + ' | ' + p.blockers
        + ' | ' + (topStages || '—') + ' |');
    });
    L.push('');
    L.push('- blocker 次数：' + a.blockerCount + '；未解决痛点：' + a.unresolved.length + ' 条。');
    if (a.unresolved.length) {
      L.push('- 未解决清单：');
      a.unresolved.slice(0, 8).forEach((p) => {
        L.push('  - [' + p.code + '] ' + p.stage + ' / ' + p.severity + '：' + p.title + '（记录 ' + p.id + '）');
      });
    }
    L.push('');
  }

  L.push('## 4. 失败统计');
  L.push('');
  if (!a.failRows.length) {
    L.push('（暂无失败记录）');
    L.push('');
  } else {
    L.push('| 失败原因 | 次数 | 平均恢复耗时 |');
    L.push('|---|---|---|');
    a.failRows.forEach((f) => L.push('| ' + f.reason + ' | ' + f.count + ' | ' + fmtDur(f.avgCost) + ' |'));
    L.push('');
    L.push('- 涉及重跑的发布次数：' + a.rerunCount + '；单次失败恢复耗时 中位 ' + fmtDur(a.failCost.median)
      + '、P90 ' + fmtDur(a.failCost.p90) + '。');
    L.push('');
  }

  L.push('## 5. 时间因素分析');
  L.push('');
  L.push('### 5.1 按时段' + (a.insufficient ? '（样本不足，仅描述统计）' : ''));
  L.push('');
  L.push('| 时段 | n | 平均总时长 | 中位 | P90 | 成功率 | 失败率 | 玩家在线 |');
  L.push('|---|---|---|---|---|---|---|---|');
  a.bucketRows.forEach((b) => {
    L.push('| ' + b.label + ' | ' + b.n + ' | ' + fmtDur(b.avg) + ' | ' + fmtDur(b.median)
      + ' | ' + fmtDur(b.p90) + ' | ' + Math.round(b.successRate * 100) + '% | '
      + Math.round(b.failRate * 100) + '% | ' + (b.onlineKnown ? b.onlineHits + '/' + b.onlineKnown : '—') + ' |');
  });
  L.push('');
  L.push('### 5.2 工作日 / 周末');
  L.push('');
  L.push('| 分组 | n | 平均总时长 | 中位 | P90 | 失败率 |');
  L.push('|---|---|---|---|---|---|');
  L.push('| 工作日 | ' + a.weekdayStat.n + ' | ' + fmtDur(a.weekdayStat.avg) + ' | '
    + fmtDur(a.weekdayStat.median) + ' | ' + fmtDur(a.weekdayStat.p90) + ' | '
    + Math.round(a.weekdayStat.failRate * 100) + '% |');
  L.push('| 周末 | ' + a.weekendStat.n + ' | ' + fmtDur(a.weekendStat.avg) + ' | '
    + fmtDur(a.weekendStat.median) + ' | ' + fmtDur(a.weekendStat.p90) + ' | '
    + Math.round(a.weekendStat.failRate * 100) + '% |');
  L.push('');
  L.push('### 5.3 规模因素');
  L.push('');
  if (a.sizeBuckets.length) {
    L.push('| 分组 | n | 平均总时长 |');
    L.push('|---|---|---|');
    a.sizeBuckets.forEach((s) => L.push('| ' + s.label + ' | ' + s.n + ' | ' + fmtDur(s.avg) + ' |'));
  } else {
    L.push('- 规模维度需要记录里的 scale 字段（迁移文件数 / 是否重建存储过程）；'
      + (a.scaleRecordCount ? '当前只有 ' + a.scaleRecordCount + ' 条记录填了 scale，不足 2 条，无法分组比较。'
        : '当前记录没有该字段，无法分析。'));
  }
  L.push('- 意外代价占比（实际总时长 − 各阶段基线中位）/ 总时长：'
    + (a.unexpected.n ? Math.round(a.unexpected.avg * 100) + '%（中位 ' + Math.round(a.unexpected.median * 100) + '%）' : '—') + '。');
  L.push('- 停服时长占比：' + (a.downtimeShare == null ? '—' : Math.round(a.downtimeShare * 100) + '%') + '。');
  L.push('');

  L.push('## 6. 建议发布时间窗口');
  L.push('');
  L.push('依据的玩家在线数据：' + (a.hasOnlineData
    ? '有真实记录（' + a.onlineKnownRecords.length + ' 条标记了 onlineAtStart）' : '无（默认假设）') + '。');
  L.push('');
  if (a.recommendations.length) {
    a.recommendations.forEach((r, i) => {
      L.push('### 建议 ' + (i + 1) + '：' + r.label);
      L.push('');
      L.push('- 理由：该时段 ' + r.n + ' 次发布，平均总时长 ' + fmtDur(r.avg) + '，成功率 '
        + Math.round(r.successRate * 100) + '%，失败率 ' + Math.round(r.failRate * 100) + '%。');
      L.push('- 引用记录：' + (r.ids.join('、') || '—') + '。');
      L.push('- 预计时长：' + fmtDur(r.p50) + ' – ' + fmtDur(r.p90) + '（' + r.basis + '）。');
      L.push('');
    });
  } else {
    L.push('- 暂无足够数据给出时段推荐，暂用默认窗口：' + a.defaultWindow.label + '（默认假设：'
      + (a.insufficient ? '样本不足（少于 5 条）时的兜底' : a.defaultWindow.reason) + '）。');
    L.push('');
  }
  if (a.slowExcluded.length) {
    L.push('已排除的历史慢窗口：');
    a.slowExcluded.forEach((s) => L.push('- ' + s.label + '：' + s.reason));
    L.push('');
  }
  if (a.peakExcluded.length) {
    L.push('已排除的玩家在线高峰窗口：');
    a.peakExcluded.forEach((s) => L.push('- ' + s.label + '：' + s.reason));
    L.push('');
  }
  if (!a.hasOnlineData) {
    L.push('- 说明：没有真实的玩家在线数据，当前用的是默认假设（' + a.defaultWindow.label
      + '）。发布时用 --online-at-start true|false 标记，几轮之后就能换成基于真实数据的推荐。');
    L.push('');
  }

  L.push('## 7. 阶段级省时建议');
  L.push('');
  if (a.stageAdvice.length) {
    a.stageAdvice.forEach((s) => L.push('- ' + s));
  } else {
    L.push('- 暂无足够数据。');
  }
  L.push('');

  L.push('## 8. 发布前必做清单');
  L.push('');
  a.checklist.forEach((c) => L.push('- [ ] ' + c));
  L.push('');

  L.push('## 9. 风险提示');
  L.push('');
  if (a.risks.length) {
    a.risks.forEach((r) => L.push('- ' + r));
  } else {
    L.push('- 无明显风险信号。');
  }
  L.push('');

  L.push('## 10. 按更新难度 / 运维分档的报告');
  L.push('');
  L.push('分档字段：记录里的 updateTier（small / medium / large），由发布人在 start 时用 --update-tier 标注，'
    + '定档依据写在 --tier-basis；工具不自动推断。缺档记录不算错，只是无法分档，不参与任何一档的统计（见 10.4）。');
  L.push('');
  L.push('各档看的维度：');
  L.push('- **小更新（small）**：耗时（总时长 / 停服时长 / 成功率）、痛点 Top 与代价、发布前必做清单。');
  L.push('- **中更新（medium）**：小更新的全部维度，外加阶段耗时分布与占比、停服窗口（downtimeSec 与占比）、核对耗时占比。');
  L.push('- **大更新（large）**：中更新的全部维度，外加迁移文件数与是否重建存储过程、回滚准备次数、核对成本、'
    + '失败恢复耗时（失败原因 Top / 恢复耗时中位与 P90 / 失败条数）。');
  L.push('- 样本口径不变：任一档样本少于 5 条时，该档只给描述统计，不给具体窗口推荐。');
  L.push('');

  const TIER_TITLES = {
    small: '10.1 小更新（small）',
    medium: '10.2 中更新（medium）',
    large: '10.3 大更新（large）',
  };
  const TIER_DIMS = {
    small: '耗时与成功率、痛点 Top 与代价、发布前必做清单',
    medium: '小更新维度 + 阶段耗时分布与占比、停服窗口、核对耗时占比',
    large: '中更新维度 + 迁移与存储过程规模、回滚准备、核对成本、失败恢复耗时',
  };
  S.TIERS.forEach((tier) => {
    const t = a.tierStats[tier];
    L.push('### ' + TIER_TITLES[tier]);
    L.push('');
    L.push('维度口径：' + TIER_DIMS[tier] + '。');
    L.push('');
    if (!t || t.n === 0) {
      L.push('（本档暂无记录：记录文件里没有 updateTier = ' + tier + ' 的发布。）');
      L.push('');
      return;
    }
    L.push('样本 n = ' + t.n + (t.insufficient ? '（**不足 5 条**，本档只给描述统计，不给具体窗口推荐）' : '') + '。');
    L.push('');
    L.push('| 指标 | 值 |');
    L.push('|---|---|');
    L.push('| 成功 / 部分完成 / 失败 | ' + t.statusCount.success + ' / ' + t.statusCount.partial + ' / ' + t.statusCount.failed + ' |');
    L.push('| 成功率 / 失败率（含部分完成） | ' + pct(t.successRate) + ' / ' + pct(t.failRate) + ' |');
    L.push('| 总时长 平均 / 中位 / P90 | ' + fmtDur(t.duration.avg) + ' / ' + fmtDur(t.duration.median) + ' / ' + fmtDur(t.duration.p90) + ' |');
    L.push('| 停服时长 平均 / 中位 / P90 | ' + fmtDur(t.downtime.avg) + ' / ' + fmtDur(t.downtime.median) + ' / ' + fmtDur(t.downtime.p90) + ' |');
    L.push('| 停服时长占比 | ' + pct(t.downtimeShare) + ' |');
    L.push('');
    L.push('**痛点 Top（按出现次数）**');
    L.push('');
    if (t.painTop.length) {
      L.push('| code | 次数 | 平均代价 | 累计代价 | blocker |');
      L.push('|---|---|---|---|---|');
      t.painTop.slice(0, 5).forEach((p) => {
        L.push('| ' + p.code + ' | ' + p.count + ' | ' + fmtDur(p.avgCost) + ' | ' + fmtDur(p.costSum) + ' | ' + p.blockers + ' |');
      });
      L.push('');
      L.push('- 本档痛点 ' + t.painTotal + ' 条，累计代价 ' + fmtDur(t.painCostSum)
        + '；blocker ' + t.blockerCount + ' 条，未解决 ' + t.unresolvedCount + ' 条。');
    } else {
      L.push('（本档暂无痛点记录）');
    }
    L.push('');
    if (tier === 'medium' || tier === 'large') {
      L.push('**阶段耗时分布（本档）**');
      L.push('');
      if (t.stageList.length) {
        L.push('| 阶段 | n | 平均 | 中位 | P90 | 占比 |');
        L.push('|---|---|---|---|---|---|');
        t.stageList.forEach((s) => {
          L.push('| ' + s.name + ' | ' + s.n + ' | ' + fmtDur(s.avg) + ' | ' + fmtDur(s.median)
            + ' | ' + fmtDur(s.p90) + ' | ' + pct(s.share) + ' |');
        });
        L.push('');
      } else {
        L.push('（本档暂无阶段数据）');
        L.push('');
      }
      L.push('- 停服窗口：本档 downtimeSec 平均 ' + fmtDur(t.downtime.avg) + '，中位 ' + fmtDur(t.downtime.median)
        + '，P90 ' + fmtDur(t.downtime.p90) + '，占本档总时长 ' + pct(t.downtimeShare) + '。');
      L.push('- 核对耗时：' + t.verifyCount + ' 条记录有核对阶段，平均 ' + fmtDur(t.verifySec.avg)
        + '，占本档总时长 ' + pct(t.verifyShare) + '。');
      L.push('');
    }
    if (tier === 'large') {
      L.push('**迁移与存储过程规模**');
      L.push('');
      if (t.migrationFiles.length) {
        const sorted = t.migrationFiles.slice().sort((x, y) => x - y);
        L.push('- 迁移文件数：n = ' + t.migrationFiles.length + '，中位 ' + sorted[Math.floor(sorted.length / 2)]
          + '，最大 ' + sorted[sorted.length - 1] + '（取自记录里的 scale.migrationFiles）。');
      } else {
        L.push('- 迁移文件数：本档记录没填 scale.migrationFiles，无法统计迁移规模；补录时补上该字段才能算。');
      }
      L.push('- 重建存储过程：本档 ' + t.rebuildRecords + ' 条记录重建了存储过程（填了 scale 字段的记录共 '
        + t.scaleRecords + ' 条）。');
      L.push('');
      L.push('**回滚与核对成本**');
      L.push('');
      L.push('- 回滚准备：' + t.rollbackPrepared + '/' + t.n + ' 条记录有「备份」阶段（回滚素材已就位）。');
      L.push('- 核对成本：核对阶段平均 ' + fmtDur(t.verifySec.avg) + '，中位 ' + fmtDur(t.verifySec.median)
        + '，P90 ' + fmtDur(t.verifySec.p90) + '，累计 ' + fmtDur(t.verifySecSum)
        + '，占本档总时长 ' + pct(t.verifyShare) + '。');
      L.push('');
      L.push('**失败恢复耗时**');
      L.push('');
      if (t.failTop.length) {
        L.push('| 失败原因 | 次数 |');
        L.push('|---|---|');
        t.failTop.slice(0, 5).forEach((f) => L.push('| ' + f.reason + ' | ' + f.count + ' |'));
        L.push('');
        L.push('- 本档失败 ' + t.failCount + ' 条；恢复耗时 中位 ' + fmtDur(t.failCostMedian)
          + '、P90 ' + fmtDur(t.failCostP90) + '。');
      } else {
        L.push('（本档暂无失败记录）');
        L.push('');
      }
    }
    L.push('**窗口建议**');
    L.push('');
    if (t.insufficient) {
      L.push('- 样本不足（本档 ' + t.n + ' 条 < 5），不给具体窗口推荐；继续按 start --update-tier 补齐本档记录。');
    } else if (t.recommendations.length) {
      t.recommendations.forEach((r, i) => {
        L.push('- 建议 ' + (i + 1) + '：' + r.label + '（本档 n = ' + r.n + '，平均总时长 ' + fmtDur(r.avg)
          + '，成功率 ' + pct(r.successRate) + '），预计 ' + fmtDur(r.p50) + ' – ' + fmtDur(r.p90)
          + '（' + r.basis + '），引用记录 ' + (r.ids.join('、') || '—') + '。');
      });
    } else {
      L.push('- 本档样本分散，没有可推荐的时段；沿用默认窗口：' + a.defaultWindow.label + '（' + a.defaultWindow.reason + '）。');
    }
    L.push('');
    L.push('**本档发布前必做清单**');
    L.push('');
    t.checklist.forEach((c) => L.push('- [ ] ' + c));
    L.push('');
    L.push('**本档记录与定档依据**');
    L.push('');
    t.tierBasisList.forEach((r) => {
      L.push('- ' + r.id + '（v' + r.version + '）：' + (r.basis || '未填 tierBasis')
        + (r.note ? '；备注：' + r.note : ''));
    });
    L.push('');
  });

  L.push('### 10.4 无法分档的记录');
  L.push('');
  if (a.untiered.length) {
    L.push('以下 ' + a.untiered.length + ' 条记录没有 updateTier 字段（未分档），工具不猜档，无法归入任何一档：');
    L.push('');
    a.untiered.forEach((r) => {
      L.push('- ' + r.id + '（v' + r.version + '，' + r.status + '，' + r.startedAt + '）');
    });
    L.push('');
    L.push('补录时用 start --update-tier small|medium|large --tier-basis "<定档依据>" 标注后即可参与分档统计。');
  } else {
    L.push('（所有记录都已分档。）');
  }
  L.push('');
  L.push('## 11. 协调侧耗时与尝试次数');
  L.push('');
  L.push('口径：`coordinationSec` = 从用户口令到本次发布收尾的端到端墙钟 − 部署脚本执行时长'
    + '（协调侧：派发 / 等待 / 重派 / 收尾）；`attempts` = 本次发布对生产执行部署脚本的尝试次数（含失败重跑）。'
    + '两个字段都是可选的：缺字段不算错，但缺的记录不参与统计，工具不编造、不用 0 顶替。');
  L.push('');
  const coord = a.coordination;
  if (!coord.all.n) {
    L.push('### 11.1 协调侧耗时');
    L.push('');
    L.push('- **无法分析**：' + a.sampleSize + ' 条记录里没有一条带 coordinationSec 字段，工具不给数字。'
      + '补录用 `patch <id> --coordination-sec <秒> --coordination-source manual --coordination-note "<依据>"`。');
    L.push('');
  } else {
    L.push('### 11.1 协调侧耗时' + (coord.insufficient ? '（样本不足，仅描述统计）' : ''));
    L.push('');
    L.push('| 指标 | n | 平均 | 中位 | P90 | 最大 |');
    L.push('|---|---|---|---|---|---|');
    [['全部', coord.all], ['来源 auto', coord.auto], ['来源 manual', coord.manual]].forEach((pair) => {
      const s = pair[1];
      L.push('| ' + pair[0] + ' | ' + s.n + ' | ' + fmtDur(s.avg) + ' | ' + fmtDur(s.median)
        + ' | ' + fmtDur(s.p90) + ' | ' + fmtDur(s.max) + ' |');
    });
    L.push('');
    L.push('- auto 与 manual 分开计数：协调侧时间线通常只能人工补填（manual），与自动打点的实测值不混算。');
    if (coord.insufficient) {
      L.push('- **样本不足**：只有 ' + coord.all.n + ' 条记录带该字段（少于 5 条），只给描述统计，不做任何外推。');
    }
    if (coord.missing.length) {
      L.push('- 缺 coordinationSec 的记录（不参与统计，共 ' + coord.missing.length + ' 条）：'
        + coord.missing.map((r) => r.id).join('、') + '。');
    }
    L.push('');
    L.push('| 记录 | 版本 | 协调侧耗时 | 来源 | 依据 |');
    L.push('|---|---|---|---|---|');
    coord.rows.forEach((r) => {
      L.push('| ' + r.id + ' | ' + r.version + ' | ' + fmtDur(r.sec) + ' | ' + (r.source || '—')
        + ' | ' + (r.note || '—') + ' |');
    });
    L.push('');
  }

  const att = a.attempts;
  const num2 = (v) => (v == null || !Number.isFinite(v) ? '—' : v.toFixed(2));
  if (!att.all.n) {
    L.push('### 11.2 尝试次数');
    L.push('');
    L.push('- **无法分析**：' + a.sampleSize + ' 条记录里没有一条带 attempts 字段，工具不给数字。'
      + '补录用 `patch <id> --attempts <次数> --attempts-note "<依据>"`。');
    L.push('');
  } else {
    L.push('### 11.2 尝试次数' + (att.insufficient ? '（样本不足，仅描述统计）' : ''));
    L.push('');
    L.push('| 指标 | n | 平均 | 中位 | P90 | 最大 |');
    L.push('|---|---|---|---|---|---|');
    L.push('| 全部 | ' + att.all.n + ' | ' + num2(att.all.avg) + ' | ' + num2(att.all.median)
      + ' | ' + num2(att.all.p90) + ' | ' + num2(att.all.max) + ' |');
    L.push('');
    L.push('- 分布：' + att.dist.map((d) => d.attempts + ' 次 × ' + d.records + ' 条').join('，') + '。');
    L.push('- 一次就成功的记录占比：' + pct(att.firstTryRate) + '。');
    if (att.insufficient) {
      L.push('- **样本不足**：只有 ' + att.all.n + ' 条记录带该字段（少于 5 条），只给描述统计，不做任何外推。');
    }
    if (att.missing.length) {
      L.push('- 缺 attempts 的记录（不参与统计，共 ' + att.missing.length + ' 条）：'
        + att.missing.map((r) => r.id).join('、') + '。');
    }
    L.push('');
    L.push('| 记录 | 版本 | 尝试次数 | 依据 |');
    L.push('|---|---|---|---|');
    att.rows.forEach((r) => {
      L.push('| ' + r.id + ' | ' + r.version + ' | ' + r.attempts + ' | ' + (r.note || '—') + ' |');
    });
    L.push('');
  }

  L.push('---');
  L.push('');
  L.push('记录格式校验：node scripts/check-release-log.cjs');
  L.push('');
  return L.join('\n');
}

function cmdAnalyze(flags) {
  const paths = ctxOf(flags);
  const res = readRecords(paths.records);
  const records = res.records;
  let picked = records;
  if (flags.last !== undefined) {
    const n = Number(flags.last);
    if (Number.isFinite(n) && n > 0) picked = records.slice(-n);
  }
  const rel = (p) => {
    const abs = path.resolve(p);
    const relToRoot = path.relative(S.ROOT, abs);
    return relToRoot && !relToRoot.startsWith('..') ? relToRoot.replace(/\\/g, '/') : abs;
  };
  const isDefaultSource = path.resolve(paths.records) === path.resolve(S.DEFAULT_DIR, 'releases.jsonl');
  const a = buildAnalysis(picked, {
    badLines: res.bad,
    sourceLabel: rel(paths.records),
    sourceNote: isDefaultSource
      ? '示例记录（docs/kb/release/examples/）不参与统计。'
      : '本次分析读的是指定的记录文件（非默认的 docs/kb/release/releases.jsonl）；示例记录同样不参与统计。',
  });
  const outFile = typeof flags.out === 'string' ? path.resolve(flags.out) : paths.report;
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, renderReport(a), 'utf8');

  console.log('=== 发布耗时分析 ===');
  console.log('样本：' + a.sampleSize + ' 条' + (a.insufficient ? '（样本不足，少于 5 条）' : ''));
  console.log('成功 ' + a.statusCount.success + ' / 部分完成 ' + a.statusCount.partial + ' / 失败 ' + a.statusCount.failed);
  console.log('总时长：平均 ' + fmtDur(a.total.avg) + '，中位 ' + fmtDur(a.total.median) + '，P90 ' + fmtDur(a.total.p90));
  console.log('停服时长：平均 ' + fmtDur(a.downtime.avg) + '，占比 '
    + (a.downtimeShare == null ? '—' : Math.round(a.downtimeShare * 100) + '%'));
  if (a.stageRows.length) {
    console.log('阶段耗时：');
    a.stageRows.forEach((r) => {
      console.log('  ' + r.name + ': n=' + r.n + ' 平均 ' + fmtDur(r.avg)
        + ' 中位 ' + fmtDur(r.median) + ' P90 ' + fmtDur(r.p90));
    });
  }
  if (a.painRows.length) {
    console.log('高频痛点：');
    a.painRows.slice(0, 5).forEach((p) => {
      console.log('  ' + p.code + ': ' + p.count + ' 次，累计 ' + fmtDur(p.totalCost));
    });
  }
  if (a.recommendations.length) {
    console.log('建议窗口：');
    a.recommendations.forEach((r) => {
      console.log('  ' + r.label + '：预计 ' + fmtDur(r.p50) + ' – ' + fmtDur(r.p90) + '（n=' + r.n + '）');
    });
  } else {
    console.log('建议窗口：暂无足够数据，默认 ' + a.defaultWindow.label);
  }
  console.log('分档统计：');
  S.TIERS.forEach((tier) => {
    const t = a.tierStats[tier];
    console.log('  ' + tier + ': n=' + t.n
      + (t.n === 0 ? '（本档暂无记录）' : (t.insufficient ? '（样本不足 5 条，不给窗口推荐）' : ''))
      + '  总时长平均 ' + fmtDur(t.duration.avg) + '  停服平均 ' + fmtDur(t.downtime.avg)
      + '  成功率 ' + pct(t.successRate));
  });
  if (a.untiered.length) {
    console.log('  未分档：' + a.untiered.length + ' 条（缺 updateTier，无法分档）：'
      + a.untiered.map((r) => r.id).join('、'));
  }
  if (a.coordination.all.n) {
    console.log('协调侧耗时：n=' + a.coordination.all.n + ' 平均 ' + fmtDur(a.coordination.all.avg)
      + ' 中位 ' + fmtDur(a.coordination.all.median) + '（auto ' + a.coordination.auto.n
      + ' / manual ' + a.coordination.manual.n + '）'
      + (a.coordination.insufficient ? '（样本不足）' : ''));
  } else {
    console.log('协调侧耗时：无法分析（没有记录带 coordinationSec 字段）');
  }
  if (a.attempts.all.n) {
    console.log('尝试次数：n=' + a.attempts.all.n + ' 平均 ' + a.attempts.all.avg.toFixed(2)
      + ' 中位 ' + a.attempts.all.median + ' 最大 ' + a.attempts.all.max
      + (a.attempts.insufficient ? '（样本不足）' : ''));
  } else {
    console.log('尝试次数：无法分析（没有记录带 attempts 字段）');
  }
  console.log('报告已写入：' + outFile);
  return 0;
}

const HELP = [
  '发布流程记录与发布时间优化工具',
  '',
  '  start   --version <ver> [--content <描述>...] [--env prod] [--operator <人>] [--online-at-start true|false]',
  '          [--update-tier small|medium|large] [--tier-basis <定档依据>] [--note <备注>]',
  '          [--coordination-sec <秒> --coordination-source auto|manual] [--coordination-note <依据>] [--attempts <次数>] [--attempts-note <依据>]',
  '  stage   <id> <阶段> [--end | --duration-sec <秒>]',
  '          补录历史发布：--duration-sec <秒> --started-at <时刻> --ended-at <时刻>（保留真实起止时间，finish 不再归位）',
  '  run     <id> --stage <阶段> -- <命令>',
  '  pain    <id> --stage <阶段> --code <code> --title <标题> --severity <blocker|high|low> [--cost-sec <秒>] [--resolution <处理>] [--resolved true|false] [--category <分类>]',
  '  fail    <id> --stage <阶段> --reason <原因> --error <报错> --handling <处理> --result <结果> [--cost-sec <秒>]',
  '  finish  <id> --status <success|partial|failed> [--downtime-sec <秒>]',
  '          [--coordination-sec <秒> --coordination-source auto|manual] [--coordination-note <依据>] [--attempts <次数>] [--attempts-note <依据>]',
  '  patch   <id> [--coordination-sec <秒> --coordination-source auto|manual] [--coordination-note <依据>] [--attempts <次数>] [--attempts-note <依据>]',
  '          给已写进 releases.jsonl 的记录就地补录协调侧耗时 / 尝试次数（仍是一行一条，不新增记录）',
  '  list    [--last <N>]',
  '  analyze [--last <N>] [--out <报告路径>]',
  '',
  '通用参数：--file <记录文件> --vocab <痛点词表> --state-dir <进行中记录目录> --dir <记录目录>',
  '',
  '固定阶段：' + S.STAGES.join(' / '),
  '痛点分类：' + S.CATEGORIES.join(' / '),
  '',
].join('\n');

function main(argv) {
  const cmd = argv[0];
  const rest = argv.slice(1);
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    console.log(HELP);
    return 0;
  }
  const parsed = parseArgs(rest);
  const positional = parsed.positional;
  const flags = parsed.flags;
  switch (cmd) {
    case 'start': return cmdStart(flags);
    case 'stage': return cmdStage(positional, flags);
    case 'run': return cmdRun(positional, flags);
    case 'pain': return cmdPain(positional, flags);
    case 'fail': return cmdFail(positional, flags);
    case 'finish': return cmdFinish(positional, flags);
    case 'patch': return cmdPatch(positional, flags);
    case 'list': return cmdList(flags);
    case 'analyze': return cmdAnalyze(flags);
    default:
      die('未知子命令 "' + cmd + '"，用 --help 看用法');
      return 1;
  }
}

if (require.main === module) {
  try {
    const code = main(process.argv.slice(2));
    if (code !== null && code !== undefined) process.exit(code);
  } catch (err) {
    die(err.message);
  }
}

module.exports = {
  main: main,
  buildAnalysis: buildAnalysis,
  renderReport: renderReport,
  readRecords: readRecords,
  parseArgs: parseArgs,
};
