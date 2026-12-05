import { useId } from 'react';
import { RANK_TIERS } from '../lib/rankLadder';

// 天梯段位奖杯：杯体 + 双耳 + 底座 + 龙珠宝珠（内含 1-5 星）+ 段位装饰层。
// 只借 DOTA2 / 王者荣耀 / 英雄联盟段位徽章的信息层级（外饰 / 主体 / 宝珠 / 星 / 高段位光环），
// 图形全部是 ESF 自己的龙珠体系，不使用任何官方素材。
// props 与旧版一致（tier / stars / size / className），可直接替换旧的 RankMedal。

const ORB = { cx: 60, cy: 56, r: 14.5 };
const RIM = { cx: 60, cy: 36, rx: 29, ry: 6 };

const BOWL = 'M31 36 C31 52 38 67 52 72.5 Q60 75.5 68 72.5 C82 67 89 52 89 36 Z';
const STEM = 'M54.5 73 L65.5 73 L62.5 87 L57.5 87 Z';
const BAND = 'M31.3 37 Q60 45 88.7 37 L88.2 42 Q60 50 31.8 42 Z';
const CROWN = 'M43 29 L46 17 L53.5 24 L60 12 L66.5 24 L74 17 L77 29 Z';

// 底座台阶：1 = 素台，2 = 双阶，3 = 三阶 + 铭牌
const BASES = {
  1: ['M43 87 H77 L81 103 H39 Z'],
  2: ['M46 87 H74 L76 93 H44 Z', 'M40 93 H80 L83 103 H37 Z'],
  3: ['M47 87 H73 L75 92 H45 Z', 'M42 92 H78 L80 98 H40 Z', 'M37 98 H83 L86 105 H34 Z'],
};

// 双耳：环耳 / 卷耳 / 羽翼 / 晶刃
const HANDLES = {
  ring: { stroke: 4, paths: ['M33 42 C19 39 18 59 35 61'] },
  scroll: { stroke: 4.6, paths: ['M32 40 C9 33 7 67 36 64', 'M24 45 C16 49 17 60 27 60'] },
  wing: {
    fill: true,
    paths: [
      'M34 46 C26 36 16 30 5 29 C9 35 14 40 22 47 Z',
      'M34 52 C26 46 16 44 7 45 C11 50 17 54 25 56 Z',
      'M34 58 C28 56 20 56 13 59 C17 62 23 64 30 63 Z',
    ],
  },
  crystal: { fill: true, paths: ['M33 41 L13 28 L21 45 L5 44 L22 55 L11 64 L34 60 Z'] },
};

// 火焰：外焰 + 白芯，中心焰带一个侧舌，避免和冠冕混淆
const FLAMES = {
  c: 'M60 2 C66 10 71 18 70 27 C69.4 34 65.5 40 60 41 C54.5 40 50.6 34 50 27 C49.4 21 52 16 54 12 C54.6 15 56 17 57.6 18 C56.6 12 57.6 6 60 2 Z',
  cc: 'M60 17 C64 23 66 28 65.4 33 C64.8 37 62.4 39.5 60 39.8 C57.6 39.5 55.2 37 54.6 33 C54 28 57 23 60 17 Z',
  l: 'M36 13 C41 20 45 26 44.5 33 C44 38 41 41 37.5 41.5 C34 41 31 37.5 30.6 33 C30.2 28 32.5 24 34 20 C34.5 22.5 35.5 24 36.8 24.8 C36 21 35.6 17 36 13 Z',
  lc: 'M37 26 C40 30 41.5 33.5 41 36.5 C40.6 38.8 39 40 37.5 40 C36 40 34.5 38.8 34.2 36.5 C33.9 33.5 35.5 30 37 26 Z',
};

const SHARDS = [
  'M9 22 L15 14 L18 23 Z',
  'M111 22 L105 14 L102 23 Z',
  'M5 72 L12 67 L12 76 Z',
  'M115 72 L108 67 L108 76 Z',
  'M20 9 L26 5 L27 13 Z',
  'M100 9 L94 5 L93 13 Z',
  'M23 105 L29 100 L30 108 Z',
  'M97 105 L91 100 L90 108 Z',
];
const SPARKS = [[13, 24, 4], [107, 24, 4], [9, 86, 3.2], [111, 86, 3.2]];
const GEMS = {
  3: [[48, 42.9], [60, 43.5], [72, 42.9]],
  5: [[42, 41.9], [51, 43.1], [60, 43.5], [69, 43.1], [78, 41.9]],
};

