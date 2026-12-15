import { useState } from 'react';
import Icon from './Icon';
import arenaStandoff from '../assets/techniques/arena-standoff.webp';
import arenaImpact from '../assets/techniques/arena-impact.webp';
import arenaClose from '../assets/techniques/arena-close.webp';

const SHOTS = {
  standoff: { src: arenaStandoff, alt: 'ESF 对局中角色在中距离蓄势的画面' },
  impact: { src: arenaImpact, alt: 'ESF 对局中气功爆发的瞬间' },
  close: { src: arenaClose, alt: 'ESF 交战场面的近景' },
};

/**
 * 格斗技巧图鉴 · 视觉样稿。
 * 这里先用四条可切换的招式验证版式：左图右文、图集切换、视频外链。
 * 正式收录后，可由后台把 SHOTS / TECHNIQUES 换成真实内容。
 */
const TECHNIQUES = [
  {
    id: 'ki-barrage', no: '01', name: '气弹压制', category: '气功', level: '入门',
    lead: '不要追着人打。先用短点射，封住他会去的位置。',
    videoQuery: 'ESF 气功 技巧',
    gallery: [
      { ...SHOTS.standoff, focus: '50% 55%', label: '起手', caption: '中距离对峙：先看脚步，不要急着交气。' },
      { ...SHOTS.impact, focus: '50% 52%', label: '压落点', caption: '压住落点：让气弹封住闪避方向，而不是追着人打。' },
      { ...SHOTS.close, focus: '50% 50%', label: '收招', caption: '打完就换位：别停在原地等下一轮反击。' },
    ],
    steps: [
      { title: '等一步', text: '保持中距离，等对手先起步；不要在远处盲目倾泻。' },
      { title: '压落点', text: '短点射对准闪避后的落脚点，逼他继续交位移。' },
      { title: '收节奏', text: '点射一停就换位，把下一手的主动权握在手里。' },
    ],
    cue: '封住走位，比追着命中更重要。',
  },
  {
    id: 'instant-step', no: '02', name: '瞬移抢位', category: '步法', level: '进阶',
    lead: '瞬移不是逃跑。是把自己放到更舒服的出手位置。',
    videoQuery: 'ESF 瞬移 走位',
    gallery: [
      { ...SHOTS.impact, focus: '45% 55%', label: '看时机', caption: '不要在他准备好时正面穿过去。' },
      { ...SHOTS.standoff, focus: '58% 60%', label: '落侧后', caption: '落到侧后方，让下一次出手已经在射程里。' },
      { ...SHOTS.close, focus: '60% 45%', label: '稳视角', caption: '落地先稳镜头，再决定追打还是拉开。' },
    ],
    steps: [
      { title: '等空档', text: '对手出招后的空档，才值得交一次瞬移。' },
      { title: '落侧后', text: '落到侧后方，不在正面穿过他的蓄力方向。' },
      { title: '先稳视角', text: '落地先稳住镜头，再决定追打还是拉开。' },
    ],
    cue: '慢半拍，反而更快。',
  },
  {
    id: 'charged-finisher', no: '03', name: '蓄力重击', category: '爆发', level: '高阶',
    lead: '最重的一击，留给对手停下来的那一瞬。',
    videoQuery: 'ESF 蓄力 重击',
    gallery: [
      { ...SHOTS.standoff, focus: '50% 62%', label: '逼停', caption: '先用手短招或走位逼他停住，别原地硬蓄。' },
      { ...SHOTS.close, focus: '48% 42%', label: '读蓄力', caption: '看清对手还有没有位移；没有退路时再放手。' },
      { ...SHOTS.impact, focus: '50% 42%', label: '留余量', caption: '出手前先想好空了怎么收，不要把所有气一次交完。' },
    ],
    steps: [
      { title: '先逼停', text: '先用手短招或走位逼他停住，别原地硬蓄。' },
      { title: '读蓄力', text: '看清对手是否还有位移；没有退路时再放手。' },
      { title: '留余量', text: '出手前先想好空了怎么收，不要把所有气一次交完。' },
    ],
    cue: '蓄力不是勇气，是读秒。',
  },
  {
    id: 'guard-counter', no: '04', name: '格挡反击', category: '防守', level: '入门',
    lead: '先让第一下打空，再把回合的节奏还给他。',
    videoQuery: 'ESF 格挡 反击',
    gallery: [
      { ...SHOTS.close, focus: '50% 55%', label: '看清起手', caption: '先等对方的第一下，不抢着对攻。' },
      { ...SHOTS.impact, focus: '55% 55%', label: '最短回敬', caption: '挡住或闪开后，立刻用最短的招式反击。' },
      { ...SHOTS.standoff, focus: '52% 52%', label: '退半步', caption: '反击命中后侧移半步，不给他换招的机会。' },
    ],
    steps: [
      { title: '看清起手', text: '先等对方的第一下，不抢着对攻。' },
      { title: '最短回敬', text: '挡住或闪开后，立刻用最短的招式反击。' },
      { title: '退半步', text: '反击命中后侧移半步，不给他换招的机会。' },
    ],
    cue: '守住一拍，才轮到你说话。',
  },
];

function openVideo(event, query) {
  event.preventDefault();
  const url = 'https://search.bilibili.com/all?keyword=' + encodeURIComponent(query);
  const open = window.electronAPI?.shell?.openExternal;
  if (open) open(url).catch(() => {});
  else window.open(url, '_blank', 'noopener,noreferrer');
}

