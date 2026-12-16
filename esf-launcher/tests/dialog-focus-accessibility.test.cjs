'use strict';

// 2026-12-16 · Impeccable critique P1#3 的焦点/播报回归护栏。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('对话框焦点：打开入内、Tab 顶/底循环、关闭归还；背景 inert 且可恢复', () => {
  const s = read('src/components/Overlay.jsx');
  for (const token of [
    "import { useEffect, useRef } from 'react';",
    'const dialogLayers = [];',
    'const inertedBackground = new Set();',
    'function useDialogFocusTrap(open, dialogRef)',
    'const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;',
    'dialogLayers.push(layer);',
    'syncDialogBackground();',
    'if (document.activeElement !== preferred) preferred.focus({ preventScroll: true });',
    "if (event.key !== 'Tab' || dialogLayers[dialogLayers.length - 1] !== layer) return;",
    'event.shiftKey && index <= 0',
    'items[items.length - 1].focus({ preventScroll: true });',
    'index === items.length - 1',
    'items[0].focus({ preventScroll: true });',
    'for (const element of inertedBackground) element.inert = false;',
    'sibling.inert = true;',
    'inertedBackground.add(sibling);',
    'if (previous?.isConnected) previous.focus({ preventScroll: true });',
    'useEscape(open && manageEscape, onClose);',
  ]) assert.ok(s.includes(token), 'missing focus-trap invariant: ' + token);

  assert.equal((s.match(/useDialogFocusTrap\(open, (?:focusDialogRef|dialogRef)\);/g) || []).length, 3, 'Sheet / Drawer / Modal 都应接入同一个焦点陷阱');
  for (const name of ['Sheet', 'Drawer', 'Modal']) assert.match(s, new RegExp('export function ' + name + '\\('));
  assert.equal((s.match(/aria-modal="true"/g) || []).length, 3);
  assert.ok(s.includes('tabIndex={-1}'), '对话框容器需要能接返回焦点的兜底');

  // 焦点只认真正可见的节点：设置里隐藏分区的 input 不应被拉到前台。
  assert.ok(s.includes('element.getClientRects().length > 0'));
  assert.ok(s.includes("const fields = visible.filter((element) => element.matches('input, select, textarea'));"));
  assert.ok(s.includes('|| fields[0] || bodyFocusable[0] || visible[0] || dialog'));

  // 不能把同一层的关闭热区（Drawer 的 backdrop）一并 inert 掉，否则鼠标关闭回归。
  assert.ok(s.includes("sibling.matches?.('.toast-stack, .drawer-backdrop')"));
  assert.ok(s.includes('if (!top) return;'));
  assert.ok(s.includes('let node = top.dialog;'));

  // 嵌套层：只处理栈顶；清除/恢复必须成对。
  assert.ok(s.includes('const top = dialogLayers[dialogLayers.length - 1];'));
  assert.ok(s.includes('if (index >= 0) dialogLayers.splice(index, 1);'));
});

test('表单错误在登录页与注册页都由 live region 播报', () => {
  const login = read('src/components/LoginPage.jsx');
  const register = read('src/components/RegisterPage.jsx');
  const loginTags = [...login.matchAll(/<p className="form-error"[^>]*>/g)].map((m) => m[0]);
  const registerTags = [...register.matchAll(/<p className="form-error"[^>]*>/g)].map((m) => m[0]);
  assert.equal(loginTags.length, 4, '登录页的 4 个表单错误必须全部保持可播报');
  for (const tag of [...loginTags, ...registerTags]) {
    assert.ok(tag.includes('role="alert"'), '缺少 role=alert: ' + tag);
    assert.ok(tag.includes('aria-atomic="true"'), '缺少 aria-atomic: ' + tag);
  }
  assert.ok((register.match(/<p className="form-error"[^>]*>/g) || []).length >= 1);
  assert.ok(!/<p className="form-error"(?![^>]*role="alert")/.test(login));
  assert.ok(!/<p className="form-error"(?![^>]*role="alert")/.test(register));
});