// 段位装饰层：越高的段位，外饰越多（耳 → 台阶 → 腰带 → 光环 → 火焰 → 冠冕 → 碎晶）
const DECOR = [
  { handle: null, base: 1, band: false, gems: 0, ring: 0, flame: 0, crown: false, sparks: false, shards: false, glow: 0.22 },
  { handle: 'ring', base: 1, band: false, gems: 0, ring: 0, flame: 0, crown: false, sparks: false, shards: false, glow: 0.26 },
  { handle: 'ring', base: 2, band: true, gems: 0, ring: 0, flame: 0, crown: false, sparks: false, shards: false, glow: 0.3 },
  { handle: 'scroll', base: 2, band: true, gems: 0, ring: 0, flame: 0, crown: false, sparks: false, shards: false, glow: 0.34 },
  { handle: 'scroll', base: 2, band: true, gems: 0, ring: 1, flame: 0, crown: false, sparks: false, shards: false, glow: 0.38 },
  { handle: 'wing', base: 2, band: true, gems: 0, ring: 1, flame: 0, crown: false, sparks: false, shards: false, glow: 0.42 },
  { handle: 'wing', base: 3, band: true, gems: 3, ring: 1, flame: 3, crown: false, sparks: false, shards: false, glow: 0.48 },
  { handle: 'crystal', base: 3, band: true, gems: 3, ring: 1, flame: 0, crown: true, sparks: false, shards: false, glow: 0.52 },
  { handle: 'crystal', base: 3, band: true, gems: 5, ring: 2, flame: 2, crown: true, crownBig: false, sparks: true, shards: false, glow: 0.56 },
  { handle: 'crystal', base: 3, band: true, gems: 5, ring: 2, flame: 2, crown: true, crownBig: true, sparks: true, shards: true, glow: 0.64 },
];

// 龙珠内的星位（1-5 星），以宝珠中心 (60,56) 为准
const STAR_LAYOUT = {
  1: [[60, 56, 4.4]],
  2: [[54.2, 53.6, 3.6], [65.8, 58.8, 3.6]],
  3: [[60, 50.2, 3.4], [53.6, 60.4, 3.4], [66.4, 60.4, 3.4]],
  4: [[54.2, 52.2, 3.2], [65.8, 52.2, 3.2], [54.2, 60.6, 3.2], [65.8, 60.6, 3.2]],
  5: [[60, 49.4, 3], [52.6, 55.6, 3], [67.4, 55.6, 3], [55.4, 63.2, 3], [64.6, 63.2, 3]],
};

function starPoints(cx, cy, r) {
  const pts = [];
  for (let i = 0; i < 10; i += 1) {
    const radius = i % 2 === 0 ? r : r * 0.44;
    const angle = (Math.PI / 5) * i - Math.PI / 2;
    pts.push(`${(cx + Math.cos(angle) * radius).toFixed(2)},${(cy + Math.sin(angle) * radius).toFixed(2)}`);
  }
  return pts.join(' ');
}

function sparkPath(x, y, r) {
  const k = r * 0.3;
  return `M${x} ${y - r} L${x + k} ${y - k} L${x + r} ${y} L${x + k} ${y + k} L${x} ${y + r} L${x - k} ${y + k} L${x - r} ${y} L${x - k} ${y - k} Z`;
}

function hexToRgb(hex) {
  const raw = String(hex || '#888888').replace('#', '');
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw;
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mix(hex, target, amount) {
  const a = hexToRgb(hex);
  const b = hexToRgb(target);
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * amount));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

