import { useCallback, useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import { registerDialogHost } from '../lib/dialog';

/**
 * 应用内对话框宿主：挂一次，全局 dialog() / askConfirm / askText 都走这里。
 * 视觉沿用既有 modal 体系（.dialog-*），不动窗口级样式。
 */
export default function DialogHost() {
  const [current, setCurrent] = useState(null);
  const currentRef = useRef(null);
  const inputRef = useRef(null);
  const cancelRef = useRef(null);

  const settle = useCallback((result) => {
    const item = currentRef.current;
    currentRef.current = null;
    setCurrent(null);
    item?.resolve(result);
  }, []);

  const open = useCallback(
    (options) =>
      new Promise((resolve) => {
        const item = { ...options, resolve };
        currentRef.current?.resolve(options.kind === 'prompt' ? null : false);
        currentRef.current = item;
        setCurrent(item);
      }),
    [],
  );

  useEffect(() => registerDialogHost({ open }), [open]);

  useEffect(() => {
    if (!current) return;
    const timer = setTimeout(() => {
      if (current.kind === 'prompt') inputRef.current?.focus();
      else cancelRef.current?.focus();
    }, 30);
    return () => clearTimeout(timer);
  }, [current]);

  if (!current) return null;

  const { kind, title, message, confirmText, cancelText, tone = 'danger' } = current;
  const isPrompt = kind === 'prompt';

  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      settle(isPrompt ? null : false);
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      if (isPrompt && event.target.tagName === 'TEXTAREA') return;
      event.preventDefault();
      submit();
    }
  };

  const submit = () => {
    if (isPrompt) {
      const value = String(inputRef.current?.value ?? '').trim();
      if (!value && !current.allowEmpty) {
        inputRef.current?.focus();
        return;
      }
      settle(value);
      return;
    }
    settle(true);
  };

  return (
    <div className="dialog-overlay" onKeyDown={onKeyDown}>
      <div
        className="dialog-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="dialog-title"
        aria-describedby={message ? 'dialog-desc' : undefined}
      >
        <div className="dialog-head">
          <span className={`dialog-icon is-${tone}`}>
            <Icon name={tone === 'danger' ? 'alert' : 'shield'} size={15} />
          </span>
          <b id="dialog-title">{title || (isPrompt ? '请输入内容' : '确认操作')}</b>
        </div>
        {message && (
          <p id="dialog-desc" className="dialog-message">
            {message}
          </p>
        )}
        {isPrompt && (
          <label className="dialog-field">
            <span>{current.label || '内容'}</span>
            <input
              ref={inputRef}
              className="input"
              defaultValue={current.defaultValue || ''}
              placeholder={current.placeholder || ''}
              maxLength={current.maxLength || 80}
              autoComplete="off"
            />
          </label>
        )}
        <div className="dialog-actions">
          <button
            ref={cancelRef}
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => settle(isPrompt ? null : false)}
          >
            {cancelText || '取消'}
          </button>
          <button
            type="button"
            className={`btn btn-sm ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`}
            onClick={submit}
          >
            {confirmText || (isPrompt ? '确定' : '确认')}
          </button>
        </div>
      </div>
    </div>
  );
}
