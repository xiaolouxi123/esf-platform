import { useMemo } from 'react';
import { ThinkingOrb } from './leibox/thinking-orb/ThinkingOrb';
import useReducedMotion from '../lib/useReducedMotion';

/** 匹配等待动画：LeiBox Thinking Orb（dissolve-ui，MIT）。
 * 180 个真实粒子点阵在 searching 状态扫成一圈等待雷达，鼠标靠近会短暂避让。
 * 设置里的「减少动效」会让粒子停在静止形态。 */
export default function EsfSearchOrb({ size = 92, className = '' }) {
  const reduced = useReducedMotion();
  const options = useMemo(() => ({
    state: 'searching',
    size,
    dots: 180,
    dotSize: Math.max(2.1, size * 0.025),
    color: '#ff9f43',
    interactive: true,
    reducedMotion: reduced,
    haptics: false,
  }), [size, reduced]);
  return (
    <span className={'esf-search-orb' + (className ? ' ' + className : '')} aria-hidden="true">
      <ThinkingOrb options={options} />
    </span>
  );
}
