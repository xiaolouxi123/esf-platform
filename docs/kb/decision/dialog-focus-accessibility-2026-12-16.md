# 对话框键盘焦点与错误播报（Impeccable critique P1#3）

日期：2026-12-16 · 本地候选，未提交/未发版（线上 0.6.71，HEAD 14c2d03）

## 问题
- 共享浮层 `aria-modal="true"` 但没有初始焦点、Tab 循环、关闭还焦点；打开后键盘可达背景。
- 登录/注册表单错误没有 live region，读屏不会在错误出现时播报。

## 修复
- `Overlay.jsx` 新增 `useDialogFocusTrap(open, dialogRef)`，Sheet、Drawer、Modal 三个原语统一接入。
- 打开：记录 `document.activeElement` 为 opener → 将背景兄弟节点 `inert=true` → 首选 `data-autofocus/autofocus`，否则可见字段，否则 `.sheet-body/.modal-body/.drawer-body` 首项/全部可见首项/对话框本身。只使用 `getClientRects().length>0` 的节点，避免聚焦隐藏分区的输入。
- Tab：只处理 `dialogLayers` 栈顶；Shift+Tab 在首项回最后，Tab 在末项回第一。Esc 仍走原 useEscape。
- 关闭：移除该层 → 清背景 inert → `previous.isConnected` 时 `previous.focus({preventScroll:true})`。嵌套弹层只在栈顶可操作。
- Drawer：`.drawer-backdrop` 是 dialog 兄弟节点、必须保持可点击，`syncDialogBackground` 明确跳过它（避免 inert 拦掉鼠标关闭）。
- `LoginPage.jsx` 4 个 / `RegisterPage.jsx` 1 个 `.form-error` 加 `role="alert" aria-atomic="true"`。

## 验证
- 1440 Electron 真实探针（mock 登录态）：从聚焦的「设置」nav 打开 settings modal → active=settings-grid-card，inDialog=true，workspaceInert=true，inertTargets=HEADER.titlebar/DIV.workspace/FOOTER.statusbar；Esc → dialogGone=true，focusOnSettingsNav=true，inertCount=0。
- 资源详情 Sheet：active 在 dialog 内，Tab wrapsToFirst=true / Shift+Tab wrapsToLast=true；Esc → dialogGone=true，focusRestored=true，activeClass=res-card，inertCount=0。
- 复跑：client 46/46（新 2 项 + 原 44）、lint0、build OK、check:fonts 0/0、check:release-log PASS、git diff --check exit0、Impeccable detector `[]` exit0。
- 视觉：1440 settings overview 首卡显示清晰 focus ring；资源详情 sheet 布局和按钮不变。未改大厅排版/hero 文案（m09871 已否决大厅重排并回滚）。

## 不变量
- 顶层弹窗打开后焦点必须落在 dialog 内部；背景全部 inert；关一层只恢复其 opener 并把 inert 留给更外层（有则保留）。
- 关闭后不能漏 inert，且不能把 dialog 的 backdrop 兄弟当背景锁死。
- 所有 form-error 必须同时 role=alert 与 aria-atomic=true。
