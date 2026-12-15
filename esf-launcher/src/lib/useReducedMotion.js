import { useEffect, useState } from 'react';

/**
 * 跟随所有「减少动效」来源：外观偏好 data-motion、画面设置的 is-static-motion、系统偏好。
 * EsfSearchOrb / AssetLibrary 等组件只读结果，不需要知道设置抽屉怎么存。
 */
function isReducedMotion() {
  const root = document.documentElement;
  const app = document.querySelector('.app-root');
  const media = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  return root.dataset.motion === 'reduced' || Boolean(app && app.classList.contains('is-static-motion')) || Boolean(media && media.matches);
}

export default function useReducedMotion() {
  const [reduced, setReduced] = useState(isReducedMotion);

  useEffect(() => {
    const root = document.documentElement;
    const app = document.querySelector('.app-root');
    const media = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduced(isReducedMotion());
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ['data-motion'] });
    if (app) observer.observe(app, { attributes: true, attributeFilter: ['class'] });
    if (media && media.addEventListener) media.addEventListener('change', sync);
    return () => {
      observer.disconnect();
      if (media && media.removeEventListener) media.removeEventListener('change', sync);
    };
  }, []);

  return reduced;
}
