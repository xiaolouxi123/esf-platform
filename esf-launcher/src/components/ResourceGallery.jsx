import { useEffect, useMemo, useRef } from 'react';
import Icon from './Icon';
import Pager from './Pager';
import EmptyState from './EmptyState';
import { Sheet } from './Overlay';
import AssetDetailExtras from './AssetDetailExtras';
import AssetCover from './AssetCover';
import { formatBytes, formatNumber, formatRelative } from '../lib/format';

const KIND_LABEL = { map: '地图', model: '模型', sound: '声音', sprite: '特效', other: '其它' };
const KIND_FILTERS = [
  { value: '', label: '全部' },
  { value: 'map', label: '地图' },
  { value: 'model', label: '模型' },
  { value: 'sound', label: '声音' },
  { value: 'sprite', label: '特效' },
  { value: 'other', label: '其它' },
];
const SORT_OPTIONS = [
  { value: 'recent', label: '最近更新' },
  { value: 'downloads', label: '下载最多' },
  { value: 'rating', label: '评分最高' },
  { value: 'name', label: '名称' },
];
const COMPAT_LABEL = { all: '通用', fcx: 'FCX 整合包', evm: 'EVM 整合包' };
const VIEW_META = {
  all: { kicker: 'COMMUNITY LIBRARY', title: '资源库', subtitle: '一眼看封面，点进去看全部。' },
  featured: { kicker: "EDITOR'S PICKS", title: '精选资源', subtitle: '管理员挑出来的社区好物，值得先看一眼。' },
  installed: { kicker: 'INSTALLED', title: '已安装', subtitle: '已经装进你游戏目录的资源，可随时更新、恢复原文件或卸载。' },
  mine: { kicker: 'MY UPLOADS', title: '我的投稿', subtitle: '你提交的资源都在这里，审核进度与上下架状态一眼看清。' },
};

function tagsOf(asset) {
  const raw = asset?.tags;
  if (Array.isArray(raw)) return raw.map((tag) => String(tag).trim()).filter(Boolean);
  return String(raw || '').split(',').map((tag) => tag.trim()).filter(Boolean);
}

function assetStars(asset) {
  const value = Number(asset?.rating?.average) || Number(asset?.stars) || 0;
  return value ? value.toFixed(1) : null;
}

function statusOf(asset) {
  if (asset?.hidden) return { key: 'hidden', label: '已下架' };
  if (asset?.status === 'pending') return { key: 'pending', label: '审核中' };
  if (asset?.status === 'rejected') return { key: 'rejected', label: '已驳回' };
  if (asset?.status && asset.status !== 'approved') return { key: asset.status, label: asset.status };
  return null;
}

function ResourceCard({ asset, coverUrl, onOpen, receipt }) {
  const label = KIND_LABEL[asset.kind] || '资源';
  const stars = assetStars(asset);
  const status = statusOf(asset);
  const installed = Boolean(receipt?.exists);
  const hasUpdate = installed && receipt?.version && receipt.version !== asset.version;
  const aria = [
    asset.name,
    label,
    asset.template ? '模板示例' : null,
    installed ? (hasUpdate ? '已安装，有更新' : '已安装') : status?.label,
    '点击查看完整资源信息',
  ].filter(Boolean).join('，');
  return (
    <button type="button" className="res-card" onClick={() => onOpen(asset.id)} aria-label={aria}>
      <span className="res-card__cover">
        <AssetCover asset={asset} src={asset.coverUrl ? coverUrl(asset.coverUrl) : ''} alt={asset.name + ' 封面'} />
        <span className="res-card__kind">{label}</span>
        {installed ? (
          <span className={'res-card__installed' + (hasUpdate ? ' is-update' : '')}><i aria-hidden="true" />{hasUpdate ? '可更新' : '已安装'}</span>
        ) : status ? (
          <span className={'res-card__status is-' + status.key}>{status.label}</span>
        ) : null}
        {asset.template ? <span className="res-card__flag">模板示例</span> : null}
      </span>
      <span className="res-card__text">
        <span className="res-card__author">
          <span className="res-card__avatar" aria-hidden="true">{asset.authorName?.slice(0, 1) || '?'}</span>
          {asset.authorName || '未知作者'}
        </span>
        <span className="res-card__name">{asset.name}</span>
        <span className="res-card__meta">
          <span>v{asset.version || '1.0.0'}</span>
          {asset.template ? <span>示例资源</span> : <span>{formatNumber(asset.downloads)} 下载</span>}
          {stars ? <span>★ {stars}</span> : null}
          {asset.compat && asset.compat !== 'all' ? <span>{COMPAT_LABEL[asset.compat] || asset.compat}</span> : null}
          <span>{formatRelative(asset.updatedAt || asset.createdAt)}</span>
        </span>
      </span>
    </button>
  );
}