export default function TechniqueAtlas({ viewTabs = [], onSwitchView }) {
  const [activeId, setActiveId] = useState(TECHNIQUES[0].id);
  const [shotIndex, setShotIndex] = useState(0);
  const active = TECHNIQUES.find((item) => item.id === activeId) || TECHNIQUES[0];
  const shot = active.gallery[shotIndex] || active.gallery[0];
  const chooseTechnique = (id) => { setActiveId(id); setShotIndex(0); };
  const stepShot = (delta) => setShotIndex((index) => (index + delta + active.gallery.length) % active.gallery.length);
  const onGalleryKeyDown = (event) => {
    if (event.key === 'ArrowLeft') { event.preventDefault(); stepShot(-1); }
    if (event.key === 'ArrowRight') { event.preventDefault(); stepShot(1); }
  };

  return (
    <div className="assets-page assets-v2 assets-v2--techniques">
      <div className="asset-viewbar tech-viewbar">
        <div className="asset-viewtabs" role="tablist" aria-label="资源视图">
          {viewTabs.map((item) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={item.value === 'techniques'}
              className={'asset-viewtab' + (item.value === 'techniques' ? ' is-active' : '')}
              onClick={() => onSwitchView(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <span className="tech-viewbar__note">FIGHTING ARTS · 招式图鉴</span>
      </div>

      <header className="tech-hero">
        <div>
          <p className="tech-hero__eyebrow"><span className="tech-hero__seal" aria-hidden="true"><Icon name="swords" size={15} /></span>TECHNIQUE ATLAS · 格斗技巧</p>
          <h1 className="tech-hero__title">格斗技巧</h1>
          <p className="tech-hero__lead">看图拆动作，读文抓时机，点开视频看整套演示。</p>
        </div>
        <div className="tech-hero__count">
          <span>已收录</span>
          <b>{String(TECHNIQUES.length).padStart(2, '0')}</b>
          <span>式</span>
          <small>图文样稿 · 持续更新</small>
        </div>
      </header>

      <div className="tech-index" role="tablist" aria-label="招式目录">
        {TECHNIQUES.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={item.id === active.id}
            aria-controls="tech-showcase"
            className={'tech-index__item' + (item.id === active.id ? ' is-active' : '')}
            onClick={() => chooseTechnique(item.id)}
          >
            <span className="tech-index__no">{item.no}</span>
            <span className="tech-index__name">{item.name}</span>
            <span className="tech-index__meta">{item.category} · {item.level}</span>
          </button>
        ))}
      </div>

      <article className="tech-showcase" id="tech-showcase" aria-live="polite">
        <section className="tech-gallery" role="group" aria-roledescription="图集" aria-label={active.name + ' 图集'} tabIndex={0} onKeyDown={onGalleryKeyDown}>
          <div className="tech-gallery__frame">
            <img key={active.id + '-' + shotIndex} className="tech-gallery__img" src={shot.src} alt={shot.alt} style={{ objectPosition: shot.focus }} />
            <div className="tech-gallery__shade" aria-hidden="true" />
            <div className="tech-gallery__topline">
              <span className="tech-gallery__kind">{active.category} · {active.level}</span>
              <span className="tech-gallery__count">图集 {String(shotIndex + 1).padStart(2, '0')} / {String(active.gallery.length).padStart(2, '0')}</span>
            </div>
            <p className="tech-gallery__caption">{shot.caption}</p>
            <div className="tech-gallery__arrows">
              <button type="button" className="tech-gallery__arrow tech-gallery__arrow--prev" aria-label="上一张图" onClick={() => stepShot(-1)}><Icon name="chevronRight" size={15} /></button>
              <button type="button" className="tech-gallery__arrow" aria-label="下一张图" onClick={() => stepShot(1)}><Icon name="chevronRight" size={15} /></button>
            </div>
          </div>
          <div className="tech-gallery__thumbs" role="group" aria-label="图集缩略图">
            {active.gallery.map((item, index) => (
              <button
                key={item.label}
                type="button"
                className={'tech-thumb' + (index === shotIndex ? ' is-active' : '')}
                aria-label={'查看' + item.label}
                aria-pressed={index === shotIndex}
                onClick={() => setShotIndex(index)}
              >
                <img src={item.src} alt="" style={{ objectPosition: item.focus }} />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="tech-story" aria-label={active.name + ' 解说'}>
          <div className="tech-story__meta">
            <span className="tech-story__tag">{active.category}</span>
            <span className="tech-story__difficulty">难度 · {active.level}</span>
          </div>
          <h2 className="tech-story__title">{active.name}</h2>
          <p className="tech-story__lead">{active.lead}</p>
          <ol className="tech-steps">
            {active.steps.map((step, index) => (
              <li className="tech-step" key={step.title}>
                <span className="tech-step__no">0{index + 1}</span>
                <span className="tech-step__body"><b>{step.title}</b><span>{step.text}</span></span>
              </li>
            ))}
          </ol>
          <p className="tech-cue"><span className="tech-cue__label">要诀</span>{active.cue}</p>
          <div className="tech-story__actions">
            <a className="tech-video-link" href={'https://search.bilibili.com/all?keyword=' + encodeURIComponent(active.videoQuery)} onClick={(event) => openVideo(event, active.videoQuery)}>
              <span className="tech-video-link__play" aria-hidden="true"><Icon name="play" size={13} /></span>
              <span className="tech-video-link__copy"><b>看视频演示</b><small>打开哔哩哔哩，找相关实战示范</small></span>
              <Icon name="external" size={14} />
            </a>
          </div>
        </section>
      </article>

      <p className="tech-footnote">当前为首批视觉样稿：招式与解说用于版式展示，正式内容将持续收录与校对。</p>
    </div>
  );
}
