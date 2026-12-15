import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * 左轨的 LeiBox fluid-tooltip 适配版：一条会变宽的胶囊跟着 hover/focus 的
 * 导航按钮移动，离开即收起。不引入 GSAP，也不照搬上游固定 6 项。
 * 窄轨只保留图标，文字在胶囊中一次只显示当前项，避免原来每个图标下都塞字。
 */
export default function FluidRailTip() {
  const [tip, setTip] = useState(null);

  useEffect(() => {
    const rail = document.querySelector('.game-rail');
    if (!rail) return undefined;

    const labelOf = (tile) => {
      const small = tile.querySelector(':scope > small');
      const text = small ? small.textContent.trim() : '';
      if (text) tile.setAttribute('aria-label', text);
      return text || tile.getAttribute('aria-label') || tile.getAttribute('title') || '';
    };

    const place = (tile) => {
      if (!tile) return;
      const text = labelOf(tile);
      if (!text) return;
      const rect = tile.getBoundingClientRect();
      if (!rect.width) return;
      const width = Math.max(50, 26 + text.length * 12);
      setTip({
        text,
        left: Math.round(rect.right + 8),
        top: Math.round(rect.top + rect.height / 2 - 15),
        width,
      });
    };

    rail.querySelectorAll('.game-tile').forEach(labelOf);

    const onOver = (event) => {
      const tile = event.target.closest?.('.game-rail .game-tile');
      if (tile) place(tile);
    };
    const onOut = (event) => {
      const from = event.target.closest?.('.game-rail .game-tile');
      if (!from || !rail.contains(from)) return;
      const to = event.relatedTarget;
      if (to && from.contains(to)) return;
      if (to && to.closest?.('.game-rail .game-tile')) return;
      setTip(null);
    };
    const onFocusIn = (event) => onOver(event);
    const onFocusOut = (event) => {
      if (!event.relatedTarget || !rail.contains(event.relatedTarget)) setTip(null);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') setTip(null);
    };
    const onResize = () => setTip(null);

    rail.addEventListener('pointerover', onOver);
    rail.addEventListener('pointerout', onOut);
    rail.addEventListener('focusin', onFocusIn);
    rail.addEventListener('focusout', onFocusOut);
    window.addEventListener('resize', onResize);
    document.addEventListener('keydown', onKey);
    return () => {
      rail.removeEventListener('pointerover', onOver);
      rail.removeEventListener('pointerout', onOut);
      rail.removeEventListener('focusin', onFocusIn);
      rail.removeEventListener('focusout', onFocusOut);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  if (!tip) return null;
  return createPortal(
    <span
      className="rail-fluid-tip"
      aria-hidden="true"
      style={{ width: tip.width, transform: 'translate3d(' + tip.left + 'px,' + tip.top + 'px,0)' }}
    >
      <i />
      {tip.text}
    </span>,
    document.body,
  );
}