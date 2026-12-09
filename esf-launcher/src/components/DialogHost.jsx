import { useCallback, useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import { Sheet } from './Overlay';
import { registerDialogHost } from '../lib/dialog';

/**
 * 应用内对话框宿主：挂一次，全局 dialog() / askConfirm / askText 都走这里。
 * 外壳走共用浮层原语 Sheet（sm 档），只换外壳：
 * 标题进 title、消息留在正文、取消/确认进 actions。
 * 原行为保留：打开时聚焦输入框（prompt）或取消按钮（confirm）、Enter 提交、Esc 取消。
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
    []
  );

  useEffect(() => registerDialogHost({ open }), [open]);

  // 打开后聚焦：prompt 落到输入框，confirm 落到取消按钮
  useEffect(() => {
    if (!current) return undefined;
    const timer = setTimeout(() => {
      if (current.kind === 'prompt') inputRef.current?.focus();
      else cancelRef.current?.focus();
    }, 30);
    return () => clearTimeout(timer);
  }, [current]);

  const submit = useCallback(() => {
    const item = currentRef.current;
    if (!item) return;
    if (item.kind === 'prompt') {
      const value = String(inputRef.current?.value ?? '').trim();
      if (!value && !item.allowEmpty) {
        inputRef.current?.focus();
        return;
      }
      settle(value);
      return;
    }
    settle(true);
  }, [settle]);

  // Enter 提交。Sheet 原语只管 Esc 关闭，这里补回车提交，
  // 监听挂在 window 上，保证页脚按钮获得焦点时回车也走提交而不是取消。
  useEffect(() => {
    if (!current) return undefined;
    const onKeyDown = (event) => {
      if (event.key !== 'Enter' || event.shiftKey) return;
      if (event.target?.tagName === 'TEXTAREA') return;
      if (!event.target?.closest?.('.sheet')) return;
      event.preventDefault();
      submit();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [current, submit]);

  if (!current) return null;

  const { kind, title, message, confirmText, cancelText, tone = 'danger' } = current;
  const isPrompt = kind === 'prompt';

  return (
    <Sheet
      open
      size="sm"
      title={title || (isPrompt ? '请输入内容' : '确认操作')}
      eyebrow={
        <span className={`dialog-icon is-${tone}`}>
          <Icon name={tone === 'danger' ? 'alert' : 'shield'} size={15} />
        </span>
      }
      onClose={() => settle(isPrompt ? null : false)}
      actions={
        <>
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
        </>
      }
    >
      {message ? (
        <p className="dialog-message">
          {message}
        </p>
      ) : null}
      {isPrompt ? (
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
      ) : null}
    </Sheet>
  );
}
