// 天梯段位阶梯：9 段 × 5 星，每段 250 分，每星 50 分。
// 徽章是实时 3D 金属勋章（WebGL）：正面段位人物立绘，边框取 metal / color。
// 段位内按整星 + 部分星显示：50 分点亮一整颗，余数折算成下一颗的进度（0..1）。
// key 沿用旧版立绘键名，只用于找 RankMedal 的图片；玩家看到的段位名是 name。
export const STARS_PER_TIER = 5;
export const POINTS_PER_TIER = 250;
export const POINTS_PER_STAR = POINTS_PER_TIER / STARS_PER_TIER;

/* 天梯段位色 / 金属色同属「数据色」：
   既要作为 CSS 内联色（style={{ color: tier.color }}），
   又要被 RankMedal 的 canvas / WebGL 绘制消费——canvas 不解析 CSS 变量。
   因此这两个字段保留 hex 字面量。 */
export const RANK_TIERS = [
  { key: 'villager', name: '村民', short: '村民', floor: 0, color: '#A87945', metal: ['#e6d4ba', '#7f5e3c'], aura: '青铜微光', intro: '微光初现，气若游丝。这是修行的起点。' },
  { key: 'apprentice', name: '拳王', short: '拳王', floor: 250, color: '#D59A45', metal: ['#ffe0ad', '#a96c2e'], aura: '金铜气旋', intro: '金铜气旋绕身，拳意初成。每一拳都更稳、更快、更有力。' },
  { key: 'fighter', name: '武者', short: '武者', floor: 500, color: '#E65D28', metal: ['#ffc7a8', '#b34220'], aura: '赤焰气场', intro: '赤焰流转，锋芒初成。每一次出拳都带着热度。' },
  { key: 'turtle', name: '龟仙弟子', short: '龟仙', floor: 750, color: '#36A9FF', metal: ['#c5eaff', '#1d7ab4'], aura: '蓝色气功', intro: '蓝色气功如潮涌动。从此刻起，才算真正踏上修行路。' },
  { key: 'crane', name: '龟仙传人', short: '传人', floor: 1000, color: '#FF6333', metal: ['#ffd0a8', '#c24d26'], aura: '烈焰强化', intro: '烈焰与气功交融，战斗直觉愈发敏锐。' },
  { key: 'super', name: '超级赛亚人', short: '超赛', floor: 1250, color: '#FFD54A', metal: ['#fff0af', '#b98a1e'], aura: '超赛金焰', intro: '金色气焰冲上云霄。极致的专注，化作超赛金焰。' },
  { key: 'divine', name: '神之境', short: '神境', floor: 1500, color: '#B66CFF', metal: ['#e5c8ff', '#7436c5'], aura: '紫色神气', intro: '紫气凝而不散，身心入定。神之境，只在一念之间。' },
  { key: 'kaio', name: '界王神', short: '界王', floor: 1750, color: '#B9DFFF', metal: ['#e8f8ff', '#7caac4'], aura: '苍白神辉', intro: '苍白神辉如天光垂落。沉静，却令人心生敬畏。' },
  { key: 'destroyer', name: '破坏神', short: '破坏', floor: 2000, color: '#F0C56B', metal: ['#ffe9b5', '#90691f'], aura: '破坏级光环', intro: '紫黑与金辉交织，抵达天梯之巅。2000 分起，五颗星常亮；新的境界，没有终点。' },
];

export function rankOf(rating) {
  const value = Number.isFinite(Number(rating)) ? Math.max(0, Number(rating)) : 0;
  let index = 0;
  RANK_TIERS.forEach((tier, i) => {
    if (value >= tier.floor) index = i;
  });
  const tier = RANK_TIERS[index];
  const next = RANK_TIERS[index + 1] || null;
  const delta = value - tier.floor;
  const isMax = !next;
  const fullStars = isMax ? STARS_PER_TIER : Math.min(STARS_PER_TIER, Math.floor(delta / POINTS_PER_STAR));
  const partial = isMax ? 0 : Math.max(0, Math.min(1, (delta - fullStars * POINTS_PER_STAR) / POINTS_PER_STAR));
  const starFills = Array.from({ length: STARS_PER_TIER }, (_, i) => {
    if (isMax || i < fullStars) return 100;
    if (i === fullStars) return Math.round(partial * 100);
    return 0;
  });
  const percent = isMax ? 100 : Math.min(100, Math.max(0, (delta / POINTS_PER_TIER) * 100));

  return {
    value, index, tier, name: tier.name, short: tier.short, color: tier.color, metal: tier.metal, aura: tier.aura,
    // stars 仍然是 Number(0..5) 的 RankMedal 契约：只计完整点亮的星。
    // starFills 给纯文本/DOM 星条用，包含第 N 颗的部分进度。
    stars: fullStars, fullStars, partial, starFills,
    starsMax: STARS_PER_TIER, next,
    toNext: next ? Math.max(0, next.floor - value) : 0,
    percent, isMax,
  };
}
