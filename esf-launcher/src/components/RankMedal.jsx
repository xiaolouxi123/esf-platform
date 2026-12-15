import { RANK_TIERS } from '../lib/rankLadder';
import { RANK_MEDAL_ART } from '../lib/rankMedalArt';
import { RANK_RIG_ART } from '../lib/rankRigArt';
import { rankVisualOf } from '../lib/rankTheme';

/**
 * 九段分层徽章：「核心 / 外焰 / 金云 / 游离碎片」四个独立画层，
 * 每层用各自的 origin、时长和动画驱动（CSS 负责骨骼式复合运动）。
 * core/aura/cloud/particles 均由已通过的 512×512 透明 PNG 派生，不改主图。
 * stars / partial 不画进图片（五颗星由各处 RankStars 独立展示），仍用于 aria 读数。
 */
export default function RankMedal({ tier = 0, stars = 0, partial = 0, size = 96, className = '' }) {
  const index = Math.max(0, Math.min(RANK_TIERS.length - 1, Number(tier) || 0));
  const meta = RANK_TIERS[index];
  const art = RANK_MEDAL_ART[meta.key];
  const rig = RANK_RIG_ART[meta.key] || {};
  const visual = rankVisualOf(index);
  const safeStars = Math.max(0, Math.min(5, Math.floor(Number(stars) || 0)));
  const safePartial = safeStars >= 5 ? 0 : Math.max(0, Math.min(1, Number(partial) || 0));
  const label = safePartial > 0
    ? meta.name + ' ' + safeStars + ' 颗满星，下一颗 ' + Math.round(safePartial * 100) + '%'
    : meta.name + ' ' + safeStars + ' 星';
  return (
    <div
      className={('rank-medal rank-medal--rig ' + className).trim()}
      style={{ width: size, height: size, '--rk-rig-dur': (visual.motion / 5).toFixed(2) + 's' }}
      role="img"
      aria-label={label}
      data-rank={index}
      data-shape={visual.shape}
    >
      {rig.aura ? <img className="rank-medal__layer rank-medal__aura" src={rig.aura} alt="" aria-hidden="true" draggable="false" /> : null}
      <img className="rank-medal__echo" src={art} alt="" aria-hidden="true" draggable="false" />
      <img className="rank-medal__art" src={rig.core || art} alt="" draggable="false" />
      {rig.cloud ? <img className="rank-medal__layer rank-medal__cloud" src={rig.cloud} alt="" aria-hidden="true" draggable="false" /> : null}
      {rig.particles ? <img className="rank-medal__layer rank-medal__particles" src={rig.particles} alt="" aria-hidden="true" draggable="false" /> : null}
    </div>
  );
}
