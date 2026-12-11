import { useEffect, useRef, useState } from 'react';
import Icon from './Icon';

/**
 * 全局提示条（2026-12-12 打磨）。
 *
 * 改前的问题：整个应用只有一条 toast 状态，新提示直接把旧的顶掉。
 * 连着做两步操作（先成功再失败、或连续三次失败）时，玩家只会看到最后一条，
 * 前面的结果凭空消失，看起来像「没反应」；而且提示是贴在右下角，
 * 正好压在右侧成员栏的底部，把成员列表挡住。
 *
 * 改后：
 *   1. 提示改成队列——新提示排在下面，最多同时显示 3 条，超出的顶掉最旧的；
 *   2. 每条自己计时自己消失，消失带淡出动画，不影响其它条；
 *   3. 位置让开右侧成员栏（CSS 里按布局宽度偏移），不挡成员列表；
 *   4. loading 语气转起来（原来是个静止的箭头图标，看不出在忙）。
 *
 * 语气只有四种（与 lib/errorText.js 的 TOAST_TONE 一致）：ok / error / info / loading。
 */

const TONE_ICON = {
  ok: 'check',
  error: 'alert',
  info: 'spark',
  loading: 'refresh',
};

const TONE_DURATION = {
  ok: 4200,
  error: 8000,
  info: 4200,
  loading: 4200,
};

/** 单条提示：自己管计时与出场动画 */
function ToastItem({ toast, onDone }) {
  const [leaving, setLeaving] = useState(false);
  const disposedRef = useRef(false);

  useEffect(() => {
    const duration = toast.duration || TONE_DURATION[toast.tone] || TONE_DURATION.ok;
    const timer = setTimeout(() => {
      if (disposedRef.current) return;
      setLeaving(true);
      const closer = setTimeout(() => {
        if (disposedRef.current) return;
        onDone?.(toast.id);
      }, 180);
      return () => clearTimeout(closer);
    }, duration);
    return () => {
      disposedRef.current = true;
      clearTimeout(timer);
    };
  }, [toast, onDone]);

  const tone = toast.tone || 'ok';
  const iconName = TONE_ICON[tone] || TONE_ICON.ok;

  return (
    <div
      className={`toast toast--${tone}${leaving ? ' is-leaving' : ''}`}
      role={tone === 'error' ? 'alert' : 'status'}
    >
      <span className={`toast-icon${tone === 'loading' ? ' is-spinning' : ''}`}>
        <Icon name={iconName} size={15} />
      </span>
      <span className="toast-text">{toast.message}</span>
      <button
        type="button"
        className="toast-close"
        onClick={() => onDone?.(toast.id)}
        aria-label="关闭提示"
      >
        <Icon name="close" size={12} />
      </button>
    </div>
  );
}

/**
 * 提示条容器。
 * toasts 由 App 持有（队列在 App 里排），这里只负责渲染与逐条消失。
 */
export default function Toast({ toasts = [], onDone }) {
  const list = Array.isArray(toasts) ? toasts : [];
  if (list.length === 0) return null;
  return (
    <div className="toast-stack" aria-live="polite" aria-atomic="false">
      {list.map((toast) => (
        <ToastItem key={toast.id} toast={toast} onDone={onDone} />
      ))}
    </div>
  );
}
