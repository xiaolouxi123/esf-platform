// 五颗星按段内积分逐颗点亮：支持「2 颗满星 + 第 3 颗 40%」不是旧版的整数截断。
export default function RankStars({ fills = [], size = 14, className = '' }) {
  const safe = Array.from({ length: 5 }, (_, i) => Math.max(0, Math.min(100, Number(fills[i]) || 0)));
  const full = safe.filter((v) => v >= 100).length;
  const partial = safe.find((v) => v > 0 && v < 100);
  const label = partial !== undefined
    ? `${full} 颗满星，下一颗 ${partial}%`
    : `${full} / 5 星`;
  return (
    <span className={`rk-stars${className ? ' ' + className : ''}`} role="img" aria-label={label} style={{ '--rk-star-size': `${Number(size) || 14}px` }}>
      {safe.map((fill, i) => <i key={i} aria-hidden="true" style={{ '--rk-fill': `${fill}%` }} data-fill={fill} />)}
    </span>
  );
}
