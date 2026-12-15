'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const g = require('../game-window-probe.cjs');

test('窗口探针区分可见窗口、隐藏窗口，并过滤输入法窗口', () => {
  const parsed = g.parseGameWindowProbe([
    'PROC|8884|hl|True',
    'WIN|8884|329634|0|SDL_app|ESF:FCX',
    'WIN|8884|329636|0|IME|Default IME',
    'WIN|8884|329637|1|SDL_app|ESF:FCX',
    'WIN|8884|329638|0|SDL_app|A|B',
    'noise line',
  ].join('\r\n'));
  const got = g.summarizeGameWindowProbe(parsed);
  assert.equal(parsed.processes.length, 1);
  assert.equal(got.windows.length, 3);
  assert.equal(got.hidden.length, 2);
  assert.equal(got.visible.length, 1);
  assert.equal(got.windows[0].hwnd, 329634);
  assert.equal(got.windows[2].title, 'A|B');
});

test('隐藏窗口：MainWindowHandle 为 0 时仍被探针找出', () => {
  const got = g.summarizeGameWindowProbe(g.parseGameWindowProbe('WIN|8884|329634|0|SDL_app|ESF:FCX\n'));
  assert.equal(got.visible.length, 0);
  assert.equal(got.hidden.length, 1);
  assert.equal(got.hidden[0].title, 'ESF:FCX');
});

test('探针脚本用 EnumWindows / IsWindowVisible，不把名字注入也传给脚本', () => {
  const script = g.buildGameWindowProbeScript(['hl.exe', 'no_hl.exe', "bad'name"], [123, -5]);
  assert.match(script, /EnumWindows/);
  assert.match(script, /IsWindowVisible/);
  assert.match(script, /\$names = @\('hl', 'no_hl'\)/);
  assert.ok(!script.includes('bad'));
  assert.match(script, /\$candidates = @\(123\)/);
});

test('恢复脚本只接收合法窗口句柄并调用 ShowWindow', () => {
  const script = g.buildGameWindowRevealScript([329634, -1, 'x', 0]);
  assert.match(script, /ShowWindow/);
  assert.match(script, /SetForegroundWindow/);
  assert.match(script, /foreach.*329634/);
  assert.ok(!script.includes('-1'));
});
