import { useState } from 'react';
import Icon from './Icon';
import arenaStandoff from '../assets/techniques/arena-standoff.webp';
import arenaImpact from '../assets/techniques/arena-impact.webp';
import arenaClose from '../assets/techniques/arena-close.webp';
import heroDragon from '../assets/hero-dragon.webp';
import stageLobbyHero from '../assets/stage-lobby-hero.webp';

/**
 * 资源封面 / 分类兜底海报（2026-12-20 A+B 封面方向）。
 * - 有真实封面并加载成功：直接展示原图，不改动已有资源封面。
 * - 没有封面或加载失败：按地图 / 模型 / 声音 / 特效 / 其它渲染分类海报，
 *   底图只使用仓库内自带的 ESF 实机画面与品牌素材，不拉第三方图片。
 */
const ART = {
  map: { label: '地图', code: 'MAP', icon: 'map', photo: arenaStandoff },
  model: { label: '模型', code: 'MODEL', icon: 'user', photo: arenaClose },
  sound: { label: '声音', code: 'SOUND', icon: 'signal', photo: heroDragon },
  sprite: { label: '特效', code: 'SPRITE', icon: 'spark', photo: arenaImpact },
  other: { label: '其它', code: 'OTHER', icon: 'folder', photo: stageLobbyHero },
};

export default function AssetCover({ asset, src, alt, className = '', label = true }) {
  const coverKey = (asset?.id || '') + '|' + (src || '');
  const [failedKey, setFailedKey] = useState(null);
  const failed = failedKey === coverKey;
  const kind = ART[asset?.kind] ? asset.kind : 'other';
  const art = ART[kind];
  if (src && !failed) {
    return (
      <img
        className={('asset-cover-img' + (className ? ' ' + className : '')).trim()}
        src={src}
        alt={alt || ((asset?.name || '资源') + ' 封面')}
        loading="lazy"
        onError={() => setFailedKey(coverKey)}
      />
    );
  }
  return (
    <span
      className={('asset-poster asset-poster--' + kind + (className ? ' ' + className : '')).trim()}
      role="img"
      aria-label={alt || ((asset?.name || '资源') + ' · ' + art.label + '分类默认海报')}
    >
      <img className="asset-poster__photo" src={art.photo} alt="" aria-hidden="true" loading="lazy" />
      <span className="asset-poster__veil" aria-hidden="true" />
      <span className="asset-poster__grid" aria-hidden="true" />
      {kind === 'sound' ? (
        <span className="asset-poster__bars" aria-hidden="true"><i /><i /><i /><i /><i /></span>
      ) : null}
      <span className="asset-poster__seal" aria-hidden="true"><Icon name={art.icon} size={18} /></span>
      {label ? <span className="asset-poster__tag">{art.label}<em>{art.code}</em></span> : null}
      <span className="asset-poster__watermark" aria-hidden="true">ESF LIBRARY</span>
    </span>
  );
}
