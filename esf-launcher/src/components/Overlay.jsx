import { useEffect, useRef } from 'react';
import Icon from './Icon';

/**
 * 浮层原语（设计 v2 §3 · 2026-12-09 方向 A 第 3 项）。
 *
 * 收敛前全站有 8 套各写各的弹窗实现（dialog-overlay / update-modal /
 * challenge-result-backdrop / ranked-result-modal / challenge-modal-backdrop /
 * history-modal-backdrop / admin-report-modal / asset-upload-backdrop /
 * release-backdrop / local-backdrop …），遮罩、关闭方式、按钮位置都不一样。
 * 这里把浮层收成三个原语：
 *
 *   Sheet  居中弹层。四档宽度，统一遮罩、右上关闭、正文滚、页脚 note/actions。
 *   Drawer 右侧抽屉。设置抽屉 / 地图库都走它，形态保持原样。
 *   Pop    锚定浮层。成员菜单、雷达面板这类小浮层走它。
 *
 * 三个原语共享同一套 Esc 关闭、点遮罩关闭、z-index 层级规则。
 */


/* 对话框焦点：打开时进入；Tab 循环；关闭后把焦点还给触发控件。
   背景用 inert 移出可访问树/键盘顺序；弹层栈保证嵌套确认框只让最上层可操作。 */
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');
const dialogLayers = [];
const inertedBackground = new Set();

function syncDialogBackground() {
  for (const element of inertedBackground) element.inert = false;
  inertedBackground.clear();
  const top = dialogLayers[dialogLayers.length - 1];
  if (!top) return;
  let node = top.dialog;
  while (node && node !== document.body) {
    const parent = node.parentElement;
    if (!parent) break;
    for (const sibling of parent.children) {
      if (sibling === node) continue;
      if (sibling.matches?.('.toast-stack, .drawer-backdrop')) continue;
      if (['SCRIPT', 'STYLE', 'LINK'].includes(sibling.tagName)) continue;
      if (!sibling.inert) {
        sibling.inert = true;
        inertedBackground.add(sibling);
      }
    }
    node = parent;
  }
}

function focusableWithin(dialog) {
  return Array.from(dialog.querySelectorAll(FOCUSABLE_SELECTOR)).filter((element) => (
    element.getClientRects().length > 0 && element.getAttribute('aria-hidden') !== 'true'
  ));
}

function useDialogFocusTrap(open, dialogRef) {
  useEffect(() => {
    if (!open) return undefined;
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const layer = { dialog };
    dialogLayers.push(layer);
    syncDialogBackground();

    const visible = focusableWithin(dialog);
    const content = dialog.querySelector('.sheet-body, .modal-body, .drawer-body') || dialog;
    const bodyFocusable = focusableWithin(content);
    const fields = visible.filter((element) => element.matches('input, select, textarea'));
    const preferred = visible.find((element) => element.hasAttribute('data-autofocus') || element.hasAttribute('autofocus'))
      || fields[0] || bodyFocusable[0] || visible[0] || dialog;
    if (document.activeElement !== preferred) preferred.focus({ preventScroll: true });

    const onKeyDown = (event) => {
      if (event.key !== 'Tab' || dialogLayers[dialogLayers.length - 1] !== layer) return;
      const items = focusableWithin(dialog);
      if (!items.length) {
        event.preventDefault();
        dialog.focus({ preventScroll: true });
        return;
      }
      const index = items.indexOf(document.activeElement);
      if (event.shiftKey && index <= 0) {
        event.preventDefault();
        items[items.length - 1].focus({ preventScroll: true });
      } else if (!event.shiftKey && (index < 0 || index === items.length - 1)) {
        event.preventDefault();
        items[0].focus({ preventScroll: true });
      }
    };
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      const index = dialogLayers.indexOf(layer);
      if (index >= 0) dialogLayers.splice(index, 1);
      syncDialogBackground();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open, dialogRef]);
}

/** Esc 关闭：三个原语共用 */
function useEscape(open, onClose) {
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);
}

/**
 * 居中弹层。size: sm 420 / md 560 / lg 720 / result 640
 * actions / note 走页脚；没有页脚就不渲染页脚。
 *
 * 无障碍与焦点：
 *   aria-labelledby  传了就用标题元素的 id 关联（标题 id 从同一个值推导）；
 *   closeButton      自带关闭按钮（默认是通用的「关闭」，需要区分时调用方自己给）；
 *   closeLabel       默认关闭按钮的无障碍名；
 *   dialogRef        焦点陷阱与初始焦点挂在 dialog 元素上（关闭按钮也在陷阱内）；
 *   manageEscape     调用方自己处理 Esc 时传 false，避免两层重复监听同一按键。
 */
