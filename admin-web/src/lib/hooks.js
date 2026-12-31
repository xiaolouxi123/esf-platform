import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 拉数据：deps 变了或调用 reload() 时重拉。
 * 重拉期间保留旧数据，表格不会闪一下白屏。
 */
export function useResource(loader, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  const reload = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    let alive = true;
    setState((prev) => ({ data: prev.data, error: null, loading: true }));
    Promise.resolve()
      .then(() => loaderRef.current())
      .then(
        (data) => {
          if (alive) setState({ data, error: null, loading: false });
        },
        (error) => {
          if (alive) setState({ data: null, error, loading: false });
        }
      );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...(deps || []), tick]);

  return { data: state.data, error: state.error, loading: state.loading, reload };
}

export function useDebounced(value, delay) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/**
 * 轮询：页面不可见时暂停（切回来立刻补一次）；上一轮没结束不发起下一轮（回调返回 promise 时）；
 * 失败按 1→2→4 倍退避（封顶 4 倍）；间隔带 ±20% 抖动，避免多台机器同一秒一起打。
 */
export function usePolling(callback, delay, failed) {
  const saved = useRef(callback);
  saved.current = callback;
  const failures = useRef(0);

  useEffect(() => {
    failures.current = failed ? Math.min(failures.current + 1, 2) : 0;
  }, [failed]);

  useEffect(() => {
    if (!delay) return undefined;
    let timer = null;
    let cancelled = false;

    const schedule = () => {
      const backoff = Math.min(4, 2 ** failures.current);
      const jitter = 0.8 + Math.random() * 0.4;
      timer = setTimeout(tick, delay * backoff * jitter);
    };

    const tick = () => {
      if (cancelled) return;
      if (document.hidden) {
        schedule();
        return;
      }
      const result = saved.current();
      if (result && typeof result.then === 'function') {
        result
          .then(
            () => {
              failures.current = 0;
            },
            () => {
              failures.current = Math.min(failures.current + 1, 2);
            }
          )
          .then(() => {
            if (!cancelled) schedule();
          });
      } else {
        schedule();
      }
    };

    const onVisible = () => {
      if (!document.hidden && !cancelled) {
        clearTimeout(timer);
        tick();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    schedule();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [delay]);
}

export function useInterval(callback, delay) {
  const saved = useRef(callback);
  saved.current = callback;
  useEffect(() => {
    if (!delay) return undefined;
    const id = setInterval(() => saved.current(), delay);
    return () => clearInterval(id);
  }, [delay]);
}

/** 全局快捷键：Escape 一定生效；其余在输入框里不抢键 */
export function useHotkeys(handler, keys) {
  const saved = useRef(handler);
  saved.current = handler;
  const signature = keys.join(',');
  useEffect(() => {
    const onKey = (event) => {
      const target = event.target;
      const tag = (target && target.tagName) || '';
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (target && target.isContentEditable);
      const key = event.key;
      if (key === 'Escape' && signature.includes('Escape')) {
        saved.current(event);
        return;
      }
      if (typing) return;
      if (signature.includes('mod+k') && (event.metaKey || event.ctrlKey) && key.toLowerCase() === 'k') {
        event.preventDefault();
        saved.current(event);
        return;
      }
      if (signature.includes('/') && key === '/') {
        event.preventDefault();
        saved.current(event);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [signature]);
}

/** 写操作：带 pending，失败原样抛出给调用方决定怎么提示 */
export function useAction(action) {
  const [pending, setPending] = useState(false);
  const run = useCallback(
    async (...args) => {
      setPending(true);
      try {
        return await action(...args);
      } finally {
        setPending(false);
      }
    },
    [action]
  );
  return { run, pending };
}
