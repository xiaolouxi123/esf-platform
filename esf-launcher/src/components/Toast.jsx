import { useEffect } from 'react';
import Icon from './Icon';

export default function Toast({ toast, onDone }) {
  useEffect(() => {
    if (!toast) return undefined;
    const duration = toast.duration || (toast.tone === 'error' ? 8000 : 4200);
    const timer = setTimeout(() => onDone?.(), duration);
    return () => clearTimeout(timer);
  }, [toast, onDone]);

  if (!toast) return null;

  const iconName = toast.tone === 'error' ? 'alert' : toast.tone === 'loading' ? 'refresh' : 'check';

  return (
    <div className={`toast toast--${toast.tone || 'ok'}`} role={toast.tone === 'error' ? 'alert' : 'status'}>
      <span className="toast-icon">
        <Icon name={iconName} size={16} />
      </span>
      <span className="toast-text">{toast.message}</span>
      <button type="button" className="toast-close" onClick={() => onDone?.()} aria-label="关闭提示">
        <Icon name="close" size={12} />
      </button>
    </div>
  );
}