export function Sheet({
  open = false,
  size = 'md',
  className = '',
  eyebrow = '',
  title = '',
  subtitle = '',
  note = '',
  actions = null,
  closeLabel = '关闭',
  closeButton = null,
  dialogRef = null,
  manageEscape = true,
  onClose,
  children,
  ...rest
}) {
  const localDialogRef = useRef(null);
  const focusDialogRef = dialogRef || localDialogRef;
  useEscape(open && manageEscape, onClose);
  useDialogFocusTrap(open, focusDialogRef);
  if (!open) return null;

  // 无障碍命名：调用方给了 aria-labelledby，就用它关联标题元素；
  // 标题元素的 id 从同一个值推导，两边不会写岔。
  const labelledBy = typeof rest['aria-labelledby'] === 'string' ? rest['aria-labelledby'].trim() : '';
  const dialogProps = { ...rest };
  if (labelledBy) delete dialogProps['aria-label'];

  return (
    <div
      className="sheet-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <div
        {...dialogProps}
        ref={focusDialogRef}
        className={`sheet sheet--${size}${className ? ` ${className}` : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={labelledBy ? undefined : title}
        tabIndex={-1}
      >
        <div className="sheet-head">
          <div className="sheet-heading">
            {eyebrow ? <span className="sheet-eyebrow">{eyebrow}</span> : null}
            <b className="sheet-title" id={labelledBy || undefined}>{title}</b>
            {subtitle ? <p className="sheet-sub">{subtitle}</p> : null}
          </div>
          {closeButton || (
            <button type="button" className="sheet-close" onClick={onClose} aria-label={closeLabel}>
              <Icon name="close" size={15} />
            </button>
          )}
        </div>
        <div className="sheet-body">{children}</div>
        {note || actions ? (
          <div className="sheet-foot">
            {note ? <span className="sheet-note">{note}</span> : null}
            {actions ? <div className="sheet-actions">{actions}</div> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * 右侧抽屉。默认宽 420px。
 * 注意：原设置抽屉的宽度是 470px（App.css 里靠后的 .drawer 规则），
 * 本原语的默认值比原抽屉窄 50px；要保持原宽需显式传 width={470}。
 * 形态沿用原 .drawer-* 样式，迁移只换外壳，不动内部内容与观感。
 */
export function Drawer({
  open = false,
  title = '',
  icon = '',
  width = 420,
  onClose,
  children,
  footer = null,
  ariaLabel = '',
}) {
  const dialogRef = useRef(null);
  useEscape(open, onClose);
  useDialogFocusTrap(open, dialogRef);
  if (!open) return null;

  return (
    <div className="drawer-root">
      <button type="button" className="drawer-backdrop" aria-label="关闭" onClick={onClose} />
      <aside
        ref={dialogRef}
        tabIndex={-1}
        className="drawer"
        style={width ? { width: `min(${width}px, calc(100% - 40px))` } : undefined}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel || title}
      >
        <header className="drawer-head">
          <h2>
            {icon ? <Icon name={icon} size={17} /> : null} {title}
          </h2>
          <button type="button" className="icon-btn" onClick={onClose} title="关闭" aria-label="关闭">
            <Icon name="close" size={16} />
          </button>
        </header>
        <div className="drawer-body">{children}</div>
        {footer ? <div className="drawer-foot">{footer}</div> : null}
      </aside>
    </div>
  );
}

/**
 * 居中弹层（带进出场动画）。
 *
 * 2026-12-09 设置抽屉重做时新增：原来的设置抽屉是右侧滑出的 Drawer，
 * 关掉靠父组件卸载，没有出场动画；这里换成像 Sheet 一样居中的 Modal，
 * closing=true 时播出场动画，动画结束后调用方再卸载。
 */
export function Modal({
  open = false,
  closing = false,
  title = '',
  icon = '',
  size = 'md',
  className = '',
  ariaLabel = '',
  onRequestClose,
  footer = null,
  children,
}) {
  const dialogRef = useRef(null);
  useEscape(open, onRequestClose);
  useDialogFocusTrap(open, dialogRef);
  if (!open) return null;

  const classes = [
    'modal',
    `modal--${size}`,
    className,
    closing ? 'is-closing' : '',
  ].filter(Boolean).join(' ');

  return (
    <div
      className={`modal-overlay${closing ? ' is-closing' : ''}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onRequestClose?.();
      }}
    >
      <div ref={dialogRef} tabIndex={-1} className={classes} role="dialog" aria-modal="true" aria-label={ariaLabel || title}>
        <header className="modal-head">
          <h2>
            {icon ? <Icon name={icon} size={17} /> : null} {title}
          </h2>
          <button type="button" className="modal-close" onClick={onRequestClose} title="关闭" aria-label="关闭">
            <Icon name="close" size={16} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-foot">{footer}</div> : null}
      </div>
    </div>
  );
}

/**
 * 锚定浮层。placement: rail（左轨旁，雷达面板）/ menu（成员菜单）/ inline
 * 点击空白处关闭；不抢滚动。
 */
export function Pop({
  open = false,
  placement = 'menu',
  variant = '',
  dim = true,
  className = '',
  style,
  onClose,
  children,
}) {
  useEscape(open, onClose);
  if (!open) return null;

  const classes = [
    'pop',
    placement ? `pop--${placement}` : '',
    variant ? `pop--${variant}` : '',
    className,
  ].filter(Boolean).join(' ');

  return (
    <>
      <button
        type="button"
        className={`pop-backdrop${dim ? '' : ' pop-backdrop--plain'}`}
        aria-label="关闭"
        onClick={onClose}
      />
      <div
        className={classes}
        style={style}
        role="dialog"
        onMouseDown={(event) => event.stopPropagation()}
      >
        {children}
      </div>
    </>
  );
}

export default { Sheet, Drawer, Pop, Modal };
