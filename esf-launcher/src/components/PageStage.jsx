/**
 * 页面舞台（设计系统 v2 · 02 §4）。
 *
 * 实景图从 hero 卡片提升成页面背景，hero 只留排版；
 * 位置/缩放按 02 的分配表逐页给，工具类页面用安静舞台（不配图）。
 */
const STAGE = {
  // 大厅的实景图回到 hero 卡片里（用户 m00835 拍板），页面舞台不再叠第二层
  lobby: { tone: 'quiet' },
  ranked: { art: 'dragon', tone: 'warm', pos: '84% 12%', scale: 1.16, bright: 0.55 },
  challenges: { art: 'login', tone: 'cool', pos: '28% 56%', scale: 1.12, bright: 1.15 },
  servers: { art: 'login', tone: 'cool', pos: '50% 100%', scale: 1.08, bright: 1.05 },
  assets: { art: 'dragon', tone: 'violet', pos: '8% 76%', scale: 1.3, bright: 0.8 },
  admin: { tone: 'quiet' },
  channel: { tone: 'quiet' },
  dm: { tone: 'quiet' },
  plugins: { tone: 'quiet' },
};

export default function PageStage({ page = 'lobby' }) {
  const stage = STAGE[page] || STAGE.lobby;
  if (!stage.art) return <div className={`page-stage page-stage--${stage.tone}`} aria-hidden="true" />;
  const style = {
    backgroundPosition: stage.pos,
    transform: `scale(${stage.scale})`,
    transformOrigin: stage.pos,
  };
  if (stage.bright) style['--stage-bright'] = stage.bright;
  return (
    <div className={`page-stage page-stage--${stage.tone}`} aria-hidden="true">
      <span className={`page-stage-art page-stage-art--${stage.art}`} style={style} />
      <span className="page-stage-mask" />
      <span className="page-stage-glow" />
    </div>
  );
}
