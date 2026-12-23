import { useCallback, useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import Avatar from './Avatar';
import { askConfirm, askText } from '../lib/dialog';
import AdminServers from './AdminServers';
import AdminRanks from './AdminRanks';
import AdminReports from './AdminReports';
import {
  formatBytes,
  formatDuration,
  formatNumber,
  formatRelative,
  isAdminRole,
  isOwner,
  isStaff,
  roleLabel,
} from '../lib/format';
import { errorText } from '../lib/errorText';

/* 头衔色是「数据色」：颜色值由 <input type="color"> 选、随管理台落库，
   浏览器只接受真实 hex 字面量，所以这里不进设计令牌，只在本地定义一次。 */
const DEFAULT_TITLE_COLOR = '#FF8A1F';

const ROLE_OPTIONS = [
  { value: 'user', label: '玩家' },
  { value: 'creator', label: '作者' },
  { value: 'ops', label: '运营' },
  { value: 'admin', label: '管理员' },
];

const ROLE_FILTERS = [{ value: '', label: '全部角色' }, ...ROLE_OPTIONS, { value: 'owner', label: '所有者' }];

const ACTION_LABELS = {
  'user.role': '调整角色',
  'user.ban': '封禁账号',
  'user.unban': '解封账号',
  'user.kick': '强制下线',
  'asset.upload': '上传资源',
  'asset.approve': '通过资源',
  'asset.reject': '驳回资源',
  'asset.pending': '打回待审',
  'asset.delete': '删除资源',
  'owner.transfer': '转让所有权',
  'server.add': '登记服务器',
  'server.disable': '下架服务器',
  /* 治理动作：以前没有 label，审计表里直接露出 moderation.mute 这样的原键 */
  'moderation.warn': '警告玩家',
  'moderation.mute': '禁言玩家',
  'moderation.ban': '封禁玩家',
  'moderation.dismiss': '驳回举报',
  'moderation.revoke.warn': '撤销警告',
  'moderation.revoke.mute': '解除禁言',
  'moderation.revoke.ban': '解除封禁',
  'rank.update': '调整格斗等级',
  'user.reset_password': '重置密码',
  'user.delete': '删除账号',
  'invite.create': '生成邀请码',
  'invite.toggle': '启停邀请码',
  'invite.disable': '作废邀请码',
  'platform.update': '更新平台设置',
};

function actionTone(action) {
  if (action.endsWith('.ban') || action.endsWith('.reject') || action.endsWith('.delete')) return 'bad';
  if (action.startsWith('moderation.revoke')) return 'good';
  if (action.endsWith('.approve') || action.endsWith('.unban')) return 'good';
  if (action === 'owner.transfer') return 'warn';
  return 'neutral';
}

/**
 * 管理台：概览 + 玩家权限 + 资源审核 + 审计日志 + 开发者工具。
 * 运营能进；改角色/审计/开发者工具只给管理员；转让所有权只给所有者。
 */
export default function AdminPanel({
  user,
  settings,
  appInfo,
  backend,
  toast,
  titles = [],
  onTitlesChanged,
  onRanksChanged,
  onOpenSettings,
  onLogout,
  consoleUrl,
}) {
  const staff = isStaff(user?.role);

  // 能力矩阵：服务端有就按能力显示；连的是老服务端（没有这个接口）就按角色判断，行为和以前一样
  const [caps, setCaps] = useState(null);
  useEffect(() => {
    let alive = true;
    window.electronAPI.admin
      .capabilities?.()
      .then((data) => {
        if (alive && data && Array.isArray(data.capabilities)) setCaps(data);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const can = (capability, fallback) => (caps ? caps.capabilities.includes(capability) : fallback);

  const canAssign = can('users.role', isAdminRole(user?.role));
  const canResetPassword = can('users.reset_password', isAdminRole(user?.role));
  const canDeleteUser = can('users.delete', isOwner(user?.role));
  const canManageInvites = can('invites.manage', isOwner(user?.role));
  // 审计这一路主进程只放管理员（和值班台的 logs.view 口径不同），先不动
  const canSeeAudit = isAdminRole(user?.role);
  const owner = isOwner(user?.role);
  const titleById = new Map(titles.map((item) => [Number(item.id), item]));

  const [overview, setOverview] = useState(null);
  const [users, setUsers] = useState([]);
  const [total, setTotal] = useState(0);
  const [pendingAssets, setPendingAssets] = useState([]);
  const [pendingVersions, setPendingVersions] = useState([]);
  const [assetReports, setAssetReports] = useState([]);
  const [hiddenAssets, setHiddenAssets] = useState([]);
  const [adminCollections, setAdminCollections] = useState([]);
  const [assetTab, setAssetTab] = useState('assets');
  const [keyword, setKeyword] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const serversRef = useRef(null);
  const [busyId, setBusyId] = useState(null);

  const [audit, setAudit] = useState({ logs: [], total: 0 });
  const [auditAction, setAuditAction] = useState('');
  const [auditLoading, setAuditLoading] = useState(false);

  const [occupancy, setOccupancy] = useState(null);
  const [occupancyLoading, setOccupancyLoading] = useState(false);

  const [invites, setInvites] = useState({ required: false, codes: [] });
  const [invitesLoading, setInvitesLoading] = useState(false);
  const [inviteBusy, setInviteBusy] = useState(false);

  const [platform, setPlatform] = useState(null);
  const [platformForm, setPlatformForm] = useState({ notice: '', maintenance: false, maintenanceText: '' });
  const [platformSaving, setPlatformSaving] = useState(false);
  const [titleForm, setTitleForm] = useState({ name: '', color: DEFAULT_TITLE_COLOR, rank: 0 });
  const [titleBusy, setTitleBusy] = useState(false);

  const [transferId, setTransferId] = useState('');
  const [transferring, setTransferring] = useState(false);
  const [openSection, setOpenSection] = useState('');
  const [opsEvents, setOpsEvents] = useState([]);
  const [opsLoading, setOpsLoading] = useState(false);
  const [opsSeenId, setOpsSeenId] = useState(() => {
    try {
      return Number(localStorage.getItem('esf:ops:seen') || 0);
    } catch {
      return 0;
    }
  });

  const onStackClick = (event) => {
    const head = event.target.closest('.admin-section-head');
    if (!head) return;
    if (event.target.closest('input, select, textarea, button, a, .admin-filters')) return;
    const holder = head.closest('[data-key]');
    if (!holder) return;
    const key = holder.dataset.key;
    setOpenSection((current) => (current === key ? '' : key));
  };

  const refresh = useCallback(async () => {
    if (!staff) return;
    setLoading(true);
    try {
      const [summary, list, pending, versions, reports, collections, hidden] = await Promise.all([
        window.electronAPI.admin.overview(),
        window.electronAPI.admin.users({
          q: keyword.trim() || undefined,
          role: roleFilter || undefined,
          limit: 30,
        }),
        window.electronAPI.admin.assets('pending'),
        window.electronAPI.admin.assetVersions('pending').catch(() => ({ versions: [] })),
        window.electronAPI.admin.assetReports('open').catch(() => ({ reports: [] })),
        window.electronAPI.admin.collections().catch(() => ({ collections: [] })),
        window.electronAPI.admin.assets('hidden').catch(() => ({ assets: [] })),
      ]);
      setOverview(summary);
      setUsers(list.users || []);
      setTotal(list.total || 0);
      setPendingAssets(pending.assets || []);
      setPendingVersions(versions.versions || []);
      setAssetReports(reports.reports || []);
      setAdminCollections(collections.collections || []);
      setHiddenAssets(hidden.assets || []);
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setLoading(false);
    }
  }, [staff, keyword, roleFilter, toast]);

  useEffect(() => {
    const timer = setTimeout(() => refresh(), 200);
    return () => clearTimeout(timer);
  }, [refresh]);

  const loadOpsEvents = useCallback(async () => {
    if (!staff) return;
    setOpsLoading(true);
    try {
      const data = await window.electronAPI.admin.pullEvents();
      setOpsEvents(data.events || []);
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setOpsLoading(false);
    }
  }, [staff, toast]);

  useEffect(() => {
    const timer = setTimeout(() => loadOpsEvents(), 300);
    return () => clearTimeout(timer);
  }, [loadOpsEvents]);

  const markOpsRead = () => {
    const latest = opsEvents.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0);
    try {
      localStorage.setItem('esf:ops:seen', String(latest));
    } catch {
      /* 忽略无法写入 localStorage 的环境 */
    }
    setOpsSeenId(latest);
  };

  const loadAudit = useCallback(async () => {
    if (!canSeeAudit) return;
    setAuditLoading(true);
    try {
      const data = await window.electronAPI.admin.audit({
        action: auditAction || undefined,
        limit: 30,
      });
      setAudit(data);
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setAuditLoading(false);
    }
  }, [canSeeAudit, auditAction, toast]);

  useEffect(() => {
    const timer = setTimeout(() => loadAudit(), 200);
    return () => clearTimeout(timer);
  }, [loadAudit]);

  const loadOccupancy = useCallback(async () => {
    if (!staff) return;
    setOccupancyLoading(true);
    try {
      const data = await window.electronAPI.admin.occupancy();
      setOccupancy(data);
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setOccupancyLoading(false);
    }
  }, [staff, toast]);

  useEffect(() => {
    if (openSection !== 'occupancy') return undefined;
    const timer = setTimeout(() => loadOccupancy(), 0);
    const interval = setInterval(loadOccupancy, 15000);
    return () => {
      clearTimeout(timer);
      clearInterval(interval);
    };
  }, [openSection, loadOccupancy]);

  const loadInvites = useCallback(async () => {
    if (!staff || !canManageInvites) return;
    setInvitesLoading(true);
    try {
      const data = await window.electronAPI.admin.invites();
      setInvites({ required: Boolean(data.required), codes: data.codes || [] });
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setInvitesLoading(false);
    }
  }, [staff, canManageInvites, toast]);

  useEffect(() => {
    if (openSection !== 'invites') return undefined;
    const timer = setTimeout(() => loadInvites(), 0);
    return () => clearTimeout(timer);
  }, [openSection, loadInvites]);

  const toggleInvites = async () => {
    if (inviteBusy) return;
    setInviteBusy(true);
    try {
      const data = await window.electronAPI.admin.inviteToggle(!invites.required);
      setInvites((prev) => ({ ...prev, required: Boolean(data.required) }));
      toast(data.required ? '已开启邀请注册' : '已关闭邀请注册', 'ok');
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setInviteBusy(false);
    }
  };

  const createInvites = async (count) => {
    if (inviteBusy) return;
    setInviteBusy(true);
    try {
      const data = await window.electronAPI.admin.inviteCreate(count);
      toast(`已生成 ${data.codes?.length || 0} 个邀请码`, 'ok');
      await loadInvites();
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setInviteBusy(false);
    }
  };

  const disableInvite = async (code) => {
    if (inviteBusy) return;
    setInviteBusy(true);
    try {
      await window.electronAPI.admin.inviteDisable(code);
      toast(`邀请码 ${code} 已停用`, 'ok');
      await loadInvites();
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setInviteBusy(false);
    }
  };

  const copyInvite = async (code) => {
    try {
      await navigator.clipboard.writeText(code);
      toast(`已复制 ${code}`, 'ok');
    } catch {
      toast('复制失败，请手动选择文本', 'error');
    }
  };

  useEffect(() => {
    if (!staff) return undefined;

    let alive = true;
    window.electronAPI.admin
      .platform()
      .then((data) => {
        if (!alive) return;
        setPlatform(data);
        setPlatformForm({
          notice: data.notice || '',
          maintenance: Boolean(data.maintenance),
          maintenanceText: data.maintenanceText || '',
        });
      })
      .catch(() => {});

    return () => {
      alive = false;
    };
  }, [staff]);

  const act = async (id, action, successMessage) => {
    setBusyId(id);
    try {
      await action();
      toast(successMessage, 'ok');
      await refresh();
      if (canSeeAudit) await loadAudit();
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const changeRole = (target, role) =>
    act(target.id, () => window.electronAPI.admin.updateUser(target.id, { role }), `已把 ${target.gameName} 设为${roleLabel(role)}`);

  const assignTitle = (target, value) =>
    act(
      target.id,
      async () => {
        const titleId = value ? Number(value) : null;
        await window.electronAPI.titles.assign(target.id, titleId);
        await onTitlesChanged?.();
      },
      value ? `已给 ${target.gameName} 授予头衔` : `已取消 ${target.gameName} 的头衔`
    );

  const createTitle = async (event) => {
    event.preventDefault();
    const name = titleForm.name.trim();
    if (!name) {
      toast('先填头衔名', 'error');
      return;
    }
    setTitleBusy(true);
    try {
      await window.electronAPI.titles.create({
        name,
        color: titleForm.color,
        rank: Number(titleForm.rank) || 0,
      });
      setTitleForm({ name: '', color: DEFAULT_TITLE_COLOR, rank: 0 });
      await onTitlesChanged?.();
      toast(`头衔「${name}」已创建`, 'ok');
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setTitleBusy(false);
    }
  };

  const changeTitleRank = async (title, rank) => {
    const next = Number(rank);
    if (!Number.isFinite(next) || next === Number(title.rank)) return;
    try {
      await window.electronAPI.titles.update({
        id: title.id,
        name: title.name,
        color: title.color,
        rank: next,
      });
      await onTitlesChanged?.();
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    }
  };

  const removeTitle = async (title) => {
    setTitleBusy(true);
    try {
      await window.electronAPI.titles.remove(title.id);
      await onTitlesChanged?.();
      toast(`头衔「${title.name}」已删除`, 'ok');
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setTitleBusy(false);
    }
  };

  const toggleBan = (target) => {
    const next = target.status === 'active' ? 'banned' : 'active';
    const verb = next === 'banned' ? '封禁' : '解封';
    return act(target.id, () => window.electronAPI.admin.updateUser(target.id, { status: next }), `已${verb} ${target.gameName}`);
  };

  const kick = (target) =>
    act(target.id, () => window.electronAPI.admin.kickUser(target.id), `已强制 ${target.gameName} 下线`);

  // 注销账号：服务端软删除（匿名化 + 撤销会话），仅所有者可用
  const deleteUser = async (target) => {
    const ok = await askConfirm({
      title: `注销「${target.gameName}」？`,
      message: '会清空邮箱、状态、密码与会话，历史对局保留，无法撤销。',
      confirmText: '注销账号',
    });
    if (!ok) return;
    setBusyId(target.id);
    try {
      await window.electronAPI.admin.deleteUser(target.id);
      toast(`已注销 ${target.gameName}`, 'ok');
      await refresh();
      if (canSeeAudit) await loadAudit();
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  // 重置密码：服务端生成一次性临时密码，复制到剪贴板给玩家
  const resetPassword = async (target) => {
    const ok = await askConfirm({
      title: `重置 ${target.gameName} 的密码？`,
      message: '重置后对方会被强制下线，需用临时密码登录并改密。',
      confirmText: '重置密码',
    });
    if (!ok) {
      return;
    }
    setBusyId(target.id);
    try {
      const data = await window.electronAPI.admin.resetPassword(target.id);
      const temp = data?.tempPassword || data?.data?.tempPassword || '';
      if (temp) {
        try {
          await navigator.clipboard.writeText(temp);
        } catch {
          /* 剪贴板被占用时忽略，密码仍显示在提示里 */
        }
      }
      toast(`临时密码：${temp}${temp ? '（已复制）' : ''}`, 'ok');
      await refresh();
      if (canSeeAudit) await loadAudit();
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const review = (asset, status) =>
    act(asset.id, () => window.electronAPI.admin.setAssetStatus(asset.id, status), status === 'approved' ? '已通过' : '已驳回');

  const reviewVersion = (version, status) =>
    act(
      'v' + version.assetId + version.version,
      () => window.electronAPI.assets.setVersionStatus(version.assetId, version.version, status),
      status === 'approved' ? '新版本已上架' : '新版本已驳回'
    );

  const resolveReport = (report, status) =>
    act(report.id, () => window.electronAPI.admin.resolveReport(report.id, status), '举报已处理');

  const createCollection = async () => {
    const title = await askText({
      title: '新建合集',
      label: '合集名称',
      placeholder: '例如：经典地图精选',
      confirmText: '下一步',
    });
    if (!title) return;
    const slug = await askText({
      title: '新建合集',
      message: `「${title}」的合集标识，用于链接与分享。`,
      label: '合集标识',
      placeholder: '英文小写，如 classic-maps',
      defaultValue: title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
      confirmText: '创建',
    });
    if (!slug) return;
    try {
      await window.electronAPI.admin.createCollection({ title, slug, description: '' });
      toast('合集已创建', 'ok');
      await refresh();
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    }
  };

  const addCollectionItem = async (collection) => {
    const raw = await askText({
      title: `加入「${collection.title}」`,
      label: '作品 ID',
      placeholder: '纯数字，如 128',
      confirmText: '加入',
    });
    const assetId = Number(raw);
    if (!assetId) return;
    try {
      await window.electronAPI.admin.addCollectionItem(collection.id, assetId, 0);
      toast('已加入合集', 'ok');
      await refresh();
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    }
  };

  const removeCollection = async (collection) => {
    const ok = await askConfirm({
      title: `删除合集「${collection.title}」？`,
      message: '作品本身不会被删除。',
      confirmText: '删除合集',
    });
    if (!ok) return;
    try {
      await window.electronAPI.admin.deleteCollection(collection.id);
      toast('合集已删除', 'ok');
      await refresh();
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    }
  };

  const featureAsset = async () => {
    const raw = await askText({
      title: '精选作品',
      label: '作品 ID',
      placeholder: '纯数字，如 128',
      confirmText: '加入精选',
    });
    const assetId = Number(raw);
    if (!assetId) return;
    try {
      await window.electronAPI.assets.setFeatured(assetId, true);
      toast('已加入精选', 'ok');
      await refresh();
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    }
  };

  const copyDiagnostics = async () => {
    const text = [
      `launcher v${appInfo?.version || '?'}`,
      `electron ${appInfo?.electron || '?'}`,
      `api ${settings?.apiBaseUrl || '?'}`,
      `db ${backend?.db || '?'}`,
      `mod ${settings?.esfModDir || '未设置'}`,
      `userData ${appInfo?.userDataDir || '?'}`,
    ].join('\n');

    try {
      await navigator.clipboard.writeText(text);
      toast('诊断信息已复制到剪贴板', 'ok');
    } catch {
      toast('复制失败，请检查剪贴板权限', 'error');
    }
  };

  const savePlatform = async () => {
    setPlatformSaving(true);
    try {
      const data = await window.electronAPI.admin.updatePlatform({
        notice: platformForm.notice.trim(),
        maintenance: platformForm.maintenance,
        maintenanceText: platformForm.maintenanceText.trim(),
      });
      setPlatform(data);
      toast('运营设置已保存，玩家端 1 分钟内生效', 'ok');
      if (canSeeAudit) await loadAudit();
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setPlatformSaving(false);
    }
  };

  const transferOwner = async () => {
    const target = users.find((item) => String(item.id) === String(transferId));
    if (!target) return toast('请选择接手账号', 'error');
    const ok = await askConfirm({
      title: `把所有权转让给「${target.gameName}」？`,
      message: '你会降为管理员，双方都需要重新登录。',
      confirmText: '确认转让',
    });
    if (!ok) return;

    setTransferring(true);
    try {
      await window.electronAPI.admin.transferOwner(Number(target.id));
      toast(`所有权已转让给 ${target.gameName}，请重新登录`, 'ok');
      setTimeout(() => onLogout?.(), 1200);
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setTransferring(false);
    }
  };

  if (!staff) {
    return (
      <div className="empty">
        <Icon name="shield" size={26} />
        <p>没有管理权限</p>
      </div>
    );
  }

  const cards = [
    {
      key: 'users',
      label: '账号',
      value: overview ? formatNumber(overview.users.total) : '—',
      hint: overview
        ? `封禁 ${overview.users.banned} · 管理员 ${overview.users.admins} · 运营 ${overview.users.ops}`
        : '',
      icon: 'users',
    },
    {
      key: 'assets',
      label: '待审资源',
      value: overview ? formatNumber(overview.assets.pending) : '—',
      hint: overview ? `已上架 ${overview.assets.approved}` : '',
      icon: 'spark',
    },
    {
      key: 'servers',
      label: '服务器',
      value: overview ? `${overview.servers.online}/${overview.servers.enabled}` : '—',
      hint: '在线 / 已启用',
      icon: 'server',
    },
    {
      key: 'sessions',
      label: '今日进场',
      value: overview ? formatNumber(overview.sessions.today) : '—',
      hint: overview ? `累计 ${overview.sessions.total}` : '',
      icon: 'clock',
    },
  ];

  const cardValue = (key) => cards.find((card) => card.key === key)?.value ?? '—';

  const gotoRegisterServer = () => {
    setOpenSection('servers');
    const section = serversRef.current;
    if (!section) return;
    section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    window.setTimeout(() => {
      section.querySelector('.admin-section-head .btn-primary')?.click();
    }, 260);
  };

  const transferCandidates = users.filter((item) => item.role !== 'owner' && item.id !== user?.id);

  return (
    <div className="admin">
      <header className="hero admin-hero hero--dragon">

        <div className="hero-content">
          <div className="eyebrow">
            <Icon name="shield" size={12} />
            管理台
            <span className="eyebrow-status is-on">{roleLabel(user?.role)}</span>
            <span className="eyebrow-note">普通玩家看不到这个页面</span>
          </div>

          <h1 className="hero-title">管理台</h1>

          <div className="hero-tags">
            <span className="tag tag--code">admin console</span>
            <span className="tag">账号 · 资源 · 服务器 · 审计</span>
            <span className="tag">今日进场 {overview ? formatNumber(overview.sessions.today) : '—'}</span>
            <span className="tag tag--mode tag--admin">管理员权限</span>
          </div>
        </div>

        <div className="hero-foot">
          <div className="hud">
            <div className="hud-cell hud-cell--accounts">
              <span>账号</span>
              <b>{cardValue('users')}</b>
            </div>
            <div className="hud-cell hud-cell--pending">
              <span>待审资源</span>
              <b>{cardValue('assets')}</b>
            </div>
            <div className="hud-cell hud-cell--servers">
              <span>在线 / 启用</span>
              <b>{overview ? overview.servers.online : '—'}<em>/{overview ? overview.servers.enabled : '—'}</em></b>
            </div>
          </div>

          <div className="hero-actions">
            <button
              type="button"
              className="btn btn-ghost btn-lg admin-refresh"
              onClick={refresh}
              disabled={loading}
            >
              {loading ? <span className="spinner" /> : <Icon name="refresh" size={15} />}
              {loading ? '刷新中…' : '刷新'}
            </button>
            <button type="button" className="btn btn-primary btn-lg hero-cta" onClick={gotoRegisterServer}>
              <Icon name="plus" size={15} /> 登记服务器
            </button>
          </div>
        </div>
      </header>

      {consoleUrl ? (
        <div className="admin-console-callout">
          <div className="admin-console-callout-text">
            <b>新版值班台已上线</b>
            <span>房间对账、批量审核、公告历史、更新包上传、事件视图都在网页端；这里保留作过渡。</span>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => window.electronAPI.shell.openExternal(consoleUrl).catch(() => {})}
          >
            <Icon name="external" size={14} /> 打开值班台
          </button>
        </div>
      ) : null}

      <div className="admin-stack" onClick={onStackClick}>
      <div ref={serversRef} className="admin-servers-block admin-collapse" data-key="servers" data-open={openSection === 'servers'}>
        <AdminServers toast={toast} />
      </div>

      <section className="admin-section" data-key="reports" data-open={openSection === 'reports'}>
        <div className="admin-section-head">
          <h3>
            <Icon name="shield" size={15} /> 举报处理
            {overview?.reports?.open ? <span className="pill is-warn">{overview.reports.open}</span> : null}
          </h3>
        </div>
        <AdminReports toast={toast} user={user} caps={caps} onChanged={refresh} />
      </section>

      <section className="admin-section" data-key="ops" data-open={openSection === 'ops'}>
        <div className="admin-section-head">
          <h3>
            <Icon name="bell" size={15} /> 协作者动态
            {opsEvents.filter((item) => Number(item.id) > opsSeenId).length > 0 ? (
              <span className="pill is-warn">
                {opsEvents.filter((item) => Number(item.id) > opsSeenId).length}
              </span>
            ) : null}
          </h3>
          <div className="admin-filters">
            <button
              type="button"
              className="btn btn-sm"
              onClick={loadOpsEvents}
              disabled={opsLoading}
            >
              {opsLoading ? <span className="spinner" /> : <Icon name="refresh" size={13} />} 刷新
            </button>
            <button type="button" className="btn btn-sm" onClick={markOpsRead} disabled={!opsEvents.length}>
              全部标为已读
            </button>
          </div>
        </div>

        {opsEvents.length === 0 ? (
          <p className="muted">还没有来自仓库的动态。</p>
        ) : (
          <ul className="ops-inbox">
            {opsEvents.map((item) => (
              <li
                key={item.id}
                className={Number(item.id) > opsSeenId ? 'ops-event is-unread' : 'ops-event'}
              >
                <span className={item.kind === 'pr' ? 'ops-tag is-pr' : 'ops-tag'}>
                  {item.kind === 'pr' ? 'PR' : '推送'}
                </span>
                <div className="ops-event-body">
                  <div className="ops-event-title">{item.title || item.ref}</div>
                  <div className="ops-event-meta">
                    {item.actor} · {item.action} · {formatRelative(item.createdAt)}
                  </div>
                </div>
                {item.url ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => window.electronAPI.openExternal(item.url)}
                  >
                    打开
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>


      {canAssign && (
        <div className="admin-collapse" data-key="ranks" data-open={openSection === 'ranks'}>
          <AdminRanks toast={toast} onRanksChanged={onRanksChanged} />
        </div>
      )}

      <section className="admin-section" data-key="users" data-open={openSection === 'users'}>
        <div className="admin-section-head">
          <h3>
            <Icon name="users" size={15} /> 玩家管理
            <span className="pill">{total}</span>
          </h3>

          <div className="admin-filters">
            <div className="search">
              <Icon name="search" size={14} />
              <input
                type="text"
                value={keyword}
                placeholder="搜索账号 / 昵称"
                onChange={(event) => setKeyword(event.target.value)}
              />
            </div>

            <select value={roleFilter} onChange={(event) => setRoleFilter(event.target.value)}>
              {ROLE_FILTERS.map((item) => (
                <option key={item.value || 'all'} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>玩家</th>
                <th>角色</th>
                <th>头衔</th>
                <th>状态</th>
                <th>场次 / 时长</th>
                <th>最近登录</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {users.length === 0 ? (
                <tr>
                  <td colSpan={7} className="admin-empty">
                    {loading ? '加载中…' : '没有匹配的账号'}
                  </td>
                </tr>
              ) : (
                users.map((row) => {
                  const self = Number(row.id) === Number(user?.id);
                  const isTargetOwner = row.role === 'owner';
                  const opsLimited = user?.role === 'ops' && !['user', 'creator'].includes(row.role);
                  const locked = self || isTargetOwner || opsLimited;

                  return (
                    <tr key={row.id} className={self ? 'is-self' : ''}>
                      <td>
                        <div className="admin-user">
                          <Avatar user={row} size="sm" />
                          <div>
                            <b>{row.gameName}</b>
                            <small>@{row.username}</small>
                          </div>
                        </div>
                      </td>
                      <td>
                        {canAssign && !isTargetOwner && !self ? (
                          <select
                            value={row.role}
                            disabled={busyId === row.id}
                            onChange={(event) => changeRole(row, event.target.value)}
                          >
                            {ROLE_OPTIONS.map((item) => (
                              <option key={item.value} value={item.value}>
                                {item.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className={`role-badge role-${row.role}`}>{roleLabel(row.role)}</span>
                        )}
                      </td>
                      <td>
                        {staff && (!isTargetOwner || self) ? (
                          <select
                            value={row.titleId || ''}
                            disabled={busyId === row.id}
                            onChange={(event) => assignTitle(row, event.target.value)}
                          >
                            <option value="">无头衔</option>
                            {titles.map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.name}
                              </option>
                            ))}
                          </select>
                        ) : row.titleId && titleById.get(Number(row.titleId)) ? (
                          <span
                            className="chat-title"
                            style={{
                              color: titleById.get(Number(row.titleId)).color,
                              borderColor: `${titleById.get(Number(row.titleId)).color}55`,
                            }}
                          >
                            {titleById.get(Number(row.titleId)).name}
                          </span>
                        ) : (
                          <span className="admin-muted">无</span>
                        )}
                      </td>
                      <td>
                        <span className={`status-pill status-${row.status}`}>
                          {row.status === 'active' ? '正常' : '已封禁'}
                        </span>
                      </td>
                      <td className="admin-muted">
                        {row.sessions} 场 · {formatDuration(row.totalSeconds)}
                      </td>
                      <td className="admin-muted">{formatRelative(row.lastLoginAt)}</td>
                      <td>
                        {self ? (
                          <span className="admin-muted">当前账号</span>
                        ) : isTargetOwner ? (
                          <span className="admin-muted">所有者不可操作</span>
                        ) : opsLimited ? (
                          <span className="admin-muted">无权限</span>
                        ) : (
                          <div className="admin-actions">
                            <button
                              type="button"
                              className={`btn btn-sm ${row.status === 'active' ? 'btn-danger-ghost' : 'btn-ghost'}`}
                              disabled={busyId === row.id}
                              onClick={() => toggleBan(row)}
                            >
                              {row.status === 'active' ? '封禁' : '解封'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              disabled={busyId === row.id || locked}
                              onClick={() => kick(row)}
                            >
                              下线
                            </button>
                            {canResetPassword ? (
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                disabled={busyId === row.id || locked}
                                onClick={() => resetPassword(row)}
                              >
                                重置密码
                              </button>
                            ) : null}
                            {canDeleteUser ? (
                              <button
                                type="button"
                                className="btn btn-sm btn-danger-ghost"
                                disabled={busyId === row.id || locked}
                                onClick={() => deleteUser(row)}
                              >
                                注销
                              </button>
                            ) : null}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="admin-section" data-key="titles" data-open={openSection === 'titles'}>
        <div className="admin-section-head">
          <h3>
            <Icon name="star" size={15} /> 频道头衔
            <span className="pill">{titles.length}</span>
          </h3>
          <span className="admin-muted">admin 以上可创建 / 排序，ops 以上可在玩家表授予</span>
        </div>

        <div className="title-manager">
          <div className="title-list">
            {titles.length === 0 ? (
              <span className="admin-muted">还没有头衔，先在下面创建一个</span>
            ) : (
              titles.map((item) => (
                <div className="title-item" key={item.id}>
                  <span className="title-dot" style={{ background: item.color }} />
                  <b style={{ color: item.color }}>{item.name}</b>
                  {canAssign ? (
                    <input
                      key={`${item.id}-${item.rank}`}
                      type="number"
                      className="title-rank"
                      defaultValue={item.rank}
                      title="排序权重，越大越靠前；改完点空白处生效"
                      onBlur={(event) => changeTitleRank(item, event.target.value)}
                    />
                  ) : (
                    <em>{item.rank}</em>
                  )}
                  {canAssign && (
                    <button
                      type="button"
                      className="title-remove"
                      disabled={titleBusy}
                      title="删除头衔"
                      onClick={() => removeTitle(item)}
                    >
                      <Icon name="close" size={11} />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>

          {canAssign && (
            <form className="title-form" onSubmit={createTitle}>
              <input
                type="text"
                value={titleForm.name}
                maxLength={16}
                placeholder="新头衔名，例如 超级赛亚人"
                onChange={(event) => setTitleForm((prev) => ({ ...prev, name: event.target.value }))}
              />
              <input
                type="color"
                value={titleForm.color}
                title="头衔颜色"
                onChange={(event) => setTitleForm((prev) => ({ ...prev, color: event.target.value }))}
              />
              <input
                type="number"
                value={titleForm.rank}
                title="排序权重"
                onChange={(event) => setTitleForm((prev) => ({ ...prev, rank: event.target.value }))}
              />
              <button type="submit" className="btn btn-primary btn-sm" disabled={titleBusy}>
                添加头衔
              </button>
            </form>
          )}
        </div>
      </section>

      <section className="admin-section" data-key="platform" data-open={openSection === 'platform'}>
        <div className="admin-section-head">
          <h3>
            <Icon name="bell" size={15} /> 运营设置
            <span className="tag">ops 及以上</span>
          </h3>
          {platform && (
            <span className={`status-pill status-${platform.maintenance ? 'banned' : 'active'}`}>
              {platform.maintenance ? '维护中' : '正常'}
            </span>
          )}
        </div>

        <div className="platform-form">
          <label className="field">
            <span className="field-label">大厅公告</span>
            <div className="field-input">
              <input
                type="text"
                value={platformForm.notice}
                maxLength={300}
                placeholder="例如：今晚 20:00 停服维护 30 分钟"
                onChange={(event) => setPlatformForm((prev) => ({ ...prev, notice: event.target.value }))}
              />
            </div>
          </label>

          <label className="switch-row">
            <input
              type="checkbox"
              checked={platformForm.maintenance}
              onChange={(event) =>
                setPlatformForm((prev) => ({ ...prev, maintenance: event.target.checked }))
              }
            />
            <span>
              <b>维护模式</b>
              <small>开启后玩家无法开始游戏或加入服务器</small>
            </span>
          </label>

          <label className="field">
            <span className="field-label">维护提示</span>
            <div className="field-input">
              <input
                type="text"
                value={platformForm.maintenanceText}
                maxLength={120}
                placeholder="平台维护中，请稍后再试"
                onChange={(event) =>
                  setPlatformForm((prev) => ({ ...prev, maintenanceText: event.target.value }))
                }
              />
            </div>
          </label>

          <div className="admin-actions">
            <button type="button" className="btn btn-primary" onClick={savePlatform} disabled={platformSaving}>
              {platformSaving ? <span className="spinner" /> : <Icon name="check" size={14} />}
              {platformSaving ? '保存中…' : '保存设置'}
            </button>
          </div>
        </div>
      </section>

      <section className="admin-section" data-key="invites" data-open={openSection === 'invites'} hidden={!canManageInvites}>
        <div className="admin-section-head">
          <h3>
            <Icon name="shield" size={15} /> 注册与邀请
            <span className="tag">仅所有者</span>
          </h3>
          <span className={`status-pill status-${invites.required ? 'active' : 'banned'}`}>
            {invites.required ? '邀请制开启' : '开放注册'}
          </span>
        </div>

        <div className="invite-form">
          <label className="switch-row">
            <input
              type="checkbox"
              checked={invites.required}
              onChange={toggleInvites}
              disabled={inviteBusy || !owner}
            />
            <span>
              <b>开启邀请注册</b>
              <small>关闭后任何人都能注册；已生成的邀请码会保留，下次开启仍可用</small>
            </span>
          </label>

          <div className="admin-actions">
            <button type="button" className="btn btn-primary" onClick={() => createInvites(1)} disabled={inviteBusy || !owner}>
              <Icon name="plus" size={14} /> 生成 1 个
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => createInvites(5)} disabled={inviteBusy || !owner}>
              生成 5 个
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => createInvites(10)} disabled={inviteBusy || !owner}>
              生成 10 个
            </button>
            <button type="button" className="btn btn-ghost" onClick={loadInvites} disabled={invitesLoading}>
              <Icon name="refresh" size={14} /> 刷新
            </button>
          </div>

          {invitesLoading ? (
            <p className="muted">正在读取邀请码…</p>
          ) : invites.codes.length === 0 ? (
            <p className="muted">还没有邀请码。开启邀请注册前先生成几个。</p>
          ) : (
            <div className="invite-list">
              {invites.codes.map((item) => (
                <div className={`invite-row${item.disabled ? ' is-disabled' : ''}`} key={item.code}>
                  <code>{item.code}</code>
                  <span className="invite-meta">
                    已用 {item.usedCount} 次
                    {item.disabled ? ' · 已停用' : ''}
                  </span>
                  <div className="invite-actions">
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => copyInvite(item.code)}>
                      <Icon name="copy" size={13} /> 复制
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => disableInvite(item.code)}
                      disabled={item.disabled || inviteBusy || !owner}
                    >
                      停用
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="admin-section" data-key="assets" data-open={openSection === 'assets'}>
        <div className="admin-section-head">
          <h3>
            <Icon name="spark" size={15} /> 资源管理
            <span className="pill">{pendingAssets.length + pendingVersions.length + assetReports.length}</span>
          </h3>
        </div>

        <div className="admin-asset-tabs" role="tablist" aria-label="资源管理分区">
          {[
            { value: 'assets', label: '待审资源', count: pendingAssets.length },
            { value: 'versions', label: '待审版本', count: pendingVersions.length },
            { value: 'reports', label: '举报', count: assetReports.length },
            { value: 'collections', label: '合集与推荐', count: adminCollections.length },
            { value: 'hidden', label: '已下架', count: hiddenAssets.length },
          ].map((item) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={assetTab === item.value}
              className={'admin-asset-tab' + (assetTab === item.value ? ' is-active' : '')}
              onClick={() => setAssetTab(item.value)}
            >
              {item.label}
              <em>{item.count}</em>
            </button>
          ))}
        </div>

        {assetTab === 'assets' ? (
          pendingAssets.length === 0 ? (
            <p className="admin-muted">没有待审资源。作者上传后会出现在这里。</p>
          ) : (
            <div className="review-list">
              {pendingAssets.map((asset) => (
                <article key={asset.id} className="review-item">
                  <div>
                    <b>{asset.name}</b>
                    <span className="tag">{asset.kind}</span>
                    <span className="tag">v{asset.version}</span>
                    <span className="tag">{asset.fileCount || 1} 文件</span>
                    <small>
                      {asset.authorName || '未知作者'} · {formatBytes(asset.fileSize)} · {asset.targetPath}
                    </small>
                  </div>
                  <div className="admin-actions">
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={busyId === asset.id}
                      onClick={() => review(asset, 'approved')}
                    >
                      <Icon name="check" size={13} /> 通过
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger-ghost"
                      disabled={busyId === asset.id}
                      onClick={() => review(asset, 'rejected')}
                    >
                      <Icon name="close" size={13} /> 驳回
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )
        ) : null}

        {assetTab === 'versions' ? (
          pendingVersions.length === 0 ? (
            <p className="admin-muted">没有待审版本。</p>
          ) : (
            <div className="review-list">
              {pendingVersions.map((version) => (
                <article key={version.id} className="review-item">
                  <div>
                    <b>{version.assetName}</b>
                    <span className="tag">{version.kind}</span>
                    <span className="tag">v{version.version}</span>
                    <small>
                      {version.authorName || '作者'} · {version.fileCount} 文件 · {formatBytes(version.totalSize)}
                      {version.changelog ? ' · ' + version.changelog : ''}
                    </small>
                  </div>
                  <div className="admin-actions">
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={busyId === 'v' + version.assetId + version.version}
                      onClick={() => reviewVersion(version, 'approved')}
                    >
                      通过并切换
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger-ghost"
                      disabled={busyId === 'v' + version.assetId + version.version}
                      onClick={() => reviewVersion(version, 'rejected')}
                    >
                      驳回
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )
        ) : null}

        {assetTab === 'reports' ? (
          assetReports.length === 0 ? (
            <p className="admin-muted">没有待处理举报。</p>
          ) : (
            <div className="review-list">
              {assetReports.map((report) => (
                <article key={report.id} className="review-item">
                  <div>
                    <b>{report.assetName || '资源 #' + report.assetId}</b>
                    <small>{report.userName || '玩家'} · {formatRelative(report.createdAt)}</small>
                    <p>{report.reason}</p>
                  </div>
                  <div className="admin-actions">
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => resolveReport(report, 'resolved')}>
                      已处理
                    </button>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => resolveReport(report, 'dismissed')}>
                      忽略
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )
        ) : null}

        {assetTab === 'hidden' ? (
          hiddenAssets.length === 0 ? (
            <p className="admin-muted">没有已下架的资源。</p>
          ) : (
            <div className="review-list">
              {hiddenAssets.map((asset) => (
                <article key={asset.id} className="review-item">
                  <div>
                    <b>{asset.name}</b>
                    <span className="tag">{asset.kind}</span>
                    <span className="tag">v{asset.version}</span>
                    <small>
                      {asset.authorName || '未知作者'} · {formatRelative(asset.updatedAt || asset.createdAt)}
                    </small>
                  </div>
                  <div className="admin-actions">
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={busyId === asset.id}
                      onClick={() => act(asset.id, () => window.electronAPI.assets.setHidden(asset.id, false), '已恢复上架')}
                    >
                      <Icon name="check" size={13} /> 恢复上架
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )
        ) : null}

        {assetTab === 'collections' ? (
          <div className="admin-collection-list">
            <div className="admin-actions">
              <button type="button" className="btn btn-sm btn-primary" onClick={createCollection}>
                <Icon name="plus" size={13} /> 新建合集
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={featureAsset}>
                设为精选
              </button>
            </div>
            {adminCollections.length === 0 ? (
              <p className="admin-muted">还没有合集。建一个「经典地图精选」试试。</p>
            ) : (
              adminCollections.map((collection) => (
                <article key={collection.id} className="review-item">
                  <div>
                    <b>{collection.title}</b>
                    <span className="tag">{collection.slug}</span>
                    <span className="tag">{collection.count} 个作品</span>
                    <small>{collection.description || '没有说明'}</small>
                  </div>
                  <div className="admin-actions">
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => addCollectionItem(collection)}>
                      加作品
                    </button>
                    <button type="button" className="btn btn-sm btn-danger-ghost" onClick={() => removeCollection(collection)}>
                      删除
                    </button>
                  </div>
                </article>
              ))
            )}
          </div>
        ) : null}
      </section>

      {canSeeAudit && (
        <section className="admin-section" data-key="occupancy" data-open={openSection === 'occupancy'}>
          <div className="admin-section-head">
            <h3>
              <Icon name="signal" size={15} /> 占用看板
              {occupancy ? (
                <span className="pill">
                  {occupancy.rooms.length} 房 · {occupancy.queue.length} 排队
                </span>
              ) : null}
            </h3>

            <div className="admin-filters">
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={loadOccupancy}
                disabled={occupancyLoading}
              >
                {occupancyLoading ? <span className="spinner" /> : <Icon name="refresh" size={13} />} 刷新
              </button>
            </div>
          </div>

          <div className="occupancy-grid">
            <div className="occupancy-col">
              <h4>
                进行中约战 <span className="pill">{occupancy?.rooms.length ?? 0}</span>
              </h4>
              {occupancy?.rooms?.length ? (
                occupancy.rooms.map((room) => (
                  <div className="occupancy-row" key={room.id}>
                    <b>#{room.id} {room.title}</b>
                    <small>
                      {room.mode} · {room.serverKey || '未锁定'} · {room.players}/{room.maxPlayers} 人
                      {room.spectators ? ` · 观战 ${room.spectators}` : ''}
                      {room.status === 'live' ? ' · 比赛中' : ' · 等待'}
                    </small>
                  </div>
                ))
              ) : (
                <p className="rank-board-empty">当前没有进行中的约战。</p>
              )}
            </div>

            <div className="occupancy-col">
              <h4>
                锁服排队 <span className="pill">{occupancy?.queue.length ?? 0}</span>
              </h4>
              {occupancy?.queue?.length ? (
                occupancy.queue.map((entry, index) => (
                  <div className="occupancy-row" key={`${entry.serverKey}:${entry.username}:${index}`}>
                    <b>
                      {index + 1}. {entry.username}
                      {entry.priority === 'ranked' ? <span className="tag is-ranked-priority">排位优先</span> : null}
                    </b>
                    <small>
                      {entry.serverKey} · {entry.kind === 'ranked' ? '排位' : '约战'} · 等待中
                    </small>
                  </div>
                ))
              ) : (
                <p className="rank-board-empty">当前没有排队。</p>
              )}
            </div>

            <div className="occupancy-col">
              <h4>
                实时排位 <span className="pill">{occupancy?.matches.length ?? 0}</span>
              </h4>
              {occupancy?.matches?.length ? (
                occupancy.matches.map((match) => (
                  <div className="occupancy-row" key={match.id}>
                    <b>#{match.id} {match.mode} 排位</b>
                    <small>
                      {match.serverKey} · {match.players} 人 · 进行中
                    </small>
                  </div>
                ))
              ) : (
                <p className="rank-board-empty">当前没有实时排位对局。</p>
              )}
            </div>
          </div>
        </section>
      )}

      {canSeeAudit && (
        <section className="admin-section" data-key="audit" data-open={openSection === 'audit'}>
          <div className="admin-section-head">
            <h3>
              <Icon name="clock" size={15} /> 操作审计
              <span className="pill">{audit.total}</span>
            </h3>

            <div className="admin-filters">
              <select value={auditAction} onChange={(event) => setAuditAction(event.target.value)}>
                <option value="">全部动作</option>
                {Object.entries(ACTION_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <button type="button" className="btn btn-sm btn-ghost" onClick={loadAudit} disabled={auditLoading}>
                {auditLoading ? <span className="spinner" /> : <Icon name="refresh" size={13} />} 刷新
              </button>
            </div>
          </div>

          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>操作人</th>
                  <th>动作</th>
                  <th>对象</th>
                  <th>详情</th>
                  <th>IP</th>
                </tr>
              </thead>
              <tbody>
                {audit.logs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="admin-empty">
                      {auditLoading ? '加载中…' : '还没有审计记录'}
                    </td>
                  </tr>
                ) : (
                  audit.logs.map((log) => (
                    <tr key={log.id}>
                      <td className="admin-muted">{formatRelative(log.createdAt)}</td>
                      <td>{log.actorName || '系统/CLI'}</td>
                      <td>
                        <span className={`audit-tag audit-tag--${actionTone(log.action)}`}>
                          {ACTION_LABELS[log.action] || log.action}
                        </span>
                      </td>
                      <td className="admin-muted">
                        {log.targetType ? `${log.targetType}#${log.targetId ?? '-'}` : '—'}
                      </td>
                      <td className="audit-detail">
                        {log.detail ? JSON.stringify(log.detail).slice(0, 120) : '—'}
                      </td>
                      <td className="admin-muted">{log.ip || '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {owner && (
        <section className="admin-section" data-key="transfer" data-open={openSection === 'transfer'}>
          <div className="admin-section-head">
            <h3>
              <Icon name="shield" size={15} /> 转让所有权
              <span className="tag tag--soon">仅所有者</span>
            </h3>
          </div>

          <p className="admin-muted">
            所有权是唯一且不可被降级的身份。转让后你会降为管理员，双方都需要重新登录。
          </p>

          <div className="owner-transfer">
            <select value={transferId} onChange={(event) => setTransferId(event.target.value)}>
              <option value="">选择接手账号…</option>
              {transferCandidates.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.gameName}（{roleLabel(item.role)}）
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-danger-ghost"
              disabled={!transferId || transferring}
              onClick={transferOwner}
            >
              {transferring ? <span className="spinner" /> : <Icon name="alert" size={14} />} 转让
            </button>
          </div>
        </section>
      )}

      <section className="admin-section admin-section--dev" data-key="dev" data-open={openSection === 'dev'}>
        <div className="admin-section-head">
          <h3>
            <Icon name="settings" size={15} /> 开发者工具
            <span className="tag tag--soon">仅管理员</span>
          </h3>
        </div>

        {canAssign ? (
          <>
            <div className="dev-grid">
              <button type="button" className="dev-btn" onClick={() => window.electronAPI.admin.openDevTools()}>
                <Icon name="external" size={15} />
                <b>开发者工具</b>
                <small>打开 DevTools（独立窗口）</small>
              </button>

              <button type="button" className="dev-btn" onClick={onOpenSettings}>
                <Icon name="settings" size={15} />
                <b>连接设置</b>
                <small>API 地址 / 本地服务器标识</small>
              </button>

              <button
                type="button"
                className="dev-btn"
                onClick={async () => {
                  try {
                    await window.electronAPI.shell.openGameDir();
                  } catch (err) {
                    toast(errorText(err, '操作没成功，请稍后再试'), 'error');
                  }
                }}
              >
                <Icon name="folder" size={15} />
                <b>游戏目录</b>
                <small>看 esf_launcher.log 与 AMXX 日志</small>
              </button>

              <button type="button" className="dev-btn" onClick={copyDiagnostics}>
                <Icon name="copy" size={15} />
                <b>复制诊断信息</b>
                <small>版本 / API / 路径，便于反馈问题</small>
              </button>
            </div>

            <dl className="dev-kv">
              <div>
                <dt>启动器</dt>
                <dd>v{appInfo?.version || '—'}</dd>
              </div>
              <div>
                <dt>Electron</dt>
                <dd>{appInfo?.electron || '—'}</dd>
              </div>
              <div>
                <dt>API</dt>
                <dd>{settings?.apiBaseUrl || '—'}</dd>
              </div>
              <div>
                <dt>数据目录</dt>
                <dd className="kv-path">{appInfo?.userDataDir || '—'}</dd>
              </div>
            </dl>
          </>
        ) : (
          <p className="admin-muted">开发者工具仅对管理员开放。</p>
        )}
      </section>
      </div>
    </div>
  );
}
