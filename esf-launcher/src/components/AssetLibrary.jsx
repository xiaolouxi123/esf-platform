import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';
import Avatar from './Avatar';
import SelectMenu from './SelectMenu';
import { Sheet } from './Overlay';
import { formatBytes, formatNumber } from '../lib/format';
import { askConfirm } from '../lib/dialog';
import { errorText } from '../lib/errorText';
import { UploadTray } from './leibox/upload-tile/UploadTray';
import useReducedMotion from '../lib/useReducedMotion';
import TechniqueAtlas from './TechniqueAtlas';
import ResourceGallery from './ResourceGallery';
import '../styles/asset-techniques.css';
import '../styles/asset-gallery.css';
const formatSpeed = (bytesPerSecond) => {
  const value = Number(bytesPerSecond) || 0;
  if (value < 1024) return `${value} B/s`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(0)} KB/s`;
  return `${(value / 1024 / 1024).toFixed(1)} MB/s`;
};

const ASSET_VIEW_TABS = [
  { value: 'all', label: '全部资源' },
  { value: 'installed', label: '已安装' },
  { value: 'featured', label: '精选' },
  { value: 'mine', label: '我的投稿' },
  { value: 'techniques', label: '格斗技巧' },
];

const KIND_META = {
  map: {
    label: '地图',
    icon: 'map',
    accept: '地图 .bsp 及配套文件',
    hint: '路径可留空，自动保存为 maps/<文件名>.bsp',
  },
  model: {
    label: '模型',
    icon: 'user',
    accept: '模型 .mdl 及贴图 .bmp/.tga/.png',
    hint: '落地路径例：models/player/goku/goku.mdl',
  },
  sound: {
    label: '声音',
    icon: 'signal',
    accept: '声音 .wav / .mp3 / .ogg',
    hint: '落地路径例：sound/weapons/beam.wav',
  },
  sprite: {
    label: '特效',
    icon: 'spark',
    accept: '特效 .spr 及贴图',
    hint: '落地路径例：sprites/beam.spr',
  },
  other: {
    label: '其它',
    icon: 'folder',
    accept: '除可执行/脚本外的资源文件',
    hint: '落地路径例：gfx/env/sky.tga',
  },
};

const KIND_OPTIONS = Object.entries(KIND_META).map(([value, meta]) => ({
  value,
  label: meta.label,
}));

const COMPAT_OPTIONS = [
  { value: 'all', label: '通用' },
  { value: 'fcx', label: 'FCX 整合包' },
  { value: 'evm', label: 'EVM 整合包' },
];

const UPLOAD_MODE_OPTIONS = [
  { value: 'files', label: '文件' },
  { value: 'folder', label: '文件夹' },
  { value: 'zip', label: 'ZIP' },
];

const PAGE_SIZE = 100;

const assetTime = (asset) => {
  const value = new Date(asset.updatedAt || asset.createdAt || 0).getTime();
  return Number.isFinite(value) ? value : 0;
};

const assetPathPlaceholder = (kind) =>
  kind === 'map'
    ? 'maps/ape_forestshadow.bsp（可留空）'
    : KIND_META[kind]?.hint || KIND_META.model.hint;

export default function AssetLibrary({ toast, settings, onOpenSettings, user }) {
  const [kind, setKind] = useState('');
  const [keyword, setKeyword] = useState('');
  const [view, setView] = useState('all');
  const [tag, setTag] = useState('');
  const [tagList, setTagList] = useState([]);
  const [collections, setCollections] = useState([]);
  const [collection, setCollection] = useState(null);
  const [authorModal, setAuthorModal] = useState(null);
  const [sort, setSort] = useState('recent');
  const [assets, setAssets] = useState([]);
  const [pageTotal, setPageTotal] = useState(0);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [detailId, setDetailId] = useState(null);
  const [activeDetail, setActiveDetail] = useState(null);
  const [detailNonce, setDetailNonce] = useState(0);
  const [editAsset, setEditAsset] = useState(null);
  const [editForm, setEditForm] = useState({ name: '', description: '', tags: '', compat: 'all' });
  const [editError, setEditError] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [installingId, setInstallingId] = useState(null);
  const [restoringId, setRestoringId] = useState(null);
  const [uninstallingId, setUninstallingId] = useState(null);
  const [receipts, setReceipts] = useState([]);
  const [conflicts, setConflicts] = useState([]);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadMode, setUploadMode] = useState('files');
  const [uploadProgress, setUploadProgress] = useState(null);
  const [uploadSession, setUploadSession] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const sessionRef = useRef(null);
  const tileProgressRef = useRef(new Map());
  const reducedMotion = useReducedMotion();

  /* 上传会话：把 LeiBox 上传卡片接到真实上传请求上
   * - 进度来自主进程上报的字节级进度（整包 + 每个文件的字节区间）
   * - 失败 / 取消都来自真实请求的结束状态，不是演示动画
   */
  const pushTileProgress = useCallback((progress) => {
    const session = sessionRef.current;
    if (!session) return;
    const callbacks = tileProgressRef.current;
    if (session.mode === 'files' && Array.isArray(progress.files)) {
      session.files.forEach((file, index) => {
        const detail = progress.files[index];
        const report = callbacks.get(file.id);
        if (!report || !detail || !detail.total) return;
        report(Math.min(1, (detail.sent || 0) / detail.total));
      });
      return;
    }
    const report = callbacks.get('package');
    if (!report) return;
    report(Math.min(1, (progress.percent || 0) / 100));
  }, []);

  const uploadTileFile = useCallback(async (file, onProgress, signal) => {
    const session = sessionRef.current;
    if (!session) throw new Error('上传会话不存在');
    tileProgressRef.current.set(file.id, onProgress);
    const onAbort = () => {
      window.electronAPI.assets.uploadCancel?.(session.id);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      await session.promise;
    } finally {
      signal.removeEventListener('abort', onAbort);
      tileProgressRef.current.delete(file.id);
    }
  }, []);
  const [pickedFiles, setPickedFiles] = useState([]);
  const [picking, setPicking] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [formError, setFormError] = useState(null);
  const [form, setForm] = useState({
    kind: 'model',
    name: '',
    version: '1.0.0',
    targetPath: '',
    description: '',
    tags: '',
    compat: 'all',
    changelog: '',
    assetId: null,
  });
  const [cover, setCover] = useState(null);
  const uploadRef = useRef(null);
  const lastFocusRef = useRef(null);
  const nameRef = useRef(null);
  const targetPathRef = useRef(null);
  const versionRef = useRef(null);

  const assetUrl = (url) => {
    if (!url) return '';
    if (/^(data:|https?:)/i.test(url)) return url;
    return `${String(settings?.apiBaseUrl || '').replace(/\/$/, '')}${url}`;
  };

  const pickCover = async () => {
    try {
      const picked = await window.electronAPI.assets.pickCover();
      setCover({
        ...picked,
        preview: `data:${picked.mime};base64,${picked.base64}`,
      });
    } catch (err) {
      if (err.code !== 'CANCELED') toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    }
  };

  const loadReceipts = useCallback(async () => {
    try {
      const data = await window.electronAPI.assets.receipts();
      setReceipts(data.receipts || []);
      setConflicts(data.conflicts || []);
      return data.receipts || [];
    } catch {
      setReceipts([]);
      setConflicts([]);
      return [];
    }
  }, []);

  const listParams = useCallback(
    (offset = 0) => {
      const params = { limit: PAGE_SIZE, offset, sort };
      if (kind) params.kind = kind;
      if (keyword.trim()) params.q = keyword.trim();
      if (tag) params.tag = tag;
      if (view === 'featured') params.featured = 1;
      return params;
    },
    [kind, keyword, tag, view, sort]
  );

  const refresh = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const data = await window.electronAPI.assets.list(listParams(0));
      setAssets(data.assets || []);
      setPageTotal(Number(data.total) || 0);
      setStats(data.stats || null);
      await loadReceipts();
    } catch (err) {
      setLoadError(errorText(err, '资源加载失败，请稍后再试'));
      setAssets([]);
      setPageTotal(0);
      setStats(null);
    } finally {
      setLoading(false);
    }
  }, [listParams, loadReceipts]);

  const loadInstalled = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const rows = await loadReceipts();
      const details = await Promise.all(
        rows.map((receipt) =>
          window.electronAPI.assets
            .detail(receipt.id)
            .then((data) => data.asset)
            .catch(() => null)
        )
      );
      const list = details.filter(Boolean);
      setAssets(list);
      setPageTotal(list.length);
    } catch (err) {
      setLoadError(errorText(err, '读取已安装资源失败，请稍后再试'));
      setAssets([]);
      setPageTotal(0);
    } finally {
      setLoading(false);
    }
  }, [loadReceipts]);

  const reloadList = useCallback(async () => {
    try {
      if (view === 'mine') {
        setLoading(true);
        const data = await window.electronAPI.assets.mine();
        setAssets(data.assets || []);
        setPageTotal((data.assets || []).length);
      } else if (view === 'installed') {
        await loadInstalled();
      } else if (view === 'collection' && collection) {
        setLoading(true);
        const data = await window.electronAPI.assets.collection(collection.slug);
        setCollection(data.collection || collection);
        setAssets(data.assets || []);
        setPageTotal((data.assets || []).length);
      } else {
        await refresh();
      }
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      if (view === 'mine' || (view === 'collection' && collection)) setLoading(false);
    }
  }, [view, collection, loadInstalled, refresh, toast]);

  const loadMore = async () => {
    if (loadingMore || assets.length >= pageTotal) return;
    setLoadingMore(true);
    try {
      const data = await window.electronAPI.assets.list(listParams(assets.length));
      setAssets((prev) => {
        const seen = new Set(prev.map((item) => Number(item.id)));
        return [...prev, ...(data.assets || []).filter((item) => !seen.has(Number(item.id)))];
      });
      setPageTotal(Number(data.total) || assets.length);
      if (data.stats) setStats(data.stats);
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (view !== 'all' && view !== 'featured') return undefined;
    const timer = setTimeout(() => refresh(), keyword ? 260 : 80);
    return () => clearTimeout(timer);
  }, [refresh, view, keyword]);

  useEffect(() => {
    let alive = true;
    Promise.all([
      window.electronAPI.assets.tags().catch(() => ({ tags: [] })),
      window.electronAPI.assets.collections().catch(() => ({ collections: [] })),
    ]).then(([tagData, collectionData]) => {
      if (!alive) return;
      setTagList(tagData.tags || []);
      setCollections(collectionData.collections || []);
    });
    return () => {
      alive = false;
    };
  }, []);

  const switchView = async (next) => {
    setView(next);
    setCollection(null);
    setTag('');
    setLoadError('');
    setDetailId(null);
    setActiveDetail(null);
    if (next === 'mine') {
      setLoading(true);
      try {
        const data = await window.electronAPI.assets.mine();
        setAssets(data.assets || []);
        setPageTotal((data.assets || []).length);
      } catch (err) {
        setLoadError(errorText(err, '加载我的投稿失败，请稍后再试'));
        setAssets([]);
        setPageTotal(0);
      } finally {
        setLoading(false);
      }
      return;
    }
    if (next === 'installed') {
      await loadInstalled();
      return;
    }
    // all / featured 由过滤 effect 统一拉取，避免同一视图重复请求。
  };

  const openCollection = async (item) => {
    setLoading(true);
    setLoadError('');
    try {
      const data = await window.electronAPI.assets.collection(item.slug);
      setCollection(data.collection || item);
      setView('collection');
      setDetailId(null);
      setActiveDetail(null);
      setAssets(data.assets || []);
      setPageTotal((data.assets || []).length);
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!uploadOpen) return undefined;
    const off = window.electronAPI.assets.onUploadProgress?.((progress) => {
      setUploadProgress(progress);
      pushTileProgress(progress);
    });
    return () => {
      off?.();
      setUploadProgress(null);
    };
  }, [uploadOpen, pushTileProgress]);

  const trapUploadFocus = (event) => {
    if (event.key !== 'Tab') return;
    // 焦点循环范围是整个 Sheet（头部关闭键 + 正文 + 页脚按钮）
    const sheet = uploadRef.current?.closest('.sheet');
    const nodes = sheet?.querySelectorAll(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])'
    );
    if (!nodes?.length) return;
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  useEffect(() => {
    if (!uploadOpen) return undefined;
    const onKeyDown = (event) => {
      // Tab 焦点循环：范围是整张 Sheet（关闭键 + 正文 + 页脚按钮）
      if (event.key === 'Tab') {
        trapUploadFocus(event);
        return;
      }
      if (event.key !== 'Escape' || uploading) return;
      event.stopPropagation();
      setUploadOpen(false);
      window.setTimeout(() => {
        if (lastFocusRef.current instanceof HTMLElement) lastFocusRef.current.focus();
        lastFocusRef.current = null;
      }, 0);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [uploadOpen, uploading]);

  useEffect(() => {
    if (!uploadOpen) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [uploadOpen]);


  const visible = useMemo(() => {
    const query = keyword.trim().toLowerCase();
    return assets.filter((asset) => {
      if (kind && asset.kind !== kind) return false;
      if (tag) {
        const list = Array.isArray(asset.tags)
          ? asset.tags
          : String(asset.tags || '').split(',').map((item) => item.trim());
        if (!list.includes(tag)) return false;
      }
      if (view === 'installed') {
        const installed = receipts.some(
          (receipt) => Number(receipt.id) === Number(asset.id) || (receipt.slug && receipt.slug === asset.slug)
        );
        if (!installed) return false;
      }
      if (!query) return true;
      const tagText = Array.isArray(asset.tags) ? asset.tags.join(' ') : String(asset.tags || '');
      return [asset.name, asset.slug, asset.targetPath, asset.description, asset.authorName, tagText]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query));
    });
  }, [assets, keyword, kind, tag, view, receipts]);

  const sorted = useMemo(() => {
    const list = [...visible];
    if (sort === 'downloads') {
      list.sort((a, b) => (Number(b.downloads) || 0) - (Number(a.downloads) || 0));
    } else if (sort === 'rating') {
      list.sort((a, b) => {
        const avgA = Number(a.rating?.average) || Number(a.stars) || 0;
        const avgB = Number(b.rating?.average) || Number(b.stars) || 0;
        return avgB - avgA || (Number(b.ratingCount) || 0) - (Number(a.ratingCount) || 0);
      });
    } else if (sort === 'name') {
      list.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN'));
    } else {
      list.sort((a, b) => assetTime(b) - assetTime(a) || Number(b.id) - Number(a.id));
    }
    return list;
  }, [visible, sort]);

  // 列表一屏 5 条，其余翻页；筛选/排序变化时用 key 派生回到第一页（不写 effect）
  const perPage = 5;
  const filterKey = `${keyword}|\u0000|${kind}|\u0000|${view}|\u0000|${sort}`;
  const [pageState, setPageState] = useState({ key: filterKey, page: 1 });
  const page = pageState.key === filterKey ? pageState.page : 1;
  const setPage = (next) => setPageState({ key: filterKey, page: next });
  const pageCount = Math.max(1, Math.ceil(sorted.length / perPage));
  const pageSafe = Math.min(page, pageCount);
  const pageRows = sorted.slice((pageSafe - 1) * perPage, pageSafe * perPage);

  const localCounts = view !== 'all';
  const counts = useMemo(() => {
    if (!localCounts && stats?.counts) return stats.counts;
    const acc = { map: 0, model: 0, sound: 0, sprite: 0, other: 0 };
    assets.forEach((asset) => {
      if (acc[asset.kind] === undefined) acc.other += 1;
      else acc[asset.kind] += 1;
    });
    return acc;
  }, [assets, stats, localCounts]);

  const overallCount = useMemo(() => {
    if (!localCounts && stats?.counts) {
      return Object.values(stats.counts).reduce((sum, value) => sum + Number(value || 0), 0);
    }
    return localCounts ? assets.length : pageTotal;
  }, [assets, localCounts, pageTotal, stats]);

  const receiptByAsset = useMemo(() => {
    const map = new Map();
    receipts.forEach((receipt) => {
      map.set(Number(receipt.id), receipt);
      if (receipt.slug) map.set(`slug:${receipt.slug}`, receipt);
    });
    return map;
  }, [receipts]);

  const getReceipt = (asset) =>
    receiptByAsset.get(Number(asset.id)) || (asset.slug ? receiptByAsset.get(`slug:${asset.slug}`) : null);

  useEffect(() => {
    if (detailId == null) return undefined;
    let alive = true;
    window.electronAPI.assets
      .detail(detailId)
      .then((data) => {
        if (alive) setActiveDetail(data?.asset || null);
      })
      .catch(() => {
        if (alive) setActiveDetail(null);
      });
    return () => {
      alive = false;
    };
  }, [detailId, detailNonce]);

  const applyDetailPatch = (asset, patch) => {
    if (!asset) return asset;
    if (patch.rating) return { ...asset, rating: patch.rating };
    if (patch.commentDelta) {
      return { ...asset, commentCount: Math.max(0, Number(asset.commentCount || 0) + patch.commentDelta) };
    }
    return asset;
  };

  const handleDetailChanged = (patch) => {
    if (!patch) return;
    setActiveDetail((prev) => (prev && Number(prev.id) === Number(detailId) ? applyDetailPatch(prev, patch) : prev));
    setAssets((prev) => prev.map((item) => (Number(item.id) === Number(detailId) ? applyDetailPatch(item, patch) : item)));
  };

  const openUpload = (event) => {
    const trigger = event?.currentTarget;
    lastFocusRef.current =
      trigger instanceof HTMLElement ? trigger : document.activeElement;
    setForm((prev) => ({ ...prev, assetId: null, changelog: '' }));
    setFormError(null);
    setUploadMode('files');
    setPickedFiles([]);
    setCover(null);
    setUploadProgress(null);
    setUploadOpen(true);
    window.setTimeout(() => {
      uploadRef.current?.querySelector('button, input')?.focus();
    }, 40);
  };

  const closeUpload = () => {
    if (uploading) return;
    setFormError(null);
    setUploadOpen(false);
    window.setTimeout(() => {
      if (lastFocusRef.current instanceof HTMLElement) lastFocusRef.current.focus();
      lastFocusRef.current = null;
    }, 0);
  };

  const handleInstall = async (asset) => {
    if (!settings?.esfModDir) {
      toast('先设置游戏目录，再安装资源', 'error');
      onOpenSettings?.();
      return;
    }
    setInstallingId(asset.id);
    try {
      const result = await window.electronAPI.assets.install(asset.id);
      const files = result.files || [];
      const target = files[0]?.path || result.targetPath || '模组目录';
      toast(
        `已安装 ${files.length || 1} 个文件到 ${target}（${formatBytes(result.bytes)}${result.backedUp ? '，原文件已备份' : ''}）`,
        'ok'
      );
      await loadReceipts();
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setInstallingId(null);
    }
  };

  const openNewVersion = (asset) => {
    lastFocusRef.current = document.activeElement;
    setForm({
      kind: asset.kind,
      name: asset.name,
      version: '',
      targetPath: '',
      description: asset.description || '',
      tags: asset.tags || '',
      compat: asset.compat || 'all',
      changelog: '',
      assetId: asset.id,
    });
    setUploadMode('folder');
    setPickedFiles([]);
    setCover(null);
    setUploadProgress(null);
    setFormError(null);
    setUploadOpen(true);
    window.setTimeout(() => {
      uploadRef.current?.querySelector('button, input')?.focus();
    }, 40);
  };

  const openAuthor = async (asset) => {
    if (!asset?.authorId) return;
    try {
      const data = await window.electronAPI.assets.author(asset.authorId);
      setAuthorModal(data);
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    }
  };

  const openEditAsset = (asset) => {
    setEditAsset(asset);
    setEditForm({
      name: asset.name || '',
      description: asset.description || '',
      tags: Array.isArray(asset.tags) ? asset.tags.join(', ') : String(asset.tags || ''),
      compat: asset.compat || 'all',
    });
    setEditError('');
  };

  const closeEditAsset = () => {
    if (editSaving) return;
    setEditAsset(null);
    setEditError('');
  };

  const saveEditAsset = async () => {
    if (!editAsset || editSaving) return;
    const name = editForm.name.trim();
    const tags = editForm.tags.split(/[,，]/).map((item) => item.trim()).filter(Boolean);
    if (!name) {
      setEditError('资源名称不能为空');
      return;
    }
    if (tags.length > 6) {
      setEditError('标签最多 6 个');
      return;
    }
    if (tags.some((item) => item.length > 16)) {
      setEditError('每个标签最多 16 个字');
      return;
    }
    setEditSaving(true);
    setEditError('');
    try {
      const data = await window.electronAPI.assets.update(editAsset.id, {
        name,
        description: editForm.description.trim(),
        tags: tags.join(','),
        compat: editForm.compat,
      });
      const updated = data?.asset || null;
      toast('资源信息已更新', 'ok');
      setEditAsset(null);
      if (updated) {
        setActiveDetail((prev) => (prev && Number(prev.id) === Number(updated.id) ? { ...prev, ...updated } : prev));
        setAssets((prev) => prev.map((item) => (Number(item.id) === Number(updated.id) ? { ...item, ...updated } : item)));
      }
      setDetailNonce((value) => value + 1);
      await reloadList();
    } catch (err) {
      setEditError(errorText(err, '保存失败，请稍后再试'));
    } finally {
      setEditSaving(false);
    }
  };

  const handleUninstall = async (asset) => {
    const receipt = getReceipt(asset);
    if (!receipt) return;
    setUninstallingId(asset.id);
    try {
      const result = await window.electronAPI.assets.uninstall(receipt.id);
      toast('已卸载，处理 ' + ((result.files || []).length || 0) + ' 个文件', 'ok');
      if (view === 'installed') await loadInstalled();
      else await loadReceipts();
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setUninstallingId(null);
    }
  };

  const handleDeleteAsset = async (asset) => {
    const ok = await askConfirm({
      title: `删除「${asset.name}」？`,
      message: '已安装的副本不会被删除。',
      confirmText: '删除资源',
    });
    if (!ok) return;
    try {
      await window.electronAPI.assets.remove(asset.id);
      toast('资源已删除', 'ok');
      setDetailId(null);
      setActiveDetail(null);
      await reloadList();
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    }
  };

  const handleToggleHidden = async (asset) => {
    const nextHidden = !asset.hidden;
    if (nextHidden) {
      const ok = await askConfirm({
        title: `下架「${asset.name}」？`,
        message: '下架后资源库不再展示它，已安装的副本不受影响。',
        confirmText: '下架',
      });
      if (!ok) return;
    }
    try {
      await window.electronAPI.assets.setHidden(asset.id, nextHidden);
      toast(nextHidden ? '已下架，只有你和管理员能看到' : '已重新上架', 'ok');
      setDetailNonce((value) => value + 1);
      await reloadList();
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    }
  };

  const handleRestore = async (asset) => {
    const receipt = getReceipt(asset);
    if (!receipt) return;
    setRestoringId(asset.id);
    try {
      const result = await window.electronAPI.assets.restore(receipt.id);
      toast(`已恢复 ${(result.files || []).length} 个原文件`, 'ok');
      if (view === 'installed') await loadInstalled();
      else await loadReceipts();
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setRestoringId(null);
    }
  };

  const pickedTotal = pickedFiles.reduce((sum, file) => sum + (Number(file.size) || 0), 0);

  const mergePicked = (items) => {
    setPickedFiles((prev) => {
      const merged = prev.slice();
      for (const item of items || []) {
        if (merged.length >= 8) break;
        if (!merged.some((file) => file.path === item.path)) merged.push(item);
      }
      return merged;
    });
    setFormError(null);
  };

  const pickFiles = async () => {
    if (picking || uploading) return;
    setPicking(true);
    try {
      const items = await window.electronAPI.assets.pick(form.kind);
      mergePicked(items);
    } catch (err) {
      if (err.code !== 'CANCELED') toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setPicking(false);
    }
  };

  const dropFiles = async (event) => {
    event.preventDefault();
    setDragOver(false);
    if (uploading || picking || uploadMode !== 'files') return;
    const dropped = Array.from(event.dataTransfer?.files || []);
    if (!dropped.length) return;
    const paths = dropped
      .map((file) => window.electronAPI.assets.pathForFile(file))
      .filter(Boolean);
    if (!paths.length) {
      toast('没有读取到文件路径，请改用「选择文件」', 'error');
      return;
    }
    setPicking(true);
    try {
      const items = await window.electronAPI.assets.addDropped(paths, form.kind);
      mergePicked(items);
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setPicking(false);
    }
  };

  const removePicked = (id) => setPickedFiles((prev) => prev.filter((file) => file.id !== id));

  const submit = async () => {
    if (uploading) return;
    if (!form.name.trim()) {
      setFormError({ field: 'name', message: '请填写资源名称后再提交' });
      nameRef.current?.focus();
      return;
    }
    if (uploadMode === 'files' && !pickedFiles.length) {
      toast('先选择要上传的文件', 'error');
      return;
    }
    if (uploadMode === 'files' && pickedFiles.length === 1 && !form.targetPath.trim() && form.kind !== 'map') {
      setFormError({ field: 'targetPath', message: '单个文件需要填写落地路径' });
      targetPathRef.current?.focus();
      return;
    }
    if (form.assetId && !form.version.trim()) {
      setFormError({ field: 'version', message: '请填写新版本号后再提交' });
      versionRef.current?.focus();
      return;
    }

    setFormError(null);
    setUploading(true);
    setUploadProgress({ phase: 'prepare', current: 0, total: 0 });
    const uploadId = 'up-' + Date.now() + '-' + Math.random().toString(16).slice(2);
    const request = window.electronAPI.assets.upload({
      uploadId,
      mode: uploadMode,
      fileIds: uploadMode === 'files' ? pickedFiles.map((file) => file.id) : undefined,
      assetId: form.assetId || undefined,
      kind: form.kind,
      name: form.name.trim(),
      version: form.version.trim() || '1.0.0',
      targetPath: form.targetPath.trim() || undefined,
      description: form.description.trim() || undefined,
      tags: form.tags.trim() || undefined,
      compat: form.compat,
      changelog: form.changelog.trim() || undefined,
      coverBase64: cover?.base64,
      coverName: cover?.name,
      coverMime: cover?.mime,
    });
    const session = {
      id: uploadId,
      mode: uploadMode,
      promise: request,
      files:
        uploadMode === 'files'
          ? pickedFiles.map((file) => ({ id: file.id, name: file.name, size: file.size }))
          : [{ id: 'package', name: uploadMode === 'folder' ? '整个文件夹' : 'ZIP 压缩包', size: 0 }],
    };
    sessionRef.current = session;
    setUploadSession(session);
    try {
      const result = await request;
      const asset = result.asset || result;

      toast(
        asset.status === 'approved'
          ? `已上架：${asset.name}`
          : `已提交审核：${asset.name}，等管理员通过后其他玩家可见`,
        'ok'
      );
      setFormError(null);
      setUploadOpen(false);
      window.setTimeout(() => {
        if (lastFocusRef.current instanceof HTMLElement) lastFocusRef.current.focus();
        lastFocusRef.current = null;
      }, 0);
      if (asset.status === 'approved') setDetailId(asset.id);
      setForm({
        kind: 'model',
        name: '',
        version: '1.0.0',
        targetPath: '',
        description: '',
        tags: '',
        compat: 'all',
        changelog: '',
        assetId: null,
      });
      setUploadMode('files');
      setPickedFiles([]);
      setCover(null);
      if (asset.status === 'approved') await reloadList();
      else await switchView('mine');
    } catch (err) {
      if (err.code === 'CANCELED') {
        toast('已取消上传，请重新选择文件');
        setPickedFiles([]);
      } else {
        toast(errorText(err, '操作没成功，请稍后再试'), 'error');
      }
    } finally {
      setUploading(false);
      setUploadSession(null);
      sessionRef.current = null;
      tileProgressRef.current.clear();
    }
  };

  // 取消上传：真的把主进程那次请求掐掉，不是只关界面
  const cancelUpload = async () => {
    const session = sessionRef.current;
    if (!session || cancelling) return;
    setCancelling(true);
    try {
      await window.electronAPI.assets.uploadCancel?.(session.id);
    } catch (err) {
      toast(errorText(err, '取消失败，请重试'), 'error');
      setCancelling(false);
    }
  };

  // 每个文件的状态来自主进程上报的真实字节进度
  const fileStateOf = (index) => {
    if (!uploading) return { text: '待上传', tone: 'idle' };
    if (!uploadProgress) return { text: '准备中', tone: 'idle' };
    if (uploadProgress.phase === 'prepare') return { text: '准备中', tone: 'idle' };
    if (uploadProgress.phase === 'done') return { text: '已完成', tone: 'done' };
    const detail = (uploadProgress.files || [])[index];
    if (!detail || !detail.total) return { text: '等待中', tone: 'idle' };
    if (detail.sent >= detail.total) return { text: '已完成', tone: 'done' };
    if (detail.sent > 0) {
      return { text: '上传中 ' + Math.round((detail.sent / detail.total) * 100) + '%', tone: 'active' };
    }
    return { text: '等待中', tone: 'idle' };
  };

  // 上传状态提示：Sheet 页脚说明 + 上传区状态行共用这一份文案
  const uploadStatusText =
    uploading && uploadProgress
      ? uploadProgress.phase === 'prepare'
        ? '正在打包上传…'
        : uploadProgress.phase === 'upload'
          ? '正在上传 ' + (uploadProgress.percent || 0) + '%'
          : '上传完成，正在校验…'
      : uploadMode === 'files'
        ? pickedFiles.length
          ? pickedFiles.length + ' 个文件 · ' + formatBytes(pickedTotal) + ' · 一次请求整批上传'
          : ''
        : uploadMode === 'folder'
          ? '整包保留相对路径'
          : 'ZIP 会先解压再上传';

  if (view === 'techniques') {
    return <TechniqueAtlas viewTabs={ASSET_VIEW_TABS} onSwitchView={switchView} />;
  }

  return (
    <>
      <ResourceGallery
        viewTabs={ASSET_VIEW_TABS}
        view={view}
        onSwitchView={switchView}
        collection={collection}
        assets={assets}
        pageRows={pageRows}
        pageTotal={pageTotal}
        counts={counts}
        overallCount={overallCount}
        loading={loading}
        loadError={loadError}
        loadingMore={loadingMore}
        onLoadMore={loadMore}
        keyword={keyword}
        setKeyword={setKeyword}
        kind={kind}
        setKind={setKind}
        tag={tag}
        setTag={setTag}
        tagList={tagList}
        sort={sort}
        setSort={setSort}
        collections={collections}
        onOpenCollection={openCollection}
        conflicts={conflicts}
        pageSafe={pageSafe}
        pageCount={pageCount}
        setPage={setPage}
        onRefresh={reloadList}
        openUpload={openUpload}
        settings={settings}
        onOpenSettings={onOpenSettings}
        receipts={receipts}
        openId={detailId}
        onOpenDetail={(id) => setDetailId(Number(id))}
        onCloseDetail={() => { setDetailId(null); setActiveDetail(null); }}
        detailAsset={activeDetail}
        installingId={installingId}
        restoringId={restoringId}
        uninstallingId={uninstallingId}
        onInstall={handleInstall}
        onRestore={handleRestore}
        onUninstall={handleUninstall}
        onDetailChanged={handleDetailChanged}
        onEditAsset={openEditAsset}
        onNewVersion={openNewVersion}
        onDeleteAsset={handleDeleteAsset}
        onToggleHidden={handleToggleHidden}
        onOpenAuthor={openAuthor}
        assetUrl={assetUrl}
        toast={toast}
        user={user}
      />

      {authorModal ? (
        <Sheet
          open
          size="sm"
          eyebrow={
            <Avatar user={{ gameName: authorModal.author?.gameName || authorModal.author?.username || '?' }} size="md" />
          }
          title={authorModal.author?.gameName || authorModal.author?.username || '作者'}
          subtitle={`${authorModal.assets?.length || 0} 个资源 · 共 ${formatNumber((authorModal.assets || []).reduce((sum, item) => sum + Number(item.downloads || 0), 0))} 次下载`}
          onClose={() => setAuthorModal(null)}
        >
          <div className="asset-author-list">
              {(authorModal.assets || []).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setAuthorModal(null);
                    setActiveDetail(null);
                    setDetailId(item.id);
                  }}
                >
                  <span className={`asset-thumb asset-thumb--${item.kind}`}>
                    <Icon name={KIND_META[item.kind]?.icon || 'spark'} size={15} />
                  </span>
                  <span>
                    <b>{item.name}</b>
                    <em>v{item.version} · {formatNumber(item.downloads)} 下载</em>
                  </span>
                </button>
              ))}
              {!authorModal.assets?.length ? <p>这个作者还没有已上架资源。</p> : null}
          </div>
        </Sheet>
      ) : null}

      {uploadOpen
        ? createPortal(
            <Sheet
              open
              size="lg"
              className="asset-upload-modal"
              title={form.assetId ? '发布新版本' : '上传资源'}
              subtitle={
                form.assetId
                  ? `当前资源：${form.name}。新版本审核通过后才会替换线上版本。`
                  : '作者提交后由管理员审核，通过后才会出现在资源库。'
              }
              onClose={closeUpload}
              note={uploadStatusText}
              actions={
                <>
                  {formError ? (
                    <span id="asset-upload-error" className="asset-upload-error" role="alert">
                      {formError.message}
                    </span>
                  ) : null}
                  {uploading ? (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={cancelUpload}
                      disabled={cancelling}
                    >
                      {cancelling ? '正在取消…' : '取消上传'}
                    </button>
                  ) : (
                    <button type="button" className="btn btn-ghost" onClick={closeUpload}>
                      取消
                    </button>
                  )}

                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={submit}
                    disabled={uploading || (uploadMode === 'files' && !pickedFiles.length)}
                  >
                    {uploading ? <span className="spinner" /> : <Icon name="folder" size={15} />}
                    {uploading
                      ? '上传中…'
                      : uploadMode === 'files'
                        ? pickedFiles.length
                          ? `提交 ${pickedFiles.length} 个文件 · ${formatBytes(pickedTotal)}`
                          : '选择文件并提交'
                        : uploadMode === 'folder'
                          ? '选择文件夹并提交'
                          : '选择 ZIP 并提交'}
                  </button>
                </>
              }
            >
              <div className="asset-upload-grid" ref={uploadRef}>
                  {!form.assetId ? (
                    <div className="field asset-upload-span">
                      <span className="field-label">上传方式</span>
                      <div className="asset-mode-seg" role="group" aria-label="上传方式">
                        {UPLOAD_MODE_OPTIONS.map((item) => (
                          <button
                            key={item.value}
                            type="button"
                            className={'asset-mode-btn' + (uploadMode === item.value ? ' is-active' : '')}
                            aria-pressed={uploadMode === item.value}
                            onClick={() => setUploadMode(item.value)}
                          >
                            {item.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className="field">
                    <span className="field-label" id="asset-upload-kind-label">类型</span>
                    <div className="field-input field-input--select">
                      <SelectMenu
                        value={form.kind}
                        options={KIND_OPTIONS}
                        onChange={(value) => setForm((prev) => ({ ...prev, kind: value, targetPath: '' }))}
                        ariaLabel="资源类型"
                        className="asset-upload-kind"
                        buttonClassName="select-menu-trigger--field"
                      />
                    </div>
                  </div>

                  <label className="field">
                    <span className="field-label">名称</span>
                    <div className={`field-input${formError?.field === 'name' ? ' has-error' : ''}`}>
                      <input
                        ref={nameRef}
                        type="text"
                        value={form.name}
                        placeholder={form.kind === 'map' ? '例如：猿影森林' : '悟空新模型'}
                        aria-invalid={formError?.field === 'name'}
                        aria-describedby={formError?.field === 'name' ? 'asset-upload-error' : undefined}
                        onChange={(event) => {
                          setForm((prev) => ({ ...prev, name: event.target.value }));
                          if (formError?.field === 'name') setFormError(null);
                        }}
                      />
                    </div>
                  </label>

                  <label className="field">
                    <span className="field-label">版本</span>
                    <div className={`field-input${formError?.field === 'version' ? ' has-error' : ''}`}>
                      <input
                        ref={versionRef}
                        type="text"
                        value={form.version}
                        placeholder="1.0.0"
                        aria-invalid={formError?.field === 'version'}
                        aria-describedby={formError?.field === 'version' ? 'asset-upload-error' : undefined}
                        onChange={(event) => {
                          setForm((prev) => ({ ...prev, version: event.target.value }));
                          if (formError?.field === 'version') setFormError(null);
                        }}
                      />
                    </div>
                  </label>

                  {uploadMode === 'files' && pickedFiles.length <= 1 ? (
                    <label className="field asset-upload-span">
                      <span className="field-label">落地路径</span>
                      <div className={`field-input${formError?.field === 'targetPath' ? ' has-error' : ''}`}>
                        <Icon name="folder" size={15} />
                        <input
                          ref={targetPathRef}
                          type="text"
                          value={form.targetPath}
                          placeholder={assetPathPlaceholder(form.kind)}
                          aria-invalid={formError?.field === 'targetPath'}
                          aria-describedby={formError?.field === 'targetPath' ? 'asset-upload-error' : undefined}
                          onChange={(event) => {
                            setForm((prev) => ({ ...prev, targetPath: event.target.value }));
                            if (formError?.field === 'targetPath') setFormError(null);
                          }}
                        />
                      </div>
                    </label>
                  ) : null}

                  {uploadMode === 'files' ? (
                    <div
                      className={'field asset-upload-span asset-drop' + (dragOver ? ' is-over' : '')}
                      onDragOver={(event) => {
                        event.preventDefault();
                        if (!uploading) setDragOver(true);
                      }}
                      onDragLeave={(event) => {
                        if (!event.currentTarget.contains(event.relatedTarget)) setDragOver(false);
                      }}
                      onDrop={dropFiles}
                    >
                      <span className="field-label">
                        上传文件
                        <em className="asset-upload-count">
                          {pickedFiles.length}/8
                          {pickedFiles.length ? ` · ${formatBytes(pickedTotal)}` : ''}
                        </em>
                      </span>
                      {pickedFiles.length ? (
                        <ul className="asset-upload-files">
                          {pickedFiles.map((file, index) => {
                            const state = fileStateOf(index);
                            return (
                              <li key={file.id} className={'asset-upload-file is-' + state.tone}>
                                <span className="asset-upload-file-index">{String(index + 1).padStart(2, '0')}</span>
                                <span className="asset-upload-file-main">
                                  <b title={file.path}>{file.name}</b>
                                  <em>{formatBytes(file.size)}</em>
                                </span>
                                <span className="asset-upload-file-state">{state.text}</span>
                                <button
                                  type="button"
                                  className="asset-upload-file-remove"
                                  aria-label={'移除 ' + file.name}
                                  onClick={() => removePicked(file.id)}
                                  disabled={uploading}
                                >
                                  <Icon name="close" size={13} />
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      ) : (
                        <p className="asset-upload-empty">
                          {dragOver ? '松开即可加入列表' : '把文件拖到这里，或点下方「选择文件」'}
                        </p>
                      )}
                      <div className="asset-picked-actions">
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={pickFiles}
                          disabled={picking || uploading}
                        >
                          <Icon name="folder" size={14} />
                          {picking ? '选择中…' : pickedFiles.length ? '继续选择' : '选择文件'}
                        </button>
                        {pickedFiles.length ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            onClick={() => setPickedFiles([])}
                            disabled={uploading}
                          >
                            清空
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ) : null}

                  <label className="field asset-upload-span">
                    <span className="field-label">说明（可选）</span>
                    <div className="field-input">
                      <input
                        type="text"
                        value={form.description}
                        placeholder={form.kind === 'map' ? '地图人数、模式与注意事项' : '替换默认模型 / 音效说明'}
                        onChange={(event) => setForm((prev) => ({ ...prev, description: event.target.value }))}
                      />
                    </div>
                  </label>

                  <label className="field">
                    <span className="field-label">标签</span>
                    <div className="field-input">
                      <input
                        type="text"
                        value={form.tags}
                        placeholder="悟空, 超赛, 模型"
                        onChange={(event) => setForm((prev) => ({ ...prev, tags: event.target.value }))}
                      />
                    </div>
                    <span className="field-hint">逗号分隔，最多 6 个</span>
                  </label>

                  <div className="field">
                    <span className="field-label">兼容整合包</span>
                    <div className="field-input field-input--select">
                      <SelectMenu
                        value={form.compat}
                        options={COMPAT_OPTIONS}
                        onChange={(value) => setForm((prev) => ({ ...prev, compat: value }))}
                        ariaLabel="兼容整合包"
                        buttonClassName="select-menu-trigger--field"
                      />
                    </div>
                  </div>

                  {form.assetId ? (
                    <label className="field asset-upload-span">
                      <span className="field-label">这个版本改了什么</span>
                      <div className="field-input">
                        <input
                          type="text"
                          value={form.changelog}
                          placeholder="例：修复贴图丢失，补了 3 张 .bmp"
                          onChange={(event) => setForm((prev) => ({ ...prev, changelog: event.target.value }))}
                        />
                      </div>
                    </label>
                  ) : null}

                  <div className="field asset-upload-span">
                    <span className="field-label">封面（可选，支持 GIF / 动态 WebP）</span>
                    <div className="cover-picker">
                      {cover ? (
                        <img className="cover-preview" src={cover.preview} alt="封面预览" />
                      ) : (
                        <span className="cover-empty">
                          <Icon name="image" size={16} /> 还没有封面
                        </span>
                      )}

                      <div className="cover-actions">
                        <button type="button" className="btn btn-ghost btn-sm" onClick={pickCover}>
                          <Icon name="image" size={14} /> {cover ? '更换封面' : '选择封面'}
                        </button>
                        {cover ? (
                          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setCover(null)}>
                            移除
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>

                {uploading && uploadSession ? (
                  <div className="asset-upload-live" role="group" aria-label="上传进度">
                    <div className="asset-upload-tray">
                      <UploadTray
                        files={uploadSession.files}
                        upload={uploadTileFile}
                        locale="zh"
                        size={64}
                        gap={8}
                        maxSize={256 * 1024 * 1024}
                        reducedMotion={reducedMotion}
                        haptics={false}
                      />
                    </div>
                    <div className="asset-upload-status">
                      <span role="status" aria-live="polite">{uploadStatusText}</span>
                      {uploadProgress && uploadProgress.phase === 'upload' && uploadProgress.total ? (
                        <span className="asset-upload-status-meta">
                          {uploadProgress.percent || 0}% · {formatSpeed(uploadProgress.speed)} ·{' '}
                          {formatBytes(uploadProgress.sent || 0)} / {formatBytes(uploadProgress.total)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                ) : null}

            </Sheet>,
            document.body
          )
        : null}

      {editAsset ? (
        <Sheet
          open
          size="md"
          className="asset-edit-modal"
          title="编辑资源信息"
          subtitle={'修改「' + editAsset.name + '」的名称、说明、标签与兼容整合包；封面与文件版本不变。'}
          onClose={closeEditAsset}
          note="名称、说明、标签和兼容信息会立即更新；已有资源本轮不支持更换封面。"
          actions={
            <>
              {editError ? <span className="asset-upload-error" role="alert">{editError}</span> : null}
              <button type="button" className="btn btn-ghost" onClick={closeEditAsset} disabled={editSaving}>取消</button>
              <button type="button" className="btn btn-primary" onClick={saveEditAsset} disabled={editSaving}>
                {editSaving ? <span className="spinner" /> : <Icon name="check" size={14} />}
                {editSaving ? '保存中…' : '保存修改'}
              </button>
            </>
          }
        >
          <div className="asset-edit-grid">
            <label className="field asset-upload-span">
              <span className="field-label">名称</span>
              <div className="field-input">
                <input
                  type="text"
                  value={editForm.name}
                  maxLength={64}
                  aria-label="资源名称"
                  onChange={(event) => {
                    setEditForm((prev) => ({ ...prev, name: event.target.value }));
                    if (editError) setEditError('');
                  }}
                />
              </div>
            </label>
            <label className="field asset-upload-span">
              <span className="field-label">说明（最多 500 字）</span>
              <div className="field-input field-input--area">
                <textarea
                  rows={4}
                  maxLength={500}
                  value={editForm.description}
                  aria-label="资源说明"
                  placeholder="一句话介绍这个资源的玩法、替换内容或注意事项"
                  onChange={(event) => setEditForm((prev) => ({ ...prev, description: event.target.value }))}
                />
              </div>
            </label>
            <label className="field">
              <span className="field-label">标签</span>
              <div className="field-input">
                <input
                  type="text"
                  value={editForm.tags}
                  maxLength={255}
                  aria-label="资源标签"
                  placeholder="悟空, 超赛, 模型"
                  onChange={(event) => setEditForm((prev) => ({ ...prev, tags: event.target.value }))}
                />
              </div>
              <span className="field-hint">逗号分隔，最多 6 个，每个不超过 16 字</span>
            </label>
            <div className="field">
              <span className="field-label">兼容整合包</span>
              <div className="field-input field-input--select">
                <SelectMenu
                  value={editForm.compat}
                  options={COMPAT_OPTIONS}
                  onChange={(value) => setEditForm((prev) => ({ ...prev, compat: value }))}
                  ariaLabel="兼容整合包"
                  buttonClassName="select-menu-trigger--field"
                />
              </div>
            </div>
          </div>
        </Sheet>
      ) : null}
    </>
  );
}
