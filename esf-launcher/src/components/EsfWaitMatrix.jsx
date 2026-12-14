import { useMemo } from 'react';
import { AiImageGeneration } from './leibox/ai-generating/AiImageGeneration';
import useReducedMotion from '../lib/useReducedMotion';

const VARIANTS = {
  micro: { cols: 4, rows: 4, pitch: 5.5, dot: 3 },
  card: { cols: 6, rows: 6, pitch: 10, dot: 5.5 },
};

export default function EsfWaitMatrix({ variant = 'card', label = '正在等待', className = '' }) {
  const reduced = useReducedMotion();

  const cfg = VARIANTS[variant] || VARIANTS.card;
  const options = useMemo(
    () => ({ cols: cfg.cols, rows: cfg.rows, pitch: cfg.pitch, dot: cfg.dot, reducedMotion: reduced }),
    [cfg, reduced],
  );

  return (
    <span className={`esf-wait esf-wait--${variant}${className ? ` ${className}` : ''}`} data-esf-wait={variant}>
      <AiImageGeneration options={options} className="esf-wait__surface" />
      <span className="esf-wait__label">{label}</span>
    </span>
  );
}
