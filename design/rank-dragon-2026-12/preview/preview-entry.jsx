import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import RankMedal from '../RankMedal.jsx';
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
    <div className={'pv' + (staticMotion ? ' is-static-motion' : '')}>
      <header className="pv-head">
        <div>
          <p className="pv-eyebrow">ESF · 天梯段位 · 实时 3D</p>
          <h1>天梯段位徽章 · 立体勋章</h1>
          <p className="pv-sub">
            实时 WebGL 渲染的金属勋章，props 与旧版 RankMedal 一致（tier / stars / size / className）。
            正面是段位人物立绘，边框取 rankLadder 里的 metal / color，底部 5 颗立体星对应当前段位内星数。
            平时左右摆动，鼠标悬停转一整圈；第 5 / 7 / 9 段用原创形象（官方角色被图像模型的安全过滤器拒绝）。
          </p>
        </div>
        <button type="button" className="pv-toggle" onClick={() => setStaticMotion((v) => !v)}>
          {staticMotion ? '动效：已关' : '动效：开'}
        </button>
      </header>

      <section className="pv-section">
        <h2>十段总览 · 148px · 5 星</h2>
        <div className="pv-grid">
          {RANK_TIERS.map((t, i) => (
            <figure key={t.key} className="pv-card">
              <RankMedal tier={i} stars={5} size={148} />
              <figcaption>
                <span className="pv-dot" style={{ background: t.color }} />
                <b>{t.name}</b>
                <small>{t.floor} 分起</small>
              </figcaption>
            </figure>
          ))}
        </div>
      </section>

      <section className="pv-section">
        <h2>细节放大 · 280px · 5 星</h2>
        <div className="pv-detail">
          {[0, 2, 6, 9].map((i) => (
            <figure key={RANK_TIERS[i].key} className="pv-card">
              <RankMedal tier={i} stars={5} size={280} />
              <figcaption>
                <span className="pv-dot" style={{ background: RANK_TIERS[i].color }} />
                <b>{RANK_TIERS[i].name}</b>
                <small>第 {i + 1} 段</small>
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
                <div key={t.key} className="pv-size-item">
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
            <span className="pv-size-label">{RANK_TIERS[tierIndex].name}</span>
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
        <h2>启动器语境（深色界面 · 同一枚勋章）</h2>
        <div className="pv-dark app-root">
          <div className="pv-dark-grid">
            {RANK_TIERS.map((t, i) => (
              <div key={t.key} className="pv-dark-item">
                <RankMedal tier={i} stars={3} size={96} />
                <b>{t.name}</b>
              </div>
            ))}
          </div>
          <div className="rank-tip-card">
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
                  {next ? tier.floor + ' 分起 · 升到 ' + next.name + ' 需要 ' + (next.floor - tier.floor) + ' 分' : tier.floor + ' 分起 · 已是最高的段位'}
                </small>
              </div>
            </div>
            <div className="rank-tip-rows">
              {RANK_TIERS.map((t, i) => (
                <button
                  key={t.key}
                  type="button"
                  className={'rank-tip-row' + (i === focus ? ' is-hover' : '')}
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
        </div>
      </section>

      <footer className="pv-foot">
        <span>ESF 平台 · 天梯段位徽章候选稿（实时 3D）</span>
        <span>立绘由图像模型生成，勋章本体为 WebGL 实时渲染</span>
      </footer>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
