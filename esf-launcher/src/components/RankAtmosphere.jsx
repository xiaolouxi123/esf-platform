import { useMemo } from 'react';

// 固定种子：每次渲染的粒子位置一致，避免重渲染时全场跳位。
function rnd(i, salt = 0) {
  const v = Math.sin((i + 1) * 127.1 + salt * 311.7) * 43758.5453;
  return v - Math.floor(v);
}

function buildDots(shape) {
  const out = [];
  if (shape === 'ring') {
    for (let i = 0; i < 18; i += 1) {
      const a = (i / 18) * Math.PI * 2;
      out.push({ x: 50 + Math.cos(a) * 37, y: 50 + Math.sin(a) * 21, size: i % 5 === 0 ? 4 : 2.4, delay: -i * 0.62, dur: 2.4 + rnd(i, 2) * 2.2 });
    }
  } else if (shape === 'flame') {
    for (let i = 0; i < 22; i += 1) {
      const y = 54 + rnd(i, 1) * 38;
      out.push({ x: 50 + (rnd(i, 2) - 0.5) * (22 + (100 - y) * 0.32), y, size: 2 + rnd(i, 3) * 2.6, delay: -rnd(i, 4) * 3.4, dur: 1.9 + rnd(i, 5) * 1.9, dx: (rnd(i, 6) - 0.5) * 22, dy: -(36 + rnd(i, 7) * 46) });
    }
  } else if (shape === 'ripple') {
    for (let ring = 0; ring < 3; ring += 1) {
      for (let i = 0; i < 8; i += 1) {
        const a = (i / 8) * Math.PI * 2 + ring * 0.26;
        const r = 17 + ring * 12;
        out.push({ x: 50 + Math.cos(a) * r, y: 50 + Math.sin(a) * r * 0.68, size: 2.3 + ring * 0.4, delay: -ring * 0.9 - (i / 8) * 0.35, dur: 2.9 + ring * 0.3 });
      }
    }
  } else if (shape === 'helix') {
    for (let i = 0; i < 20; i += 1) {
      const strand = i % 2 ? -1 : 1;
      const k = Math.floor(i / 2);
      const a = (k / 10) * Math.PI * 1.8;
      out.push({ x: 50 + Math.sin(a) * 29 * strand, y: 20 + k * 6.6, size: 2.2 + (k % 3) * 0.7, delay: -rnd(i, 1) * 4.1, dur: 3.4 + rnd(i, 2) * 1.7, dy: -30 });
    }
  } else if (shape === 'bolt') {
    for (let i = 0; i < 20; i += 1) {
      const a = rnd(i, 1) * Math.PI * 2;
      const r = 24 + rnd(i, 2) * 23;
      out.push({ x: 50 + Math.cos(a) * r, y: 50 + Math.sin(a) * r * 0.78, size: i % 3 === 0 ? 2 : 3.4, delay: -rnd(i, 3) * 3.2, dur: 1.4 + rnd(i, 4) * 1.6, rot: rnd(i, 5) * 180 - 90 });
    }
  } else if (shape === 'star') {
    for (let i = 0; i < 20; i += 1) {
      const a = -Math.PI / 2 + (i / 10) * Math.PI * 2;
      const r = i % 2 === 0 ? 42 : 25;
      out.push({ x: 50 + Math.cos(a) * r, y: 50 + Math.sin(a) * r, size: i % 2 === 0 ? 5 : 3, delay: -rnd(i, 1) * 3.5, dur: 1.8 + rnd(i, 2) * 2.4 });
    }
  } else if (shape === 'constellation') {
    for (let i = 0; i < 24; i += 1) {
      out.push({ x: 12 + rnd(i, 1) * 76, y: 8 + rnd(i, 2) * 84, size: i % 4 === 0 ? 4.6 : 1.8 + rnd(i, 3) * 2, delay: -rnd(i, 4) * 4.7, dur: 2.2 + rnd(i, 5) * 3.1 });
    }
  } else if (shape === 'vortex') {
    for (let i = 0; i < 26; i += 1) {
      const a = i * 0.56 + (i % 4) * 0.28;
      const r = 13 + (i % 9) * 3.6;
      out.push({ x: 50 + Math.cos(a) * r, y: 50 + Math.sin(a) * r * 0.8, size: 2 + (i % 4) * 0.8, delay: -rnd(i, 1) * 3.2, dur: 1.8 + rnd(i, 2) * 1.8 });
    }
  } else {
    for (let i = 0; i < 20; i += 1) {
      out.push({ x: 14 + rnd(i, 1) * 72, y: 24 + rnd(i, 2) * 66, size: 1.8 + rnd(i, 3) * 2.7, delay: -rnd(i, 4) * 7, dur: 4.6 + rnd(i, 5) * 4.4, dx: (rnd(i, 6) - 0.5) * 20, dy: -(10 + rnd(i, 7) * 24) });
    }
  }
  return out;
}

/**
 * 段位专属的常驻粒子层。每个段位只挂一种形态：微尘、拳风环、赤焰、水纹、
 * 双螺旋、金色电光、神辉星轨、星图、吞噬旋涡。
 */
export default function RankAtmosphere({ shape = 'dust', className = '' }) {
  const dots = useMemo(() => buildDots(shape), [shape]);
  return (
    <span className={`rk-atmos rk-atmos--${shape}${className ? ' ' + className : ''}`} aria-hidden="true">
      {dots.map((p, i) => (
        <i
          key={i}
          style={{
            left: p.x + '%', top: p.y + '%', width: p.size + 'px', height: p.size + 'px',
            '--rk-delay': p.delay.toFixed(2) + 's',
            '--rk-dur': (p.dur || 3).toFixed(2) + 's',
            ...(p.dx !== undefined ? { '--rk-dx': p.dx.toFixed(1) + 'px', '--rk-dy': p.dy.toFixed(1) + 'px' } : {}),
            ...(p.rot !== undefined ? { '--rk-rot': p.rot.toFixed(1) + 'deg' } : {}),
          }}
        />
      ))}
    </span>
  );
}
