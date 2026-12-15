import { useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import RankAtmosphere from './RankAtmosphere';
import RankMedal from './RankMedal';
import { RANK_MEDAL_ART } from '../lib/rankMedalArt';
import RankStars from './RankStars';
import { Sheet } from './Overlay';
import { RANK_TIERS } from '../lib/rankLadder';
import { rankVisualOf } from '../lib/rankTheme';

function thresholdText(index) {
  return index === RANK_TIERS.length - 1 ? '2,000 分+' : `${RANK_TIERS[index].floor.toLocaleString()} 分`;
}

/**
 * 九段奖章图鉴：顶部是一排可点的奖章，下方把选中段的奖章、说明、进度与相邻段位放在同一屏。
 * 受控打开；关闭后焦点回到触发的当前段位卡。
 */
export default function RankCodex({ open, initialIndex = 0, currentIndex = 0, currentRank = null, hasRank = false, onClose }) {
  const [selected, setSelected] = useState(() => Math.max(0, Math.min(RANK_TIERS.length - 1, initialIndex)));
  const nodesRef = useRef([]);
  const returnFocusRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    returnFocusRef.current = document.activeElement;
    const onKey = (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      setSelected((value) => Math.max(0, Math.min(RANK_TIERS.length - 1, value + (event.key === 'ArrowRight' ? 1 : -1))));
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (returnFocusRef.current && typeof returnFocusRef.current.focus === 'function') {
        returnFocusRef.current.focus({ preventScroll: true });
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const node = nodesRef.current[selected];
    if (node) node.focus({ preventScroll: true });
  }, [open, selected]);

  if (!open) return null;
  const i = Math.max(0, Math.min(RANK_TIERS.length - 1, selected));
  const tier = RANK_TIERS[i];
  const visual = rankVisualOf(i);
  const isCurrent = hasRank && i === currentIndex;
  const isPast = hasRank && i < currentIndex;
  const nextTier = RANK_TIERS[i + 1] || null;
  const isMax = i === RANK_TIERS.length - 1;
  const currentValue = Number(currentRank?.value) || 0;
  const full = isCurrent ? (currentRank?.fullStars ?? 0) : isPast ? 5 : 0;
  const partial = isCurrent ? (currentRank?.partial ?? 0) : 0;
  const fills = isCurrent ? (currentRank?.starFills || [0, 0, 0, 0, 0]) : isPast ? [100, 100, 100, 100, 100] : [0, 0, 0, 0, 0];
  const toNext = isCurrent ? (currentRank?.toNext ?? 0) : isPast ? 0 : Math.max(0, tier.floor - currentValue);
  const pct = isCurrent ? (currentRank?.percent ?? 0) : isPast ? 100 : 0;
  const status = isCurrent ? '当前段位' : isPast ? '已越过' : '尚未到达';
  const progressLabel = isCurrent || isPast ? '段内进度' : '尚未到达';
  const progressRight = isCurrent || isPast ? `${full} / 5 星` : `还差 ${toNext.toLocaleString()} 分`;
  const hint = isCurrent
    ? (isMax ? '已达最高段位：2,000 分后积分继续记录，五颗星常亮。' : `再得 ${toNext.toLocaleString()} 分，晋升「${nextTier?.name || ''}」。`)
    : isPast
      ? `已于 ${tier.floor.toLocaleString()} 分越过此段${isMax ? '，站在天梯之巅。' : `，下一枚是「${nextTier?.name}」。`}`
      : `达到 ${tier.floor.toLocaleString()} 分后进入「${tier.name}」${isMax ? '，此段为天梯之巅。' : '。'}`;

  return (
    <Sheet
      open
      size="lg"
      className="rk-codex-modal"
      eyebrow="MEDAL CODEX · 赛季排行奖章"
      title="九段天梯奖章"
      subtitle="每 50 分点亮一颗星，每 250 分晋升一枚奖章。点击任意奖章，查看它的气焰与晋升条件。"
      aria-labelledby="rk-codex-title"
      note="点击奖章或按 ← → 切换查看 · Esc 关闭"
      actions={<button type="button" className="btn btn-primary btn-sm" data-sfx="tab" onClick={onClose}>收起图鉴</button>}
      onClose={onClose}
    >
      <div className="rk-codex">
        <div className="rk-codex-gallery" role="group" aria-label="九段天梯奖章">
          {RANK_TIERS.map((t, n) => (
            <button
              key={t.key}
              type="button"
              ref={(el) => { nodesRef.current[n] = el; }}
              className={`rk-codex-node${n === i ? ' is-selected' : ''}${n === currentIndex && hasRank ? ' is-current' : ''}`}
              data-codex-tier={n}
              aria-pressed={n === i}
              aria-label={`第 ${n + 1} 段，${t.name}，${thresholdText(n)}起${n === currentIndex && hasRank ? '，当前段位' : ''}`}
              style={{ '--rk-accent': t.color }}
              onClick={() => setSelected(n)}
            >
              <span className="rk-codex-node-art"><img src={RANK_MEDAL_ART[t.key]} alt="" draggable="false" /></span>
              <b>{t.name}</b>
              <small>{thresholdText(n)}</small>
              {n === currentIndex && hasRank ? <em>当前</em> : null}
            </button>
          ))}
        </div>

        <div className="rk-codex-detail" data-rk-shape={visual.shape} style={{ '--rk-accent': tier.color }}>
          <div className="rk-codex-art">
            <RankAtmosphere shape={visual.shape} />
            <RankMedal tier={i} stars={full} partial={partial} size={146} />
          </div>

          <div className="rk-codex-copy">
            <div className="rk-codex-tags">
              <span>第 {String(i + 1).padStart(2, '0')} / {String(RANK_TIERS.length).padStart(2, '0')} 段</span>
              <span className={`rk-codex-status${isCurrent ? ' is-current' : isPast ? ' is-past' : ''}`}>{status}</span>
            </div>
            <h3>{tier.name}</h3>
            <div className="rk-codex-lead">{tier.aura} · {thresholdText(i)}起</div>
            <p className="rk-codex-desc">{tier.intro}</p>
            <div className="rk-codex-progress">
              <div><span>{progressLabel}</span><b>{progressRight}</b></div>
              <div className="rk-codex-bar"><i style={{ width: `${pct}%` }} /></div>
              <p>{hint}</p>
            </div>
            <RankStars fills={fills} size={18} className="rk-codex-stars" />
          </div>

          <div className="rk-codex-path" aria-label="奖章顺序">
            <span>奖章顺序</span>
            <div className="rk-codex-path-row">
              {i > 0 ? (
                <button type="button" className="rk-codex-neighbor" onClick={() => setSelected(i - 1)}>
                  <img src={RANK_MEDAL_ART[RANK_TIERS[i - 1].key]} alt="" />
                  <small>上一枚</small><b>{RANK_TIERS[i - 1].name}</b>
                </button>
              ) : <span className="rk-codex-edge">天梯起点</span>}
              <Icon name="chevronRight" size={13} />
              <span className="rk-codex-neighbor is-here">
                <img src={RANK_MEDAL_ART[tier.key]} alt="" />
                <small>本枚</small><b style={{ color: tier.color }}>{tier.name}</b>
              </span>
              <Icon name="chevronRight" size={13} />
              {nextTier ? (
                <button type="button" className="rk-codex-neighbor" onClick={() => setSelected(i + 1)}>
                  <img src={RANK_MEDAL_ART[nextTier.key]} alt="" />
                  <small>下一枚</small><b>{nextTier.name}</b>
                </button>
              ) : <span className="rk-codex-edge">天梯之巅</span>}
            </div>
          </div>
        </div>

        <p className="rk-codex-footnote">段位规则：每 50 分点亮一颗星，每 250 分晋升一枚奖章；破坏神为最高段位，2,000 分起五颗星常亮。</p>
      </div>
    </Sheet>
  );
}
