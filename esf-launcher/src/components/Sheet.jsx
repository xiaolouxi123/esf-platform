import { useEffect } from 'react';
import Icon from './Icon';

/**
 * 浮层原语 Sheet（设计 v2 §3）：居中弹层，四档宽度，统一遮罩 + 右上关闭 + 页脚规则。
 * 长内容只让正文滚，标题与页脚常驻；Esc 与点遮罩都能关。
 * size: sm 420 / md 560 / lg 720 / result 640
 */
export default function Sheet({
  open = false,
  size = 'md',
  eyebrow = 'ESF PLATFORM',
  title = '',
  subtitle = '',
  note = '',
  actions = null,
  onClose,
  children,
}) {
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

  if (!open) return null;

  return (
    <div
      className="sheet-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <div className={`sheet sheet--${size}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="sheet-head">
          <div className="sheet-heading">
            {eyebrow && <span className="sheet-eyebrow">{eyebrow}</span>}
            <b className="sheet-title">{title}</b>
            {subtitle && <p className="sheet-sub">{subtitle}</p>}
          </div>
          <button type="button" className="sheet-close" onClick={onClose} aria-label="关闭">
            <Icon name="close" size={15} />
          </button>
        </div>
        <div className="sheet-body">{children}</div>
        {(note || actions) && (
          <div className="sheet-foot">
            {note && <span className="sheet-note">{note}</span>}
            {actions && <div className="sheet-actions">{actions}</div>}
          </div>
        )}
      </div>
    </div>
  );
}
