import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import RankMedal from '../RankMedal.jsx';
import LegacyMedal from '../../../esf-launcher/src/components/RankMedal.jsx';
import { RANK_TIERS } from '../lib/rankLadder';
import '../rank-medal.css';
import './preview.css';

const SIZES = [148, 96, 88, 46, 32];

function App() {
  const [staticMotion, setStaticMotion] = useState(false);
  const [focus, setFocus] = useState(6);
  const tier = RANK_TIERS[focus];
  const next = RANK_TIERS[focus + 1] || null;

  return (
    <div className={`app-root pv${staticMotion ? ' is-static-motion' : ''}`}>
      <header className="pv-head">
        <div>
          <h1>ESF 天梯段位奖杯 · 候选稿</h1>
          <p>
            纯 SVG 组件，props 与旧版 RankMedal 完全一致（tier / stars / size / className），10 段 × 5 星。
            图形为 ESF 自有龙珠体系，只借参考作品的段位信息层级。
          </p>
        </div>
        <button type="button" className="pv-toggle" onClick={() => setStaticMotion((v) => !v)}>
          {staticMotion ? '动效：已关（is-static-motion）' : '动效：开'}
        </button>
      </header>

      <section className="pv-section">
        <h2>十段总览 · 148px · 5 星</h2>
        <div className="pv-grid">
          {RANK_TIERS.map((t, i) => (
            <figure key={t.key} className="pv-card">
              <RankMedal tier={i} stars={5} size={148} />
              <figcaption>
                <b style={{ color: t.color }}>{t.name}</b>
                <span>{t.floor} 分起</span>
              </figcaption>
            </figure>
          ))}
        </div>
      </section>

      <section className="pv-section">
        <h2>细节放大 · 280px · 5 星</h2>
        <div className="pv-detail">
          {[0, 5, 6, 9].map((i) => (
            <figure key={RANK_TIERS[i].key} className="pv-card">
              <RankMedal tier={i} stars={5} size={280} />
              <figcaption>
                <b style={{ color: RANK_TIERS[i].color }}>{RANK_TIERS[i].name}</b>
                <span>第 {i + 1} 段</span>
              </figcaption>
            </figure>
          ))}
        </div>
      </section>

      <section className="pv-section">
        <h2>实际使用尺寸（3 星）</h2>
        {SIZES.map((size) => (
          <div key={size} className="pv-size-row">
            <span className="pv-size-label">{size}px</span>
            <div className="pv-size-items">
              {RANK_TIERS.map((t, i) => (
                <div key={t.key} className={size === 46 ? 'rank-emblem' : 'pv-size-item'}>
                  <RankMedal tier={i} stars={3} size={size} />
                </div>
              ))}
            </div>
          </div>
        ))}
      </section>

      <section className="pv-section">
        <h2>星级 1–5 · 96px</h2>
        {[2, 9].map((tierIndex) => (
          <div key={tierIndex} className="pv-star-row">
            <span className="pv-size-label" style={{ color: RANK_TIERS[tierIndex].color }}>
              {RANK_TIERS[tierIndex].name}
            </span>
            {[1, 2, 3, 4, 5].map((s) => (
              <div key={s} className="pv-star-item">
                <RankMedal tier={tierIndex} stars={s} size={96} />
                <small>{s} 星</small>
              </div>
            ))}
          </div>
        ))}
      </section>

      <section className="pv-section">
        <h2>段位说明卡语境（RankTip 复刻，悬停右侧行切换）</h2>
        <div className="rank-tip-card pv-tip">
          <div className="rank-tip-head">
            <b>天梯段位</b>
            <span>{RANK_TIERS.length} 段 × 5 星 · 每 50 分一颗</span>
          </div>
          <div className="rank-tip-focus">
            <RankMedal tier={focus} stars={5} size={96} />
            <div className="rank-tip-focus-meta">
              <b style={{ color: tier.color }}>{tier.name}</b>
              <span className="rank-tip-stars">
                {[0, 1, 2, 3, 4].map((i) => <i key={i} className="is-on" />)}
              </span>
              <p>{tier.intro}</p>
              <small>
                {next
                  ? `${tier.floor} 分起 · 升到 ${next.name} 需要 ${next.floor - tier.floor} 分`
                  : `${tier.floor} 分起 · 已是最高的段位`}
              </small>
            </div>
          </div>
          <div className="rank-tip-rows">
            {RANK_TIERS.map((t, i) => (
              <button
                key={t.key}
                type="button"
                className={`rank-tip-row${i === focus ? ' is-hover' : ''}`}
                onMouseEnter={() => setFocus(i)}
                onClick={() => setFocus(i)}
              >
                <i style={{ background: t.color }} />
                <b>{t.name}</b>
                <small>{t.floor} 分</small>
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="pv-section">
        <h2>旧版对照 · 96px · 5 星</h2>
        <div className="pv-compare">
          {RANK_TIERS.map((t, i) => (
            <div key={t.key} className="pv-compare-item">
              <LegacyMedal tier={i} stars={5} size={96} />
              <RankMedal tier={i} stars={5} size={96} />
              <b style={{ color: t.color }}>{t.name}</b>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