export default function RankMedal({ tier = 0, stars = 1, size = 96, className = '' }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const index = Math.max(0, Math.min(RANK_TIERS.length - 1, Number(tier) || 0));
  const meta = RANK_TIERS[index];
  const safeStars = Math.max(1, Math.min(5, Number(stars) || 1));
  const layout = STAR_LAYOUT[safeStars] || STAR_LAYOUT[1];
  const decor = DECOR[index] || DECOR[0];
  const handle = decor.handle ? HANDLES[decor.handle] : null;
  const basePaths = BASES[decor.base] || BASES[1];
  const gems = GEMS[decor.gems] || [];
  const id = (name) => `${uid}-${name}`;

  const renderHandle = (key) => handle.paths.map((d, i) => (
    handle.fill ? (
      <path
        key={`${key}-${i}`}
        className="rt-handle"
        d={d}
        fill={`url(#${id('metal')})`}
        stroke="rgba(255,255,255,0.42)"
        strokeWidth="0.9"
        strokeLinejoin="round"
      />
    ) : (
      <path
        key={`${key}-${i}`}
        className="rt-handle"
        d={d}
        fill="none"
        stroke={`url(#${id('metal')})`}
        strokeWidth={handle.stroke}
        strokeLinecap="round"
      />
    )
  ));

  return (
    <svg
      className={`rank-medal ${className}`.trim()}
      width={size}
      height={size}
      viewBox="0 0 120 120"
      role="img"
      aria-label={`${meta.name} ${safeStars} 星`}
    >
      <defs>
        <linearGradient id={id('metal')} x1="0" y1="0" x2="0.45" y2="1">
          <stop offset="0%" stopColor={meta.metal[0]} />
          <stop offset="52%" stopColor={meta.metal[1]} />
          <stop offset="100%" stopColor={meta.metal[0]} stopOpacity="0.86" />
        </linearGradient>
        <linearGradient id={id('deep')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={meta.metal[1]} />
          <stop offset="100%" stopColor={mix(meta.metal[1], '#000000', 0.45)} />
        </linearGradient>
        <linearGradient id={id('mouth')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={mix(meta.metal[1], '#000000', 0.74)} />
          <stop offset="100%" stopColor={mix(meta.color, '#000000', 0.58)} />
        </linearGradient>
        <radialGradient id={id('aura')}>
          <stop offset="0%" stopColor={meta.color} stopOpacity={decor.glow} />
          <stop offset="62%" stopColor={meta.color} stopOpacity={decor.glow * 0.32} />
          <stop offset="100%" stopColor={meta.color} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={id('flame')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fffbe8" stopOpacity="0.95" />
          <stop offset="45%" stopColor={meta.color} stopOpacity="0.9" />
          <stop offset="100%" stopColor={meta.color} stopOpacity="0.18" />
        </linearGradient>
        <radialGradient id={id('orb')} cx="0.36" cy="0.3" r="0.85">
          <stop offset="0%" stopColor="#fff6c9" />
          <stop offset="45%" stopColor="#ffc447" />
          <stop offset="100%" stopColor="#e2680f" />
        </radialGradient>
        <clipPath id={id('orbclip')}>
          <circle cx={ORB.cx} cy={ORB.cy} r={ORB.r} />
        </clipPath>
        <clipPath id={id('bowlclip')}>
          <path d={BOWL} />
        </clipPath>
      </defs>

      <g className="rt-root">
        <circle className="rt-aura" cx="60" cy="58" r="52" fill={`url(#${id('aura')})`} />

        {decor.ring >= 1 && (
          <circle
            className="rt-ring"
            cx="60"
            cy="58"
            r="45"
            fill="none"
            stroke={meta.color}
            strokeOpacity="0.5"
            strokeWidth="1.4"
            strokeDasharray="5 17"
          />
        )}
        {decor.ring >= 2 && (
          <g className="rt-ring2">
            <circle cx="60" cy="58" r="53" fill="none" stroke={meta.color} strokeOpacity="0.4" strokeWidth="1" strokeDasharray="2 7" />
            {[[60, 5], [113, 58], [60, 111], [7, 58]].map(([x, y]) => (
              <rect
                key={`${x}-${y}`}
                x={x - 2.4}
                y={y - 2.4}
                width="4.8"
                height="4.8"
                transform={`rotate(45 ${x} ${y})`}
                fill={meta.color}
                opacity="0.85"
              />
            ))}
          </g>
        )}

        {decor.flame >= 3 && (
          <g className="rt-flame">
            <path d={FLAMES.c} fill={`url(#${id('flame')})`} />
            <path d={FLAMES.cc} fill="#ffffff" opacity="0.42" />
          </g>
        )}
        {decor.flame >= 2 && (
          <g className="rt-flame" style={{ animationDelay: '0.35s' }}>
            <path d={FLAMES.l} fill={`url(#${id('flame')})`} />
            <path d={FLAMES.lc} fill="#ffffff" opacity="0.42" />
          </g>
        )}
        {decor.flame >= 2 && (
          <g transform="translate(120 0) scale(-1 1)">
            <g className="rt-flame" style={{ animationDelay: '0.7s' }}>
              <path d={FLAMES.l} fill={`url(#${id('flame')})`} />
              <path d={FLAMES.lc} fill="#ffffff" opacity="0.42" />
            </g>
          </g>
        )}

        {decor.shards && SHARDS.map((d, i) => (
          <path
            key={i}
            className="rt-shard"
            d={d}
            fill={meta.metal[0]}
            stroke={meta.color}
            strokeWidth="0.8"
            style={{ animationDelay: `${i * 0.35}s` }}
          />
        ))}

        {handle && renderHandle('l')}
        {handle && <g transform="translate(120 0) scale(-1 1)">{renderHandle('r')}</g>}

        {basePaths.map((d, i) => (
          <path
            key={i}
            className="rt-base"
            d={d}
            fill={`url(#${id('deep')})`}
            stroke="rgba(255,255,255,0.22)"
            strokeWidth="0.8"
            strokeLinejoin="round"
          />
        ))}
        {decor.base >= 3 && <rect className="rt-plaque" x="49" y="93.4" width="22" height="3.4" rx="1.7" fill={meta.color} opacity="0.9" />}

        <path className="rt-stem" d={STEM} fill={`url(#${id('deep')})`} />
        <ellipse className="rt-knop" cx="60" cy="79.5" rx="7.5" ry="2.8" fill={`url(#${id('metal')})`} stroke="rgba(255,255,255,0.35)" strokeWidth="0.7" />

        <path className="rt-bowl" d={BOWL} fill={`url(#${id('metal')})`} stroke="rgba(255,255,255,0.45)" strokeWidth="1.1" strokeLinejoin="round" />
        <path d="M82 42 C83 54 78 65 71 70 C75 63 77 53 76 42 Z" fill="#000000" opacity="0.2" />
        <path d="M38 42 C37 54 42 65 49 70 C45 63 43 53 44 42 Z" fill="#ffffff" opacity="0.34" />
        {decor.band && <path className="rt-band" d={BAND} fill={meta.color} opacity="0.92" />}

        <ellipse
          className="rt-rim"
          cx={RIM.cx}
          cy={RIM.cy}
          rx={RIM.rx}
          ry={RIM.ry}
          fill={`url(#${id('mouth')})`}
          stroke={meta.metal[0]}
          strokeWidth="1.3"
        />
        <path d="M34 34.4 Q60 27.6 86 34.4" fill="none" stroke="#ffffff" strokeOpacity="0.35" strokeWidth="0.9" />

        <g className="rt-orb">
          <circle cx={ORB.cx} cy={ORB.cy} r={ORB.r + 2} fill="#0a0d14" opacity="0.55" />
          <circle cx={ORB.cx} cy={ORB.cy} r={ORB.r + 1.2} fill="none" stroke={meta.metal[0]} strokeWidth="1.3" />
          <circle cx={ORB.cx} cy={ORB.cy} r={ORB.r} fill={`url(#${id('orb')})`} />
          <ellipse cx="54.6" cy="50.4" rx="5.2" ry="3.2" fill="#fffbe6" opacity="0.6" transform="rotate(-28 54.6 50.4)" />
          {layout.map(([cx, cy, r], i) => (
            <polygon
              key={i}
              className="rt-star"
              points={starPoints(cx, cy, r)}
              fill="#8a3103"
              style={{ animationDelay: `${i * 0.28}s` }}
            />
          ))}
          <g clipPath={`url(#${id('orbclip')})`}>
            <g transform="rotate(24 60 56)">
              <rect className="rt-shine" x="30" y="34" width="12" height="44" fill="#ffffff" fillOpacity="0.34" />
            </g>
          </g>
        </g>

        <g clipPath={`url(#${id('bowlclip')})`}>
          <g transform="rotate(20 60 56)">
            <rect className="rt-sweep" x="52" y="14" width="16" height="84" fill="#ffffff" fillOpacity="0.2" />
          </g>
        </g>

        {decor.crown && (
          <g transform={decor.crownBig ? 'translate(60 29) scale(1.22) translate(-60 -29)' : undefined}>
            <g className="rt-crown">
              <path d={CROWN} fill={`url(#${id('metal')})`} stroke="rgba(255,255,255,0.55)" strokeWidth="0.9" strokeLinejoin="round" />
              <circle cx="60" cy="21.5" r="1.9" fill={meta.color} />
              <circle cx="51.5" cy="24.5" r="1.4" fill={meta.color} />
              <circle cx="68.5" cy="24.5" r="1.4" fill={meta.color} />
            </g>
          </g>
        )}

        {gems.map(([x, y], i) => (
          <rect
            key={i}
            className="rt-gem"
            x={x - 1.9}
            y={y - 1.9}
            width="3.8"
            height="3.8"
            transform={`rotate(45 ${x} ${y})`}
            fill={meta.metal[0]}
            stroke={meta.color}
            strokeWidth="0.7"
            style={{ animationDelay: `${i * 0.3}s` }}
          />
        ))}

        {decor.sparks && SPARKS.map(([x, y, r], i) => (
          <path
            key={i}
            className="rt-spark"
            d={sparkPath(x, y, r)}
            fill={meta.metal[0]}
            style={{ animationDelay: `${i * 0.5}s` }}
          />
        ))}
      </g>
    </svg>
  );
}