function ResourceSpotlight({ asset, variant, coverUrl, onOpen }) {
  const label = KIND_LABEL[asset.kind] || '资源';
  const description = String(asset.description || '作者暂未填写说明，点开可以查看安装路径与文件清单。');
  const isFeatured = variant === 'featured';
  return (
    <section className="res-spot" aria-label={isFeatured ? '本期特辑' : '最新上架'}>
      <button type="button" className="res-spot__card" onClick={() => onOpen(asset.id)} aria-label={asset.name + '，' + (isFeatured ? '本期特辑' : '最新上架') + '，点击查看'}>
        <span className="res-spot__art">
          <AssetCover asset={asset} src={asset.coverUrl ? coverUrl(asset.coverUrl) : ''} alt="" label={false} />
          <span className="res-spot__kind">{label}</span>
          {asset.template ? <span className="res-spot__template">模板示例</span> : null}
        </span>
        <span className="res-spot__copy">
          <span className="res-spot__label"><i aria-hidden="true" />{isFeatured ? '本期特辑' : '最新上架'} <em>{isFeatured ? "EDITOR'S PICK" : 'FRESH DROP'}</em></span>
          <b className="res-spot__title">{asset.name}</b>
          <span className="res-spot__desc">{description}</span>
          <span className="res-spot__by">作者 {asset.authorName || '未知作者'} · v{asset.version || '1.0.0'} · {asset.template ? '模板示例' : formatNumber(asset.downloads) + ' 次下载'}</span>
          <span className="res-spot__more">查看完整资源 <Icon name="chevronRight" size={14} /></span>
        </span>
      </button>
    </section>
  );
}

