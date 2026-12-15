import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';
import RankAtmosphere from './RankAtmosphere';
import RankMedal from './RankMedal';
import RankStars from './RankStars';
import { playRankUpSfx } from '../lib/sfx';
import { rankVisualOf } from '../lib/rankTheme';

function prefersReducedMotion() {
  if (typeof window === 'undefined') return true;
  return document.documentElement?.dataset?.motion === 'reduced'
    || Boolean(document.querySelector?.('.app-root.is-static-motion'))
    || Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

/**
 * 段位晋级演出：从旧段徽章气聚、冲破，到新段徽章落下。九段各有独立动效和音序，
 * 打开时唤起 playRankUpSfx；减少动态时直接到定稿帧。按 Esc 或按钮收下新段位。
 */
export default function RankPromotion({ promotion, onClose }) {
  const [phase, setPhase] = useState(() => (prefersReducedMotion() ? 'settled' : 'gather'));
  const panelRef = useRef(null);
  const ctaRef = useRef(null);
  const open = Boolean(promotion);

  useEffect(() => {
    if (!promotion) return undefined;
    if (prefersReducedMotion()) {
      playRankUpSfx(promotion.after.index);
      return undefined;
    }
    const burst = window.setTimeout(() => {
      setPhase('burst');
      playRankUpSfx(promotion.after.index);
    }, 420);
    const settled = window.setTimeout(() => setPhase('settled'), 1900);
    return () => { window.clearTimeout(burst); window.clearTimeout(settled); };
  }, [promotion]);

  useEffect(() => {
    if (!promotion) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose?.(); }
    };
    window.addEventListener('keydown', onKey);
    panelRef.current?.focus({ preventScroll: true });
    return () => window.removeEventListener('keydown', onKey);
  }, [promotion, onClose]);

  useEffect(() => {
    if (!promotion || phase !== 'settled') return;
    ctaRef.current?.focus({ preventScroll: true });
  }, [promotion, phase]);

  if (!open) return null;
  const { before, after, mode = '1v1' } = promotion;
  const visual = rankVisualOf(after.index);
  const tier = after.tier;
  const modeLabel = mode === '2v2' ? '2v2 双人' : '1v1 单挑';

  return createPortal(
    <div
      className={`rk-promo is-${phase}`}
      data-shape={visual.shape}
      data-tier={after.index}
      role="dialog"
      aria-modal="true"
      aria-labelledby="rk-promo-title"
      tabIndex={-1}
      ref={panelRef}
      style={{ '--rk-accent': after.color, '--rk-accent-2': tier.metal?.[0] || after.color }}
    >
      <div className="rk-promo__bg" style={{ backgroundImage: `url(${visual.bg})` }} aria-hidden="true" />
      <div className="rk-promo__veil" aria-hidden="true" />
      <div className="rk-promo__fx" aria-hidden="true">
        <span className="rk-promo__rays" />
        <span className="rk-promo__halo" />
        <span className="rk-promo__rings"><i /><i /><i /><i /></span>
        <RankAtmosphere shape={visual.shape} className="rk-promo__particles" />
        <span className="rk-promo__flare" />
      </div>

      <div className="rk-promo__inner">
        <span className="rk-promo__kicker"><i />{modeLabel}排位 · 段位晋升</span>
        <h2 id="rk-promo-title">晋级成功</h2>
        <p className="rk-promo__sub">从「{before.name}」到「{after.name}」</p>

        <div className="rk-promo__medal">
          <RankMedal tier={after.index} stars={after.fullStars} partial={after.partial} size={248} />
        </div>

        <div className="rk-promo__tier">
          <span>{before.name}</span><Icon name="chevronRight" size={14} /><b>{after.name}</b>
        </div>
        <p className="rk-promo__desc">{tier.intro}</p>
        <div className="rk-promo__meta">
          <span>排位积分 <b>{after.value.toLocaleString()}</b></span>
          <i />
          <span>{after.isMax ? '五颗星常亮' : `段内 ${after.value - tier.floor} / 250`}</span>
        </div>
        <RankStars fills={after.starFills} size={22} className="rk-promo__stars" />
        <p className="rk-promo__next">
          {after.isMax ? '已达最高段位 · 2,000 分后积分继续记录' : `距「${after.next.name}」还差 ${after.toNext} 分`}
        </p>
        <button type="button" className="btn btn-primary rk-promo__cta" ref={ctaRef} onClick={onClose}>收下这份力量</button>
        <span className="rk-promo__hint">Esc 关闭</span>
      </div>
    </div>,
    document.body
  );
}
