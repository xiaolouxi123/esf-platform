#!/usr/bin/env node
'use strict';

/**
 * 发布记录格式守门脚本。
 *
 *   node scripts/check-release-log.cjs
 *   node scripts/check-release-log.cjs --file <记录文件>
 *   node scripts/check-release-log.cjs --include-examples
 *
 * 校验内容：
 *   - 每行是合法 JSON（一行一条记录）
 *   - 必填字段齐全、类型正确
 *   - 阶段名在固定列表内（预检 / 备份 / 停服 / 迁移 / 起服 / 核对 / 实点）
 *   - 痛点 code 在受控词表内；custom 必须带合法分类
 *   - 耗时来源是 auto 或 manual
 *   - 痛点词表本身结构正确、code 不重复
 *
 * 任何一条不合格就 exit 1。
 */

const fs = require('fs');
const path = require('path');
const S = require('./release-log-schema.cjs');

function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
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
    flags[key] = val;
  }
  return flags;
}

function checkFile(file, vocab, label) {
  const errs = [];
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    errs.push(label + '：文件不存在或读不到（' + file + '）');
    return errs;
  }
  const lines = text.split(/\r?\n/);
  let count = 0;
  lines.forEach((line, i) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const at = label + ' 第 ' + (i + 1) + ' 行';
    let rec;
    try {
      rec = JSON.parse(trimmed);
    } catch (err) {
      errs.push(at + '：JSON 解析失败（' + err.message + '）');
      return;
    }
    count += 1;
    S.validateRecord(rec, vocab).forEach((e) => errs.push(at + '：' + e));
  });
  return errs;
}

function main(argv) {
  const flags = parseArgs(argv);
  const paths = S.resolvePaths({
    dir: typeof flags.dir === 'string' ? flags.dir : undefined,
    records: typeof flags.file === 'string' ? flags.file : undefined,
    vocab: typeof flags.vocab === 'string' ? flags.vocab : undefined,
  });

  let vocab;
  try {
    vocab = S.loadVocabulary(paths.vocab);
  } catch (err) {
    console.error('[FAIL] 痛点词表 — ' + err.message);
    process.exit(1);
  }

  const errs = [];
  const vocabErrs = S.validateVocabulary(vocab);
  if (vocabErrs.length) {
    vocabErrs.forEach((e) => errs.push('痛点词表：' + e));
  }

  errs.push(...checkFile(paths.records, vocab, '记录文件'));

  if (flags['include-examples']) {
    const dir = paths.examples;
    let names = [];
    try {
      names = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl'));
    } catch (err) {
      names = [];
    }
    names.forEach((n) => {
      errs.push(...checkFile(path.join(dir, n), vocab, '示例 ' + n));
    });
    if (!names.length) console.log('[SKIP] 示例目录没有 .jsonl 文件');
  }

  if (errs.length) {
    console.error('[FAIL] 发布记录格式校验未通过，共 ' + errs.length + ' 个问题：');
    errs.forEach((e) => console.error('  - ' + e));
    process.exit(1);
  }

  console.log('[PASS] 痛点词表：' + paths.vocab + '（' + vocab.points.length + ' 个受控 code）');
  console.log('[PASS] 记录文件：' + paths.records);
  console.log('[PASS] 发布记录格式校验通过');
  return 0;
}

if (require.main === module) {
  process.exit(main(process.argv.slice(2)));
}

module.exports = { main };
