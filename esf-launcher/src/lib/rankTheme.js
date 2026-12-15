import bgVillager from '../assets/rank-themes/rank-01-villager.webp';
import bgBoxer from '../assets/rank-themes/rank-02-martial-artist.webp';
import bgBlue from '../assets/rank-themes/rank-03-warrior.webp';
import bgCyan from '../assets/rank-themes/rank-04-fighter.webp';
import bgViolet from '../assets/rank-themes/rank-05-elite-fighter.webp';
import bgGold from '../assets/rank-themes/rank-06-super-saiyan.webp';
import bgCrimson from '../assets/rank-themes/rank-07-legendary-saiyan.webp';
import bgDestroyer from '../assets/rank-themes/rank-08-destruction-god.webp';
import bgDivine from '../assets/rank-themes/rank-09-zen-oh.webp';

/**
 * 九段天梯的专属氛围：背景只取竞技场图，段位名、门槛和徽章以 rankLadder 为准。
 * shape 同时驱动常驻粒子形态和晋级演出；motion 为底图慢漂移一圈的秒数。
 * 顺序必须与 RANK_TIERS 一一对应（测试会守门）。
 */
export const RANK_VISUALS = [
  { bg: bgVillager, shape: 'dust', motion: 26 },
  { bg: bgBoxer, shape: 'ring', motion: 24 },
  { bg: bgCrimson, shape: 'flame', motion: 22 },
  { bg: bgBlue, shape: 'ripple', motion: 20 },
  { bg: bgCyan, shape: 'helix', motion: 18 },
  { bg: bgGold, shape: 'bolt', motion: 16 },
  { bg: bgViolet, shape: 'star', motion: 14 },
  { bg: bgDivine, shape: 'constellation', motion: 12 },
  { bg: bgDestroyer, shape: 'vortex', motion: 10 },
];

export function rankVisualOf(index) {
  const i = Math.max(0, Math.min(RANK_VISUALS.length - 1, Number(index) || 0));
  return RANK_VISUALS[i];
}