function ResourceDetailModal({
  asset, detailLoaded, coverUrl, receipts, settings, installingId, restoringId, uninstallingId,
  onInstall, onRestore, onUninstall, onClose, user, toast, onChanged, onOpenSettings,
  onEditAsset, onNewVersion, onDeleteAsset, onToggleHidden, onOpenAuthor,
}) {
  if (!asset) return null;
  const label = KIND_LABEL[asset.kind] || '资源';
  const receipt = receipts.find((item) => Number(item.id) === Number(asset.id) || (asset.slug && item.slug === asset.slug));
  const installed = Boolean(receipt?.exists);
  const hasUpdate = installed && receipt?.version && receipt.version !== asset.version;
  const installing = installingId === asset.id;
  const stars = assetStars(asset);
  const files = Array.isArray(asset.files) ? asset.files : [];
  const tags = tagsOf(asset);
  const status = statusOf(asset);
  const desc = asset.description || '作者暂未填写说明。';
  const initiator = asset.name ? asset.name.slice(0, 1) : '?';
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
          <div className="res-detail__cover">
            <AssetCover asset={asset} src={asset.coverUrl ? coverUrl(asset.coverUrl) : ''} alt={asset.name + ' 封面'} />
            {asset.template ? <span className="res-detail__cover-flag">模板示例</span> : null}
          </div>
          <div className="res-detail__intro">
            <span className="res-detail__kind">{label} · v{asset.version || '1.0.0'}</span>
            <h2>{asset.name}</h2>
            <p>{desc}</p>
            <div className="res-detail__author">
              {asset.authorId ? (
                <button type="button" className="res-detail__author-btn" onClick={() => onOpenAuthor?.(asset)} title="查看作者主页">
                  <span className="res-card__avatar" aria-hidden="true">{initiator}</span>
                  <span>{asset.authorName || '未知作者'}</span>
                </button>
              ) : (
                <span className="res-detail__author-plain"><span className="res-card__avatar" aria-hidden="true">{initiator}</span>{asset.authorName || '未知作者'}</span>
              )}
              <span className="res-detail__dot">·</span><span>{formatRelative(asset.updatedAt || asset.createdAt)}更新</span>
            </div>
            <div className="res-detail__strip">
              <span><b>{asset.template ? '示例' : formatNumber(asset.downloads)}</b>{asset.template ? '模板资源' : ' 下载'}</span>
              <span><b>{formatBytes(asset.fileSize)}</b> 文件</span>
              <span><b>{files.length || asset.fileCount || 1}</b> 个文件</span>
              <span><b>{stars ? '★ ' + stars : '暂无评分'}</b>{asset.ratingCount ? ' · ' + asset.ratingCount + ' 人' : ''}</span>
            </div>
          </div>
        </div>
        {detailLoaded ? (
          <div className="res-detail__info">
            {status ? (
              <div className={'res-detail__notice is-' + status.key}>
                <Icon name={status.key === 'rejected' ? 'alert' : status.key === 'hidden' ? 'eyeOff' : 'clock'} size={14} />
                <span>
                  {status.key === 'pending' ? '资源正在审核中，通过后其他玩家才能看到；你可以在下方继续编辑信息或发布新版本。' : null}
                  {status.key === 'rejected' ? '资源被驳回：' + (asset.reviewNote || '管理员没有填写原因') + '。修改信息后可重新发布新版本。' : null}
                  {status.key === 'hidden' ? '资源已下架，资源库不再展示；已安装的副本不受影响。' : null}
                  {!['pending', 'rejected', 'hidden'].includes(status.key) ? '当前状态：' + status.label : null}
                </span>
              </div>
            ) : null}
            {asset.template ? (
              <div className="res-detail__notice is-template">
                <Icon name="spark" size={14} />
                <span>这是审核用模板示例，仅用于展示卡片、详情与分类兜底海报，不代表线上真实投稿。</span>
              </div>
            ) : null}
            {asset.pendingVersion ? (
              <div className="res-detail__notice is-pending">
                <Icon name="clock" size={14} />
                <span>新版本 v{asset.pendingVersion.version} 正在审核，通过后会自动切换。</span>
              </div>
            ) : null}
            <dl>
              <div><dt>安装路径</dt><dd><code>{asset.targetPath || '未设置'}</code></dd></div>
              <div><dt>兼容版本</dt><dd>{COMPAT_LABEL[asset.compat] || '通用'}</dd></div>
              <div><dt>最近更新</dt><dd>{formatRelative(asset.updatedAt || asset.createdAt)}</dd></div>
              <div><dt>标签</dt><dd>{tags.length ? tags.map((tag) => '#' + tag).join(' ') : '—'}</dd></div>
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
            {asset.canManage ? (
              <div className="res-detail__manage" aria-label="作者管理">
                <span className="res-detail__manage-label">作者管理</span>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => onNewVersion?.(asset)}><Icon name="upload" size={13} /> 发布新版本</button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => onEditAsset?.(asset)}><Icon name="edit" size={13} /> 编辑信息</button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => onToggleHidden?.(asset)}><Icon name={asset.hidden ? 'eye' : 'eyeOff'} size={13} /> {asset.hidden ? '重新上架' : '下架'}</button>
                <button type="button" className="btn btn-sm btn-ghost is-danger" onClick={() => onDeleteAsset?.(asset)}><Icon name="trash" size={13} /> 删除资源</button>
              </div>
            ) : null}
            <AssetDetailExtras key={asset.id} asset={asset} user={user} toast={toast} onChanged={onChanged} />
          </div>
        ) : <p className="res-detail__loading">正在读取完整资源信息…</p>}
      </div>
    </Sheet>
  );
}

