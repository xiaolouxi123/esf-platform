'use strict';

/**
 * 进程命令行探针的纯单测（方案 §3.1 / §5 V1）。
 *
 * 探针脚本与解析都在 launcher-core.cjs 里，纯函数，不需要真的起进程。
 */

const assert = require('assert');
const test = require('node:test');
const core = require('../launcher-core.cjs');

test('buildProcessProbeScript：只查给定 pid，并取命令行与可执行路径', () => {
  const script = core.buildProcessProbeScript([1234, 5678]);
  assert.ok(script.includes('$roots = @(1234, 5678)'));
  assert.ok(script.includes('Win32_Process'));
  assert.ok(script.includes('CommandLine'));
  assert.ok(script.includes('ExecutablePath'));
  assert.ok(script.includes('ParentProcessId'));
});

test('buildProcessProbeScript：非法 pid 被丢掉，不会拼出坏脚本', () => {
  const script = core.buildProcessProbeScript([0, -3, NaN, 'abc', 99]);
  assert.ok(script.includes('$roots = @(99)'));
  assert.equal(core.buildProcessProbeScript([]).includes('$roots = @()'), true);
});

test('parseProcessProbe：逐行紧凑 JSON', () => {
  const stdout = [
    JSON.stringify({ pid: 1, ppid: 0, name: 'hl.exe', exePath: 'G:\\g\\hl.exe', cmdline: 'hl.exe -game esf' }),
    JSON.stringify({ pid: 2, ppid: 1, name: 'no_hl.exe', exePath: 'G:\\g\\no_hl.exe', cmdline: 'no_hl.exe' }),
  ].join('\r\n');
  const parsed = core.parseProcessProbe(stdout);
  assert.equal(parsed.error, '');
  assert.equal(parsed.procs.length, 2);
  assert.equal(parsed.procs[1].pid, 2);
  assert.equal(parsed.procs[1].ppid, 1);
  assert.equal(parsed.procs[1].exePath, 'G:\\g\\no_hl.exe');
});

test('parseProcessProbe：噪声行不影响解析，坏 JSON 被跳过', () => {
  const stdout = [
    'WARNING: something',
    '{ not json }',
    JSON.stringify({ pid: 7, ppid: 3, name: 'no_hl.exe', exePath: 'x.exe', cmdline: 'no_hl.exe' }),
  ].join('\n');
  const parsed = core.parseProcessProbe(stdout);
  assert.equal(parsed.procs.length, 1);
  assert.equal(parsed.procs[0].pid, 7);
});

test('parseProcessProbe：空输出 / 解析不出来 → error，调用方记 PROBE_FAILED', () => {
  assert.equal(core.parseProcessProbe('').error, '探针无输出');
  assert.equal(core.parseProcessProbe('').procs.length, 0);
  assert.equal(core.parseProcessProbe('nothing here').error, '探针输出无法解析');
});
