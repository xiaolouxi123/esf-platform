// LeiBox 粒子分离感的按压反馈：点击时从指针处逸散 10 粒微尘，不新增依赖。
// 取上游 image-dust-disintegration 的“粒子脱离本体”动作语义，做成不拦截点击的小范围反馈。

const FX_CLASS = 'lbx-press-fx';

export function bindLbxPressFx() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};

  const isReduced = () =>
    document.documentElement.dataset.motion === 'reduced' ||
    document.querySelector('.app-root.is-static-motion') ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const onDown = (event) => {
    if (event.button !== 0 || isReduced()) return;
    const btn = event.target.closest?.('button[class]');
    if (!btn || btn.disabled || btn.classList.contains('link')) return;
    if (btn.classList.contains('select-menu-option') || btn.classList.contains('select-menu-trigger')) return;

    const cs = window.getComputedStyle(btn);
    const accent = cs.getPropertyValue('--rk-accent').trim() || cs.getPropertyValue('--lbx-fx-color').trim() || '#ffd188';
    const host = document.createElement('span');
    host.className = FX_CLASS;
    host.setAttribute('aria-hidden', 'true');
    host.style.left = event.clientX + 'px';
    host.style.top = event.clientY + 'px';
    host.style.setProperty('--lbx-fx-color', accent);

    const count = 14;
    for (let i = 0; i < count; i += 1) {
      const dot = document.createElement('i');
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.55;
      const radius = 22 + Math.random() * 34;
      dot.style.setProperty('--lbx-dx', (Math.cos(angle) * radius).toFixed(1) + 'px');
      dot.style.setProperty('--lbx-dy', (Math.sin(angle) * radius - 3).toFixed(1) + 'px');
      dot.style.setProperty('--lbx-size', (3 + Math.random() * 3.8).toFixed(1) + 'px');
      dot.style.setProperty('--lbx-delay', (Math.random() * 0.045).toFixed(3) + 's');
      dot.style.setProperty('--lbx-rot', Math.round(Math.random() * 160 - 80) + 'deg');
      host.appendChild(dot);
    }
    document.body.appendChild(host);
    window.setTimeout(() => host.remove(), 1000);
  };

  document.addEventListener('pointerdown', onDown, true);
  return () => document.removeEventListener('pointerdown', onDown, true);
}