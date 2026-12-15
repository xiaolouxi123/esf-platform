import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from './Icon';
import Pager from './Pager';
import { Sheet } from './Overlay';
import AssetDetailExtras from './AssetDetailExtras';
import { formatBytes, formatNumber, formatRelative } from '../lib/format';

const KIND_LABEL = { map: '地图', model: '模型', sound: '声音', sprite: '特效', other: '其它' };
const KIND_FILTERS = [
  { value: '', label: '全部' }, { value: 'map', label: '地图' }, { value: 'model', label: '模型' },
  { value: 'sound', label: '声音' }, { value: 'sprite', label: '特效' }, { value: 'other', label: '其它' },
];
const SORT_OPTIONS = [{ value: 'recent', label: '最近更新' }, { value: 'downloads', label: '下载最多' }, { value: 'name', label: '名称' }];
const COVER_TONE = { map: '#3a5c7c', model: '#855127', sound: '#4d446f', sprite: '#71455c', other: '#455267' };

function assetStars(asset) {
  const value = Number(asset?.rating?.average) || Number(asset?.stars) || 0;
  return value ? value.toFixed(1) : null;
}

function ResourceCard({ asset, coverUrl, onOpen, installed }) {
  const label = KIND_LABEL[asset.kind] || '资源';
  const stars = assetStars(asset);
  return (
    <button type="button" className="res-card" onClick={() => onOpen(asset.id)} aria-label={asset.name + '，点击查看完整资源信息'}>
      <span className="res-card__cover" style={{ '--res-kind': COVER_TONE[asset.kind] || COVER_TONE.other }}>
        {asset.coverUrl ? <img src={coverUrl(asset.coverUrl)} alt={asset.name + ' 封面'} loading="lazy" /> : <span className="res-card__glyph">{asset.name?.slice(0, 1) || label.slice(0, 1)}</span>}
        <span className="res-card__kind">{label}</span>
        {installed ? <span className="res-card__installed"><i aria-hidden="true" />已安装</span> : null}
      </span>
      <span className="res-card__text">
        <span className="res-card__author"><span className="res-card__avatar" aria-hidden="true">{asset.authorName?.slice(0, 1) || '?'}</span>{asset.authorName || '未知作者'}</span>
        <span className="res-card__name">{asset.name}</span>
        <span className="res-card__meta">
          <span>v{asset.version || '1.0.0'}</span>
          <span>{formatNumber(asset.downloads)} 下载</span>
          {stars ? <span>★ {stars}</span> : null}
          <span>{formatRelative(asset.updatedAt || asset.createdAt)}</span>
        </span>
      </span>
    </button>
  );
}

function ResourceSpotlight({ asset, coverUrl, onOpen }) {
  const label = KIND_LABEL[asset.kind] || '资源';
  const description = String(asset.description || '值得慢慢看的社区好资源。');
  return (
    <section className="res-spot" aria-label="本期特辑">
      <button type="button" className="res-spot__card" onClick={() => onOpen(asset.id)} aria-label={asset.name + '，本期特辑，点击查看'}>
        <span className="res-spot__art" style={{ '--res-kind': COVER_TONE[asset.kind] || COVER_TONE.other }}>
          {asset.coverUrl ? <img src={coverUrl(asset.coverUrl)} alt="" loading="lazy" /> : <span className="res-card__glyph">{asset.name?.slice(0, 1) || label.slice(0, 1)}</span>}
        </span>
        <span className="res-spot__copy">
          <span className="res-spot__label"><i aria-hidden="true" />本期特辑 <em>EDITOR'S PICK</em></span>
          <b className="res-spot__title">{asset.name}</b>
          <span className="res-spot__desc">{description}</span>
          <span className="res-spot__by">作者 {asset.authorName || '未知作者'} · v{asset.version || '1.0.0'} · {formatNumber(asset.downloads)} 次下载</span>
          <span className="res-spot__more">查看完整资源 <Icon name="chevronRight" size={14} /></span>
        </span>
      </button>
    </section>
  );
}

