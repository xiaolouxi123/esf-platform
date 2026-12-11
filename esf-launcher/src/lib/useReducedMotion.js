import { useEffect, useState } from 'react';

/**
 * 跟随项目「减少动效」开关。
 * lib/uiPrefs.js 把状态写在 <html data-motion="reduced">，这里只读这一层，
 * 组件不需要知道设置抽屉怎么存，动了开关也不用重挂组件。
 */
export default function useReducedMotion() {
  const [reduced, setReduced] = useState(() => document.documentElement.dataset.motion === 'reduced');

  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() => {
      setReduced(root.dataset.motion === 'reduced');
    });
    observer.observe(root, { attributes: true, attributeFilter: ['data-motion'] });
    return () => observer.disconnect();
  }, []);

  return reduced;
}