export default function ResourceGallery({
  viewTabs, view, onSwitchView, collection,
  assets, pageRows, pageTotal, counts, overallCount, loading, loadError, loadingMore, onLoadMore,
  keyword, setKeyword, kind, setKind, tag, setTag, tagList, sort, setSort,
  collections, onOpenCollection, conflicts,
  pageSafe, pageCount, setPage,
  onRefresh, openUpload, settings, onOpenSettings, receipts,
  openId, onOpenDetail, onCloseDetail, detailAsset,
  installingId, restoringId, uninstallingId,
  onInstall, onRestore, onUninstall, onDetailChanged, onEditAsset, onNewVersion, onDeleteAsset, onToggleHidden, onOpenAuthor,
  assetUrl, toast, user,
}) {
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
  }, [keyword, kind, tag, sort, pageSafe, view]);
  const scrollCards = (direction) => {
    const el = gridRef.current;
    if (!el) return;
    el.scrollBy({ left: direction * 510, behavior: 'smooth' });
  };
  const spotlight = useMemo(() => {
    if (view !== 'all') return null;
    const picked = assets.find((asset) => asset.featured);
    if (picked) return { asset: picked, variant: 'featured' };
    const latest = assets.find((asset) => asset.status === 'approved' && !asset.template) || assets.find((asset) => asset.status === 'approved');
    return latest ? { asset: latest, variant: 'latest' } : null;
  }, [assets, view]);
  const showSpotlight = Boolean(spotlight && !keyword.trim() && !kind && !tag && sort === 'recent');
  const hasFilter = Boolean(keyword.trim() || kind || tag);
  const clearFilters = () => { setKeyword(''); setKind(''); setTag?.(''); setSort('recent'); };
  const detailLoaded = Boolean(openId != null && detailAsset && Number(detailAsset.id) === Number(openId));
  const baseAsset = openId == null ? null : assets.find((asset) => Number(asset.id) === Number(openId)) || null;
  const opened = openId == null ? null : detailLoaded ? { ...(baseAsset || {}), ...detailAsset } : baseAsset;
  const receiptFor = (asset) => receipts.find((item) => Number(item.id) === Number(asset.id) || (asset.slug && item.slug === asset.slug)) || null;
  const meta = view === 'collection'
    ? { kicker: 'COLLECTION', title: collection?.title || '合集', subtitle: collection?.description || '整理好的资源合集，一键看齐同类资源。' }
    : VIEW_META[view] || VIEW_META.all;
  const feedTitle = hasFilter ? '筛选结果'
    : view === 'featured' ? '精选资源'
    : view === 'installed' ? '已安装的资源'
    : view === 'mine' ? '我的投稿'
    : view === 'collection' ? (collection?.title || '合集') + ' 合集'
    : '全部资源';
  const kindCount = (value) => (value ? counts?.[value] ?? 0 : overallCount ?? pageTotal);
  let empty = {
    icon: 'spark',
    title: '资源库还是空的',
    hint: '上传第一份地图、模型、声音或特效，审核通过后其他玩家就能直接安装。',
    actionLabel: '上传第一份资源',
    action: openUpload,
  };
  if (hasFilter) {
    empty = {
      icon: 'search',
      title: '没有找到符合条件的资源',
      hint: '换个关键词、类型或标签试试，也可以清除筛选看全部资源。',
      actionLabel: '清除筛选',
      action: clearFilters,
    };
  } else if (view === 'featured') {
    empty = {
      icon: 'star',
      title: '还没有精选资源',
      hint: '管理员还没有挑选精选；可以先看看全部资源，遇到好作品再推荐给管理员。',
      actionLabel: '去看全部资源',
      action: () => onSwitchView('all'),
    };
  } else if (view === 'installed') {
    empty = {
      icon: 'folder',
      title: '还没有安装任何资源',
      hint: '去资源库挑一个喜欢的模型、地图或音效；安装前会自动备份原文件，失败自动回滚。',
      actionLabel: '去挑资源',
      action: () => onSwitchView('all'),
    };
  } else if (view === 'mine') {
    empty = {
      icon: 'upload',
      title: '你还没有投稿',
      hint: '上传第一份地图、模型、声音或特效；管理员审核通过后，其他玩家就能在资源库看到。',
      actionLabel: '上传资源',
      action: openUpload,
    };
  } else if (view === 'collection') {
    empty = {
      icon: 'layers',
      title: '这个合集里还没有资源',
      hint: '管理员还没有往这个合集里添加资源，先回全部资源看看吧。',
      actionLabel: '返回全部资源',
      action: () => onSwitchView('all'),
    };
  }
  return (
    <div className="assets-page assets-v2 res-gallery-page">
      <div className="asset-viewbar res-viewbar">
        <div className="asset-viewtabs" role="tablist" aria-label="资源视图">
          {viewTabs.map((item) => (
            <button key={item.value} type="button" role="tab" aria-selected={view === item.value} className={'asset-viewtab' + (view === item.value ? ' is-active' : '')} onClick={() => onSwitchView(item.value)}>{item.label}</button>
          ))}
          {collection ? (
            <button type="button" role="tab" aria-selected className="asset-viewtab is-active">合集 · {collection.title}</button>
          ) : null}
        </div>
        <span className="res-viewbar__note">社区资源 · 封面画报</span>
      </div>
      <header className="res-masthead">
        <div>
          <span className="res-masthead__kicker">{meta.kicker}</span>
          <h1>{meta.title}</h1>
          <p>{meta.subtitle}</p>
        </div>
        <div className="res-masthead__actions">
          {view === 'collection' ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => onSwitchView('all')}><Icon name="chevronLeft" size={13} /> 返回全部</button> : null}
          <button type="button" className="btn btn-ghost btn-sm" onClick={onRefresh} disabled={loading}>{loading ? '刷新中…' : '刷新'}</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={openUpload}><Icon name="plus" size={14} /> 上传资源</button>
        </div>
      </header>
      <div className="res-controls">
        <label className="search res-search">
          <Icon name="search" size={15} />
          <input value={keyword} onChange={(event) => setKeyword(event.target.value)} aria-label="搜索资源" placeholder="搜索资源名称 / 说明 / 标签 / 作者" />
          {keyword ? <button type="button" className="res-search__clear" aria-label="清除搜索" onClick={() => setKeyword('')}><Icon name="close" size={11} /></button> : null}
        </label>
        <div className="res-kinds" role="group" aria-label="资源类型">
          {KIND_FILTERS.map((item) => (
            <button key={item.value || 'all'} type="button" className={'res-kind' + (kind === item.value ? ' is-active' : '')} aria-pressed={kind === item.value} onClick={() => setKind(item.value)}>
              {item.label}<em>{kindCount(item.value)}</em>
            </button>
          ))}
        </div>
        <label className="res-sort"><span>排序</span>
          <select value={sort} onChange={(event) => setSort(event.target.value)} aria-label="排序方式">
            {SORT_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
      </div>
      {collections?.length && view !== 'collection' ? (
        <div className="res-collections" aria-label="资源合集">
          <span className="res-collections__label"><Icon name="layers" size={13} /> 合集</span>
          {collections.map((item) => (
            <button key={item.id || item.slug} type="button" className="res-chip" onClick={() => onOpenCollection?.(item)}>
              {item.title}<em>{item.count ?? 0}</em>
            </button>
          ))}
        </div>
      ) : null}
      {tagList?.length ? (
        <div className="res-tags" aria-label="标签筛选">
          <span className="res-tags__label"><Icon name="tag" size={12} /> 标签</span>
          {tagList.slice(0, 12).map((item) => {
            const name = item.tag || item.name || item;
            return (
              <button key={name} type="button" className={'res-chip res-chip--tag' + (tag === name ? ' is-active' : '')} aria-pressed={tag === name} onClick={() => setTag?.(tag === name ? '' : name)}>
                #{name}{item.count ? <em>{item.count}</em> : null}
              </button>
            );
          })}
        </div>
      ) : null}
      {conflicts?.length ? (
        <div className="res-conflicts" role="status">
          <Icon name="alert" size={13} />
          <span>
            <b>{conflicts.length} 个文件被多个已安装资源共用</b>
            <code title={conflicts.join(String.fromCharCode(10))}>{conflicts.slice(0, 2).join(' · ')}{conflicts.length > 2 ? ' 等 ' + conflicts.length + ' 个' : ''}</code>
          </span>
        </div>
      ) : null}
      {showSpotlight ? <ResourceSpotlight asset={spotlight.asset} variant={spotlight.variant} coverUrl={assetUrl} onOpen={onOpenDetail} /> : null}
      <div className="res-feed-head">
        <div className="res-feed-heading">
          <h2>{feedTitle}</h2>
          <span>{loadError ? '暂时读不到资源' : loading && !assets.length ? '正在整理封面…' : '共 ' + pageTotal + ' 件'}</span>
        </div>
        {pageRows.length ? (
          <div className="res-feed-nav">
            <span>滚轮横向浏览</span>
            <button type="button" className="res-scroll-btn res-scroll-btn--prev" aria-label="向左查看资源" onClick={() => scrollCards(-1)}><Icon name="chevronRight" size={13} /></button>
            <button type="button" className="res-scroll-btn" aria-label="向右查看资源" onClick={() => scrollCards(1)}><Icon name="chevronRight" size={13} /></button>
          </div>
        ) : null}
      </div>
      {loadError ? (
        <div className="res-state" role="alert">
          <Icon name="alert" size={18} />
          <p>{loadError}</p>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onRefresh}>重试</button>
        </div>
      ) : loading && !assets.length ? (
        <div className="res-grid">{[0, 1, 2, 3, 4, 5].map((item) => <div key={item} className="res-card res-card--skeleton" aria-hidden="true"><span className="res-card__cover" /><span className="res-card__text"><i /></span></div>)}</div>
      ) : pageRows.length === 0 ? (
        <div className="res-empty">
          <EmptyState
            icon={empty.icon}
            title={empty.title}
            hint={empty.hint}
            action={<button type="button" className={'btn btn-sm ' + (empty.action === openUpload ? 'btn-primary' : 'btn-ghost')} onClick={empty.action}>{empty.actionLabel}</button>}
          />
        </div>
      ) : (
        <>
          <div
            className="res-grid"
            ref={gridRef}
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key === 'ArrowLeft') { event.preventDefault(); scrollCards(-1); }
              if (event.key === 'ArrowRight') { event.preventDefault(); scrollCards(1); }
            }}
            aria-label="资源封面横向列表，可使用左右方向键或鼠标滚轮浏览"
          >
            {pageRows.map((asset) => (
              <ResourceCard key={asset.id} asset={asset} coverUrl={assetUrl} onOpen={onOpenDetail} receipt={receiptFor(asset)} />
            ))}
          </div>
          <div className="res-feed-foot">
            <span>
              {(hasFilter ? '筛选 ' + pageRows.length + ' 件' : feedTitle) + ' · 第 ' + pageSafe + ' / ' + pageCount + ' 页'}
              {assets.length < pageTotal ? ' · 已加载 ' + assets.length + ' / ' + pageTotal : ''}
            </span>
            <div className="res-feed-foot__right">
              {assets.length < pageTotal && onLoadMore ? (
                <button type="button" className="btn btn-ghost btn-sm" onClick={onLoadMore} disabled={loadingMore}>
                  {loadingMore ? '加载中…' : '加载更多'}
                </button>
              ) : null}
              <Pager page={pageSafe} pages={pageCount} total={pageTotal} unit="件" onChange={setPage} />
            </div>
          </div>
        </>
      )}
      {opened ? (
        <ResourceDetailModal
          asset={opened}
          detailLoaded={detailLoaded}
          coverUrl={assetUrl}
          receipts={receipts}
          settings={settings}
          installingId={installingId}
          restoringId={restoringId}
          uninstallingId={uninstallingId}
          onInstall={onInstall}
          onRestore={onRestore}
          onUninstall={onUninstall}
          onClose={onCloseDetail}
          user={user}
          toast={toast}
          onChanged={onDetailChanged}
          onOpenSettings={onOpenSettings}
          onEditAsset={onEditAsset}
          onNewVersion={onNewVersion}
          onDeleteAsset={onDeleteAsset}
          onToggleHidden={onToggleHidden}
          onOpenAuthor={onOpenAuthor}
        />
      ) : null}
    </div>
  );
}