function ResourceDetailModal({ asset, detailLoaded, coverUrl, receipts, settings, installingId, restoringId, uninstallingId, onInstall, onRestore, onUninstall, onClose, user, toast, onChanged, onOpenSettings }) {
  if (!asset) return null;
  const label = KIND_LABEL[asset.kind] || '资源';
  const receipt = receipts.find((item) => Number(item.id) === Number(asset.id) || (asset.slug && item.slug === asset.slug));
  const installed = Boolean(receipt?.exists);
  const hasUpdate = installed && receipt?.version && receipt.version !== asset.version;
  const installing = installingId === asset.id;
  const stars = assetStars(asset);
  const files = Array.isArray(asset.files) ? asset.files : [];
  const desc = asset.description || '作者暂未填写说明。';
  return (
    <Sheet
      open
      size="lg"
      className="res-detail-modal"
      title=""
      onClose={onClose}
      aria-label={asset.name + ' 完整资源信息'}
    >
      <div className="res-detail">
        <div className="res-detail__hero">
          <div className="res-detail__cover" style={{ '--res-kind': COVER_TONE[asset.kind] || COVER_TONE.other }}>
            {asset.coverUrl ? <img src={coverUrl(asset.coverUrl)} alt={asset.name + ' 封面'} /> : <span className="res-card__glyph">{asset.name?.slice(0, 1) || label.slice(0, 1)}</span>}
          </div>
          <div className="res-detail__intro">
            <span className="res-detail__kind">{label} · v{asset.version || '1.0.0'}</span>
            <h2>{asset.name}</h2>
            <p>{desc}</p>
            <div className="res-detail__author"><span className="res-card__avatar" aria-hidden="true">{asset.authorName?.slice(0, 1) || '?'}</span><span>{asset.authorName || '未知作者'}</span><span className="res-detail__dot">·</span><span>{formatRelative(asset.updatedAt || asset.createdAt)}更新</span></div>
            <div className="res-detail__strip">
              <span><b>{formatNumber(asset.downloads)}</b> 下载</span>
              <span><b>{formatBytes(asset.fileSize)}</b> 文件</span>
              <span><b>{files.length || asset.fileCount || 1}</b> 个文件</span>
              <span><b>{stars ? '★ ' + stars : '暂无评分'}</b>{asset.ratingCount ? ' · ' + asset.ratingCount + ' 人' : ''}</span>
            </div>
          </div>
        </div>
        {detailLoaded ? (
          <div className="res-detail__info">
            <dl>
              <div><dt>安装路径</dt><dd><code>{asset.targetPath || '未设置'}</code></dd></div>
              <div><dt>兼容版本</dt><dd>{asset.compat === 'fcx' ? 'FCX 整合包' : asset.compat === 'evm' ? 'EVM 整合包' : '通用'}</dd></div>
              <div><dt>最近更新</dt><dd>{formatRelative(asset.updatedAt || asset.createdAt)}</dd></div>
              <div><dt>标签</dt><dd>{String(asset.tags || '').split(',').filter(Boolean).map((tag) => '#' + tag.trim()).join(' ') || '—'}</dd></div>
            </dl>
            {files.length ? <p className="res-detail__files">包含文件：{files.slice(0, 3).map((file) => file.path).join(' · ')}{files.length > 3 ? ' 等 ' + files.length + ' 个' : ''}</p> : null}
            <div className="res-detail__actions">
              <button type="button" className="btn btn-primary res-detail__install" disabled={installing} onClick={() => onInstall(asset)}>
                {installing ? <span className="spinner" /> : <Icon name="folder" size={14} />}
                {!settings?.esfModDir ? '先设置游戏目录' : installing ? '安装中…' : hasUpdate ? '更新到 v' + asset.version : installed ? '重新安装' : '安装到模组'}
              </button>
              {installed && receipt?.backupAvailable ? <button type="button" className="btn btn-ghost" disabled={restoringId === asset.id} onClick={() => onRestore(asset)}>{restoringId === asset.id ? '恢复中…' : '恢复安装前的原文件'}</button> : null}
              {installed ? <button type="button" className="btn btn-ghost" disabled={uninstallingId === asset.id} onClick={() => onUninstall(asset)}>{uninstallingId === asset.id ? '卸载中…' : '卸载'}</button> : null}
              {!settings?.esfModDir ? <button type="button" className="res-detail__settings" onClick={onOpenSettings}>去设置目录</button> : null}
            </div>
            <AssetDetailExtras asset={asset} user={user} toast={toast} onChanged={onChanged} />
          </div>
        ) : <p className="res-detail__loading">正在读取完整资源信息…</p>}
      </div>
    </Sheet>
  );
}

