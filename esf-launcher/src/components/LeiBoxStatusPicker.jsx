import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import Avatar from './Avatar';
import { PRESENCE_MODES, presenceMeta } from '../lib/presenceMode';
import PresenceGlyph from './PresenceGlyph';

/**
 * 自己头像的三选一状态器：LeiBox status-picker 的“玻璃状态圆点 + 弹性气泡”
 * 交互适配到 ESF 的真实头像与深色主题。上游 demo 的 720×540 舞台和示例人像
 * 不直接嵌入，避免撑高成员栏或替换玩家真实头像。
 */
export default function LeiBoxStatusPicker({ open, anchor, user, status, onChange, onClose }) {
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const timer = window.setTimeout(() => {
      ref.current?.querySelector('[aria-checked="true"]')?.focus();
    }, 30);
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose?.();
      }
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft' || event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const botones = [...(ref.current?.querySelectorAll('.lbx-status-orb') || [])];
        const at = botones.indexOf(document.activeElement);
        if (at < 0 || !botones.length) return;
        event.preventDefault();
        const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
        botones[(at + delta + botones.length) % botones.length]?.focus();
      }
    };
    const onPointerDown = (event) => {
      if (ref.current?.contains(event.target)) return;
      if (event.target?.closest?.('[data-status-picker-trigger]')) return;
      onClose?.();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('resize', onClose);
    };
  }, [open, onClose]);

  if (!open || !anchor) return null;
  const width = 254;
  const left = Math.max(10, Math.min(anchor.left, window.innerWidth - width - 10));
  const top = Math.max(10, Math.min(anchor.bottom + 8, window.innerHeight - 274));
  const current = presenceMeta(status);

  return createPortal(
    <div
      ref={ref}
      onClick={(event) => event.stopPropagation()}
      className="lbx-status-picker"
      role="dialog"
      aria-label="我的头像状态"
      data-status={status}
      style={{ left, top, width }}
    >
      <div className="lbx-status-picker__head">
        <span className="lbx-status-picker__avatar" data-presence={status}>
          <Avatar user={user || {}} size="sm" />
          <i />
        </span>
        <span className="lbx-status-picker__who">
          <b>{user?.gameName || user?.username || '我的头像'}</b>
          <small>头像状态 · <em>{current.label}</em></small>
        </span>
        <button type="button" className="lbx-status-picker__close" aria-label="关闭头像状态选择器" onClick={(event) => { event.stopPropagation(); onClose?.(); }}>
          ×
        </button>
      </div>
      <div className="lbx-status-picker__rule" />
      <div className="lbx-status-picker__choices" role="radiogroup" aria-label="选择我的头像状态">
        {PRESENCE_MODES.map((item) => (
          <button
            key={item.id}
            type="button"
            className="lbx-status-orb"
            role="radio"
            aria-checked={item.id === status}
            aria-label={item.label + '：' + item.desc}
            data-presence={item.id}
            onClick={(event) => { event.stopPropagation(); onChange?.(item.id); onClose?.(); }}
          >
            <span className="lbx-status-orb__disc"><PresenceGlyph mode={item.id} size={24} /></span>
            <b>{item.label}</b>
            <small>{item.desc}</small>
          </button>
        ))}
      </div>
      <p className="lbx-status-picker__foot">状态会显示给在线成员；不改变平台资料、战绩或匹配。</p>
    </div>,
    document.body,
  );
}