export default function ResourceGallery({
  viewTabs, view, onSwitchView, assets, pageRows, pageTotal, counts, loading, loadError,
  keyword, setKeyword, kind, setKind, sort, setSort, pageSafe, pageCount, setPage,
  onRefresh, openUpload, settings, onOpenSettings, receipts,
  setActiveId, activeAsset, activeDetail, installingId, restoringId, uninstallingId,
  onInstall, onRestore, onUninstall, onDetailChanged, assetUrl, toast, user,
}) {
  const [openId, setOpenId] = useState(null);
  const gridRef = useRef(null);
  useEffect(() => {
    const el = gridRef.current;
    if (!el) return undefined;
    const onWheel = (event) => {
      if (event.ctrlKey) return;
      const dx = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (!dx) return;
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 0) return;
      if ((el.scrollLeft <= 0 && dx < 0) || (el.scrollLeft >= max - 1 && dx > 0)) return;
      event.preventDefault();
      el.scrollLeft = Math.max(0, Math.min(max, el.scrollLeft + dx));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [loading, loadError, pageRows.length]);
  useEffect(() => {
    if (gridRef.current) gridRef.current.scrollLeft = 0;
  }, [keyword, kind, sort, pageSafe]);
  const scrollCards = (direction) => {
    const el = gridRef.current;
    if (!el) return;
    el.scrollBy({ left: direction * 510, behavior: 'smooth' });
  };
  const featured = useMemo(() => assets.find((asset) => asset.featured) || assets[0] || null, [assets]);
  const showSpotlight = featured && !keyword.trim() && !kind && sort === 'recent';
  const opened = openId == null ? null : activeAsset && Number(activeAsset.id) === Number(openId) ? activeAsset : assets.find((asset) => Number(asset.id) === Number(openId)) || null;
  const openDetail = (id) => { setActiveId(id); setOpenId(id); };
  const closeDetail = () => setOpenId(null);
  const clearFilters = () => { setKeyword(''); setKind(''); setSort('recent'); };
  const hasFilter = Boolean(keyword.trim() || kind);
  const detailLoaded = Boolean(activeDetail && opened && Number(activeDetail.id) === Number(opened.id));
  return (
    <div className="assets-page assets-v2 res-gallery-page">
      <div className="asset-viewbar res-viewbar">
        <div className="asset-viewtabs" role="tablist" aria-label="资源视图">
          {viewTabs.map((item) => (
            <button key={item.value} type="button" role="tab" aria-selected={view === item.value} className={'asset-viewtab' + (view === item.value ? ' is-active' : '')} onClick={() => onSwitchView(item.value)}>{item.label}</button>
          ))}
        </div>
        <span className="res-viewbar__note">社区资源 · 封面画报</span>
      </div>
      <header className="res-masthead">
        <div>
          <span className="res-masthead__kicker">COMMUNITY LIBRARY</span>
          <h1>资源库</h1>
          <p>一眼看封面，点进去看全部。</p>
        </div>
        <div className="res-masthead__actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onRefresh} disabled={loading}>{loading ? '刷新中…' : '刷新'}</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={openUpload}><Icon name="plus" size={14} /> 上传资源</button>
        </div>
      </header>
      <div className="res-controls">
        <label className="search res-search"><Icon name="search" size={15} /><input value={keyword} onChange={(event) => setKeyword(event.target.value)} aria-label="搜索资源" placeholder="搜索资源名称 / 说明 / 作者" /></label>
        <div className="res-kinds" role="group" aria-label="资源类型">
          {KIND_FILTERS.map((item) => { const n = item.value ? counts?.[item.value] ?? 0 : pageTotal; return <button key={item.value || 'all'} type="button" className={'res-kind' + (kind === item.value ? ' is-active' : '')} aria-pressed={kind === item.value} onClick={() => setKind(item.value)}>{item.label}<em>{n}</em></button>; })}
        </div>
        <label className="res-sort"><span>排序</span><select value={sort} onChange={(event) => setSort(event.target.value)} aria-label="排序方式">{SORT_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
      </div>
      {showSpotlight ? <ResourceSpotlight asset={featured} coverUrl={assetUrl} onOpen={openDetail} /> : null}
      <div className="res-feed-head">
        <div className="res-feed-heading"><h2>{hasFilter ? '筛选结果' : '全部资源'}</h2><span>{loadError ? '暂时读不到资源' : loading && !assets.length ? '正在整理封面…' : '共 ' + pageTotal + ' 件'}</span></div>
        <div className="res-feed-nav"><span>滚轮横向浏览</span><button type="button" className="res-scroll-btn res-scroll-btn--prev" aria-label="向左查看资源" onClick={() => scrollCards(-1)}><Icon name="chevronRight" size={13} /></button><button type="button" className="res-scroll-btn" aria-label="向右查看资源" onClick={() => scrollCards(1)}><Icon name="chevronRight" size={13} /></button></div>
      </div>
      {loadError ? <div className="res-state" role="alert"><Icon name="alert" size={18} /><p>{loadError}</p><button type="button" className="btn btn-ghost btn-sm" onClick={onRefresh}>重试</button></div> : loading && !assets.length ? (
        <div className="res-grid">{[0, 1, 2, 3, 4, 5].map((item) => <div key={item} className="res-card res-card--skeleton" aria-hidden="true"><span className="res-card__cover" /><span className="res-card__text"><i /></span></div>)}</div>
      ) : pageRows.length === 0 ? <div className="res-state"><Icon name="search" size={18} /><p>没有找到符合条件的资源。</p>{hasFilter ? <button type="button" className="btn btn-ghost btn-sm" onClick={clearFilters}>清除筛选</button> : null}</div> : (
        <>
          <div className="res-grid" ref={gridRef} tabIndex={0} onKeyDown={(event) => { if (event.key === 'ArrowLeft') { event.preventDefault(); scrollCards(-1); } if (event.key === 'ArrowRight') { event.preventDefault(); scrollCards(1); } }} aria-label="资源封面横向列表，可使用左右方向键或鼠标滚轮浏览">{pageRows.map((asset) => <ResourceCard key={asset.id} asset={asset} coverUrl={assetUrl} onOpen={openDetail} installed={receipts.some((r) => Number(r.id) === Number(asset.id) || (asset.slug && r.slug === asset.slug))} />)}</div>
          <div className="res-feed-foot"><span>{hasFilter ? '筛选 ' + pageRows.length + ' 件' : '全部资源'} · 第 {pageSafe} / {pageCount} 页</span><Pager page={pageSafe} pages={pageCount} total={pageRows.length} onChange={setPage} /></div>
        </>
      )}
      {opened ? <ResourceDetailModal asset={opened} detailLoaded={detailLoaded} coverUrl={assetUrl} receipts={receipts} settings={settings} installingId={installingId} restoringId={restoringId} uninstallingId={uninstallingId} onInstall={onInstall} onRestore={onRestore} onUninstall={onUninstall} onClose={closeDetail} user={user} toast={toast} onChanged={onDetailChanged} onOpenSettings={onOpenSettings} /> : null}
    </div>
  );
}
