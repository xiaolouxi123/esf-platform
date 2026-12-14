import { useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import { Modal } from './Overlay';
import { isStaff } from '../lib/format';
import { FONT_SCALES, readUiPrefs, saveUiPrefs } from '../lib/uiPrefs';
import { errorText } from '../lib/errorText';

/**
 * 右侧滑出的设置抽屉：平台地址、本地服务器标识、游戏目录、账号。
 * 关闭时由父组件卸载，所以 draft 直接以 settings 初始化即可，不需要 effect 同步。
 * 平台地址、数据目录这类开发向内容只对 staff（运营/管理员/所有者）展示。
 */
const AVATAR_CHOICES = ['🐉', '🔥', '⚡', '🛡️', '🐒', '🥋', '💫', '👑'];

// 密码策略与 server/src/lib/password.js 保持一致（2026-12-12 打磨）：
// 之前设置抽屉只校验 8 位，后端要求 10 位 + 三类字符，两边说法不一致。
const PASSWORD_MIN = 10;
const passwordClasses = (value) =>
  [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(value)).length;

// 2026-12-09 设置弹层宫格：现有设置项正好 9 个分区，3×3 整除成方阵，不留零头卡片。
// 每个分区原有的字段与操作一个都不少，只是入口从「顶部胶囊导航」换成「宫格卡片」。
//
// 2026-12-12 打磨：宫格卡片补一行「当前状态」，让玩家不进二级页也能看出
// 哪些还没配好（游戏目录没设、邮箱没绑、2FA 没开）。这是「状态色点 + 一句话」的
// 做法，不改 3×3 形态，也不新增设置项。
const SETTING_SECTIONS = [
  { id: 'game', icon: 'map', label: '游戏目录', desc: 'hl.exe 与模组目录' },
  { id: 'conn', icon: 'wifi', label: '平台连接', desc: '后端地址与服务器标识' },
  { id: 'sound', icon: 'bell', label: '音效', desc: '界面提示音开关' },
  { id: 'render', icon: 'settings', label: '画面与渲染', desc: '渲染模式与分辨率' },
  { id: 'look', icon: 'spark', label: '外观', desc: '字号与动效' },
  { id: 'compat', icon: 'power', label: '启动兼容', desc: '兼容模式与诊断包' },
  { id: 'security', icon: 'shield', label: '账号安全', desc: '邮箱 · 密码 · 两步验证' },
  { id: 'account', icon: 'user', label: '账号', desc: '头像与游戏昵称' },
  { id: 'about', icon: 'help', label: '关于', desc: '版本与更新' },
];

// 关闭时先播出场动画，动画结束才通知父级卸载
const MODAL_CLOSE_MS = 200;

const RENDER_MODES = [
  { key: 'auto', label: '自动', desc: '跟随游戏内视频设置' },
  { key: 'gl', label: 'OpenGL', desc: '默认，兼容性最好' },
  { key: 'd3d', label: 'Direct3D', desc: '黑屏/花屏时试它' },
];

const RESOLUTIONS = [
  [1024, 768],
  [1280, 720],
  [1280, 960],
  [1366, 768],
  [1440, 900],
  [1600, 900],
  [1920, 1080],
  [2560, 1440],
];

function nextNameChangeLabel(value) {
  if (!value) return '明天';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '明天';
  return date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
}

function deviceLabel(ua) {
  const text = String(ua || '');
  const os = /Windows/i.test(text)
    ? 'Windows'
    : /Mac OS/i.test(text)
      ? 'macOS'
      : /Linux/i.test(text)
        ? 'Linux'
        : '未知系统';
  const app = /Electron/i.test(text) ? 'ESF 平台' : /Mozilla/i.test(text) ? '浏览器' : '客户端';
  return `${os} · ${app}`;
}

function fileToAvatar(file) {
  return new Promise((resolve, reject) => {
    if (!file || !String(file.type).startsWith('image/')) {
      reject(new Error('请选择图片文件'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error('图片无法识别'));
      image.onload = () => {
        const size = 160;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const scale = Math.max(size / image.width, size / image.height);
        const width = image.width * scale;
        const height = image.height * scale;
        ctx.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
        resolve(canvas.toDataURL('image/webp', 0.86));
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export default function SettingsDrawer({
  settings,
  appInfo,
  backend,
  user,
  onClose,
  onSave,
  onPickGameDir,
  onAutoFindGameDir,
  onLogout,
  onAvatarChange,
  onAvatarData,
  onGameNameChange,
  toast,
}) {
  const [draft, setDraft] = useState(settings || {});
  const [ui, setUi] = useState(readUiPrefs);
  const draftRef = useRef(draft);
  const screenRes = `${window.screen?.width || 0}x${window.screen?.height || 0}`;
  const resolutionValue = `${Number(draft.renderWidth) || 0}x${Number(draft.renderHeight) || 0}`;
  const resolutionOptions = RESOLUTIONS.map(([w, h]) => ({ value: `${w}x${h}`, label: `${w} × ${h}` }));
  if (screenRes !== '0x0' && !resolutionOptions.some((option) => option.value === screenRes)) {
    const [w, h] = screenRes.split('x');
    resolutionOptions.unshift({ value: screenRes, label: `${w} × ${h}（当前屏幕）` });
  }
  const renderPreview = (() => {
    const parts = [];
    if (draft.renderMode === 'gl') parts.push('-gl');
    if (draft.renderMode === 'd3d') parts.push('-d3d');
    const w = Number(draft.renderWidth) || 0;
    const h = Number(draft.renderHeight) || 0;
    if (w >= 640 && h >= 480) parts.push(`-w ${w} -h ${h}`);
    if (draft.renderWindowed === true) parts.push('-window');
    return parts.join(' ') || '跟随游戏内设置（不传参数）';
  })();
  const saveRender = (patch) => {
    const next = { ...draftRef.current, ...patch };
    draftRef.current = next;
    setDraft(next);
    onSave?.(next);
  };
  const [busy, setBusy] = useState(false);
  // 2026-12-09 设置重做成弹层：宫格导航（view=grid）+ 分区详情（view=section）两段式
  const [view, setView] = useState('grid');
  const [activeId, setActiveId] = useState(null);
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  // 2026-12-12：宫格支持键盘方向键游走（3×3 方阵按列宽换行）
  // 焦点用独立的 focusId 记，不复用 activeId——activeId 同时决定
  // 「哪个分区详情可见」，在宫格里改它会让那个分区从底下冒出来。
  const gridRef = useRef(null);
  const [focusId, setFocusId] = useState(SETTING_SECTIONS[0].id);

  /**
   * 每个分区当前的��态摘要：
   * 只回答「现在配好了吗」，不重复分区里的细节（细节留给二级页）。
   * ok = 正常；warn = 需要玩家处理；idle = 没有可判定状态。
   */
  const sectionStatus = (id) => {
    switch (id) {
      case 'game':
        return draft.hlPath
          ? { tone: 'ok', text: '已设置游戏目录' }
          : { tone: 'warn', text: '还没设置游戏目录' };
      case 'conn':
        return backend?.ok
          ? { tone: 'ok', text: `已连接 · v${backend.version || '—'}` }
          : { tone: 'warn', text: backend?.message || '还没连上平台服务' };
      case 'sound':
        return draft.soundEnabled !== false
          ? { tone: 'ok', text: '界面音效已开启' }
          : { tone: 'idle', text: '界面音效已静音' };
      case 'render': {
        const mode = (RENDER_MODES.find((item) => item.key === (draft.renderMode || 'auto')) || RENDER_MODES[0]).label;
        const size = Number(draft.renderWidth) > 0 ? `${draft.renderWidth}×${draft.renderHeight}` : '跟随游戏';
        return { tone: 'ok', text: `${mode} · ${size}` };
      }
      case 'look': {
        const scale = (FONT_SCALES.find((item) => item.key === ui.fontScale) || FONT_SCALES[0]).label;
        return {
          tone: 'ok',
          text: `${scale}字号 · ${ui.reduceMotion ? '减少动效' : '完整动效'}`,
        };
      }
      case 'compat':
        return draft.compatMode
          ? { tone: 'ok', text: '兼容模式已开启' }
          : { tone: 'idle', text: '兼容模式未开启' };
      case 'security': {
        if (totp.enabled) return { tone: 'ok', text: '两步验证已开启' };
        if (boundEmail) return { tone: 'warn', text: '已绑邮箱 · 未开两步验证' };
        return { tone: 'warn', text: '还没绑邮箱 · 未开两步验证' };
      }
      case 'account':
        return user?.gameName
          ? { tone: 'ok', text: `昵称 ${user.gameName}` }
          : { tone: 'warn', text: '还没设置游戏昵称' };
      case 'about':
        return { tone: 'ok', text: `v${appInfo?.version || '—'}` };
      default:
        return { tone: 'idle', text: '' };
    }
  };

  /** 当前打开的分区（详情页标题用） */
  const activeSection = SETTING_SECTIONS.find((item) => item.id === activeId) || null;

  /** 打开某个分区：宫格 → 详情，并把焦点交给详情页的返回按钮 */
  const openSection = (id) => {
    setActiveId(id);
    setView('section');
  };

  /** 宫格方向键游走：左右移动一格，上下移动一整行（3 列） */
  const onGridKeyDown = (event) => {
    const cols = 3;
    const index = SETTING_SECTIONS.findIndex((item) => item.id === focusId);
    const current = index >= 0 ? index : 0;
    let next = -1;
    if (event.key === 'ArrowRight') next = (current + 1) % SETTING_SECTIONS.length;
    else if (event.key === 'ArrowLeft') next = (current - 1 + SETTING_SECTIONS.length) % SETTING_SECTIONS.length;
    else if (event.key === 'ArrowDown') next = (current + cols) % SETTING_SECTIONS.length;
    else if (event.key === 'ArrowUp') next = (current - cols + SETTING_SECTIONS.length) % SETTING_SECTIONS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = SETTING_SECTIONS.length - 1;
    if (next < 0) return;
    event.preventDefault();
    setFocusId(SETTING_SECTIONS[next].id);
    const node = gridRef.current?.querySelectorAll('.settings-grid-card')[next];
    node?.focus?.();
  };

  // 关闭走一次出场动画，动画结束才让父级卸载
  const requestClose = () => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    window.setTimeout(() => onClose?.(), MODAL_CLOSE_MS);
  };

  const sectionProps = (id) => ({
    className: `drawer-section settings-section${activeId === id ? '' : ' is-hidden'}${id === 'about' ? ' drawer-section--muted' : ''}`,
    'data-section': id,
    id: `set-${id}`,
  });
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [nameDraft, setNameDraft] = useState(user?.gameName || '');
  const [savingName, setSavingName] = useState(false);
  const [updateInfo, setUpdateInfo] = useState(null);
  const [autoStatus, setAutoStatus] = useState(null);
  const [checking, setChecking] = useState(false);
  const staff = isStaff(user?.role);

  // ---- 账号安全：改密 + 绑定邮箱 ----
  const [pwd, setPwd] = useState({ old: '', next: '', confirm: '' });
  const [pwdBusy, setPwdBusy] = useState(false);
  const [mail, setMail] = useState({ email: user?.email || '', code: '' });
  const [mailBusy, setMailBusy] = useState(false);
  const [codeSent, setCodeSent] = useState(false);
  const [boundEmail, setBoundEmail] = useState(user?.email || '');

  // 打开设置面板时刷一次账号资料（只在这个时机刷一次）：
  // 玩家在另一台设备绑了邮箱后，这台机器的「绑定邮箱后可以自助找回密码」提示
  // 必须跟着更新，否则要重新登录才消失。刷不到就沿用当前显示，不影响其它功能。
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await window.electronAPI.auth.me();
        const fresh = res?.user || res?.data?.user;
        if (alive && fresh && typeof fresh.email !== 'undefined') {
          setBoundEmail(fresh.email || '');
        }
      } catch {
        /* 资料刷不到不影响设置页其它功能 */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // ---- 0.4.16 两步验证 / 设备会话 ----
  const [totp, setTotp] = useState({
    enabled: Boolean(user?.totpEnabled),
    setup: null,
    code: '',
    password: '',
    busy: false,
    backupCodes: [],
  });
  const [sessions, setSessions] = useState([]);
  const [sessBusy, setSessBusy] = useState(false);

  const loadSessions = async () => {
    try {
      const res = await window.electronAPI.auth.sessions();
      setSessions((res?.data || res)?.sessions || []);
    } catch {
      /* 会话列表拉不到不影响设置页其它功能 */
    }
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await window.electronAPI.auth.sessions();
        if (alive) setSessions((res?.data || res)?.sessions || []);
      } catch {
        /* 会话列表拉不到不影响设置页其它功能 */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const startTotp = async () => {
    if (totp.busy) return;
    setTotp((prev) => ({ ...prev, busy: true }));
    try {
      const res = await window.electronAPI.auth.totpSetup();
      const data = res?.data || res || {};
      setTotp((prev) => ({
        ...prev,
        busy: false,
        setup: { secret: data.secret, otpauthUrl: data.otpauthUrl },
        code: '',
      }));
    } catch (err) {
      setTotp((prev) => ({ ...prev, busy: false }));
      toast?.(errorText(err, '生成密钥失败，请稍后再试'), 'error');
    }
  };

  const confirmTotp = async () => {
    if (totp.busy || !/^\d{6}$/.test(totp.code)) return toast?.('请输入 6 位动态码', 'error');
    setTotp((prev) => ({ ...prev, busy: true }));
    try {
      const res = await window.electronAPI.auth.totpEnable(totp.code);
      const data = res?.data || res || {};
      setTotp((prev) => ({
        ...prev,
        busy: false,
        enabled: true,
        setup: null,
        code: '',
        backupCodes: data.backupCodes || [],
      }));
      toast?.('两步验证已开启', 'ok');
      loadSessions();
    } catch (err) {
      setTotp((prev) => ({ ...prev, busy: false }));
      toast?.(errorText(err, '开启没成功，请稍后再试'), 'error');
    }
  };

  const disableTotp = async () => {
    if (totp.busy || !totp.password) return toast?.('请输入密码以关闭两步验证', 'error');
    setTotp((prev) => ({ ...prev, busy: true }));
    try {
      await window.electronAPI.auth.totpDisable(totp.password);
      setTotp((prev) => ({
        ...prev,
        busy: false,
        enabled: false,
        password: '',
        backupCodes: [],
      }));
      toast?.('两步验证已关闭', 'ok');
    } catch (err) {
      setTotp((prev) => ({ ...prev, busy: false }));
      toast?.(errorText(err, '关闭没成功，请稍后再试'), 'error');
    }
  };

  const revokeSession = async (id) => {
    if (sessBusy) return;
    setSessBusy(true);
    try {
      await window.electronAPI.auth.revokeSession(id);
      await loadSessions();
      toast?.('该设备已退出登录', 'ok');
    } catch (err) {
      toast?.(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setSessBusy(false);
    }
  };

  const revokeOthers = async () => {
    if (sessBusy) return;
    setSessBusy(true);
    try {
      await window.electronAPI.auth.revokeOtherSessions();
      await loadSessions();
      toast?.('其它设备已全部退出', 'ok');
    } catch (err) {
      toast?.(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setSessBusy(false);
    }
  };

  const changePassword = async () => {
    if (pwdBusy) return;
    // 2026-12-12 打磨：这里原来只校验「8 位」，但后端 server/src/lib/password.js
    // 的策略是「至少 10 位 + 大小写字母/数字/符号中至少三类」。
    // 玩家在设置里填了 8 位密码，前端放行、后端打回，报的还是一句技术串。
    // 现在前端按同一套策略先挡一次，并在输入框下写清楚要求。
    if (pwd.next.length < PASSWORD_MIN) {
      return toast?.(`新密码至少 ${PASSWORD_MIN} 位`, 'error');
    }
    if (passwordClasses(pwd.next) < 3) {
      return toast?.('新密码需包含大写字母、小写字母、数字、符号中的至少三类', 'error');
    }
    if (pwd.next !== pwd.confirm) return toast?.('两次输入的新密码不一致', 'error');
    setPwdBusy(true);
    try {
      await window.electronAPI.auth.updateProfile({ oldPassword: pwd.old, newPassword: pwd.next });
      setPwd({ old: '', next: '', confirm: '' });
      toast?.('密码已修改，请重新登录', 'ok');
      onLogout?.();
    } catch (err) {
      toast?.(errorText(err, '修改没成功，请稍后再试'), 'error');
    } finally {
      setPwdBusy(false);
    }
  };

  const sendEmailCode = async () => {
    if (mailBusy) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail.email.trim())) {
      return toast?.('请输入正确的邮箱地址', 'error');
    }
    setMailBusy(true);
    try {
      await window.electronAPI.auth.bindEmailCode(mail.email.trim());
      setCodeSent(true);
      toast?.('验证码已发送，请查收邮件（含垃圾箱）', 'ok');
    } catch (err) {
      toast?.(errorText(err, '发送失败，请稍后再试'), 'error');
    } finally {
      setMailBusy(false);
    }
  };

  const bindEmail = async () => {
    if (mailBusy) return;
    if (!/^\d{6}$/.test(mail.code)) return toast?.('请输入 6 位验证码', 'error');
    setMailBusy(true);
    try {
      await window.electronAPI.auth.bindEmail(mail.email.trim(), mail.code);
      setBoundEmail(mail.email.trim());
      setMail({ email: mail.email.trim(), code: '' });
      setCodeSent(false);
      toast?.('邮箱绑定成功', 'ok');
    } catch (err) {
      toast?.(errorText(err, '绑定失败，请稍后再试'), 'error');
    } finally {
      setMailBusy(false);
    }
  };

  const uploadAvatar = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploadingAvatar(true);
    try {
      const dataUrl = await fileToAvatar(file);
      await onAvatarData?.(dataUrl);
    } catch (err) {
      toast?.(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const saveGameName = async () => {
    const next = nameDraft.trim();
    if (!next || next === user?.gameName) return;

    setSavingName(true);
    try {
      await onGameNameChange?.(next);
      setNameDraft(next);
    } catch (err) {
      toast?.(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setSavingName(false);
    }
  };

  useEffect(() => {
    let unsubscribe = null;
    window.electronAPI.update
      ?.status?.()
      .then((state) => setAutoStatus(state))
      .catch(() => {});

    unsubscribe = window.electronAPI.update?.onStatus?.((state) => setAutoStatus(state)) || null;
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, []);

  const update = (key) => (event) => setDraft((prev) => ({ ...prev, [key]: event.target.value }));

  const pickDir = async () => {
    setBusy(true);
    try {
      const picked = await onPickGameDir();
      setDraft((prev) => ({ ...prev, hlPath: picked.hlPath, esfModDir: picked.modDir }));
    } catch (err) {
      if (err.code !== 'CANCELED') toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setBusy(false);
    }
  };

  // 新手多半不知道 hl.exe 在哪：先自动找一遍，找不到再退回手动选
  const autoFindDir = async () => {
    setBusy(true);
    try {
      const found = await onAutoFindGameDir();
      if (!found || !found.hlPath) {
        toast('没有自动找到游戏目录，请点「选择目录」手动指定整合包根目录（含 hl.exe / esf.exe）', 'error');
        return;
      }
      setDraft((prev) => ({ ...prev, hlPath: found.hlPath, esfModDir: found.modDir || prev.esfModDir }));
      toast(
        found.modDir ? '已自动找到游戏目录' : '找到主程序了，但没找到 esf 模组文件夹，请手动选择整合包根目录',
        found.modDir ? 'ok' : 'error'
      );
    } catch (err) {
      toast(errorText(err, '自动寻找失败，请手动选择目录'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setBusy(true);
    try {
      await onSave({
        apiBaseUrl: draft.apiBaseUrl?.trim() || 'http://127.0.0.1:3000',
        localServerKey: draft.localServerKey?.trim() || 'fcx-1v1-1',
      });
      toast('设置已保存', 'ok');
      requestClose();
    } catch (err) {
      toast(errorText(err, '操作没成功，请稍后再试'), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      closing={closing}
      title="平台设置"
      icon="settings"
      className="modal--settings"
      ariaLabel="平台设置"
      onRequestClose={requestClose}
      footer={
        <>
          <span className="modal-foot-note">设置保存在本机，换机需重新配置</span>
          <div className="modal-foot-actions">
            <button type="button" className="btn btn-ghost" onClick={requestClose}>
              取消
            </button>
            <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>
              {busy ? <span className="spinner" /> : <Icon name="check" size={15} />} 保存
            </button>
          </div>
        </>
      }
    >
          {view === 'grid' ? (
            <>
              <p className="settings-grid-lead">共 9 个分区，方向键可以移动，回车进入。</p>
              <div
                className="settings-grid"
                role="group"
                aria-label="设置分区"
                ref={gridRef}
                onKeyDown={onGridKeyDown}
              >
                {SETTING_SECTIONS.map((item) => {
                  const status = sectionStatus(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="settings-grid-card"
                      onClick={() => openSection(item.id)}
                      onFocus={() => setFocusId(item.id)}
                      aria-label={`${item.label}，${item.desc}，${status.text}`}
                    >
                      <span className="settings-grid-icon">
                        <Icon name={item.icon} size={17} />
                      </span>
                      <b>{item.label}</b>
                      <small>{item.desc}</small>
                      {status.text ? (
                        <span className={`settings-grid-status is-${status.tone}`}>
                          <i />
                          {status.text}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="settings-detail-head">
              <button
                type="button"
                className="settings-back"
                data-act="settings-back"
                onClick={() => {
                  setView('grid');
                  // 回到宫格时把焦点还给刚进来的那张卡，键盘用户不用从头 Tab 一遍
                  window.requestAnimationFrame(() => {
                    const index = SETTING_SECTIONS.findIndex((item) => item.id === activeId);
                    if (index >= 0) {
                      setFocusId(SETTING_SECTIONS[index].id);
                      gridRef.current?.querySelectorAll('.settings-grid-card')[index]?.focus?.();
                    }
                  });
                }}
              >
                <Icon name="chevronLeft" size={15} />
                全部设置
              </button>
              {activeSection ? (
                <span className="settings-detail-title">
                  <Icon name={activeSection.icon} size={15} />
                  {activeSection.label}
                </span>
              ) : null}
            </div>
          )}
          
          <section {...sectionProps('game')}>
            <h3>游戏目录</h3>
            <p className="drawer-hint">启动器需要知道 hl.exe 和 esf 模组文件夹的位置。</p>

            <div className="path-box">
              <span className="path-label">hl.exe</span>
              <code title={draft.hlPath || '未设置'}>{draft.hlPath || '未设置'}</code>
            </div>
            <div className="path-box">
              <span className="path-label">模组</span>
              <code title={draft.esfModDir || '未设置'}>{draft.esfModDir || '未设置'}</code>
            </div>

            {/steamapps/i.test(draft.hlPath || '') && (
              <p className="field-warn">
                <Icon name="alert" size={14} />
                Steam 正版目录打不开 ESF。请选择整合包文件夹（目录里同时有 hl.exe 和 esf）。
              </p>
            )}

            <div className="drawer-actions">
              <button type="button" className="btn btn-ghost" onClick={autoFindDir} disabled={busy}>
                <Icon name="search" size={15} /> 自动寻找
              </button>
              <button type="button" className="btn btn-ghost" onClick={pickDir} disabled={busy}>
                <Icon name="folder" size={15} /> 选择目录
              </button>
            </div>
          </section>

          <section {...sectionProps('conn')}>
            <h3>平台连接</h3>
            <p className="drawer-hint">后端地址由平台统一维护，玩家不需要填写。</p>

            <div className="path-box">
              <span className="path-label">API</span>
              <code title={draft.apiBaseUrl || '未设置'}>{draft.apiBaseUrl || '未设置'}</code>
            </div>

            {staff && (
              <label className="field">
                <span className="field-label">本地开图用的服务器标识</span>
                <div className="field-input">
                  <Icon name="server" size={16} />
                  <input
                    type="text"
                    value={draft.localServerKey || ''}
                    placeholder="fcx-1v1-1"
                    onChange={update('localServerKey')}
                  />
                </div>
              </label>
            )}

            <p className="inline-status">
              <span className={`dot dot--${backend?.ok ? 'on' : 'off'}`} />
              {backend?.ok
                ? `已连接 · 服务端 v${backend.version || '0.0.0'}${backend.db === 'up' ? ' · 数据库正常' : ''}`
                : backend?.message || '未连接'}
            </p>
          </section>

          <section {...sectionProps('sound')}>
            <h3>音效</h3>
            <p className="drawer-hint">界面点击、切页、匹配与结算的提示音；关闭后完全静音。</p>
            <label className="field field--row">
              <span className="field-label">界面音效</span>
              <button
                type="button"
                className={`switch${draft.soundEnabled !== false ? ' is-on' : ''}`}
                role="switch"
                aria-checked={draft.soundEnabled !== false}
                onClick={() => {
                  const next = { ...draft, soundEnabled: draft.soundEnabled === false };
                  setDraft(next);
                  onSave?.(next);
                }}
              >
                <i />
              </button>
            </label>
          </section>

          <section {...sectionProps('look')}>
            <h3>外观</h3>
            <p className="drawer-hint">只影响启动器界面，不改游戏画面；保存在本机，换机器要重新设置。</p>
            <div className="look-block">
              <span className="field-label">界面字号</span>
              <div className="look-choices" role="radiogroup" aria-label="界面字号">
                {FONT_SCALES.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    role="radio"
                    aria-checked={ui.fontScale === item.key}
                    className={`look-choice${ui.fontScale === item.key ? ' is-active' : ''}`}
                    onClick={() => setUi(saveUiPrefs({ ...ui, fontScale: item.key }))}
                  >
                    <b>{item.label}</b>
                    <small>{item.desc}</small>
                  </button>
                ))}
              </div>
            </div>
            <label className="field field--row">
              <span className="field-label">减少动效</span>
              <button
                type="button"
                className={`switch${ui.reduceMotion ? ' is-on' : ''}`}
                role="switch"
                aria-checked={ui.reduceMotion}
                onClick={() => setUi(saveUiPrefs({ ...ui, reduceMotion: !ui.reduceMotion }))}
              >
                <i />
              </button>
            </label>
            <p className="drawer-hint">打开后关掉背景流动、hover 位移与弹层进出动画，低配机器更顺。</p>
          </section>

          <section {...sectionProps('render')}>
            <h3>画面与渲染</h3>
            <p className="drawer-hint">进游戏黑屏、花屏或崩溃时，换一种渲染模式或降一档分辨率，不用改游戏文件。</p>
            <div className="render-mode-grid">
              {RENDER_MODES.map((mode) => (
                <button
                  key={mode.key}
                  type="button"
                  className={`render-mode-card${(draft.renderMode || 'auto') === mode.key ? ' is-active' : ''}`}
                  onClick={() => saveRender({ renderMode: mode.key })}
                >
                  <b>{mode.label}</b>
                  <span>{mode.desc}</span>
                  {mode.key === 'auto' ? <em>推荐</em> : null}
                </button>
              ))}
            </div>
            <label className="field">
              <span className="field-label">分辨率</span>
              <select
                value={resolutionValue}
                onChange={(event) => {
                  const [w, h] = event.target.value.split('x').map(Number);
                  saveRender({ renderWidth: w, renderHeight: h });
                }}
              >
                <option value="0x0">跟随游戏内设置</option>
                {resolutionOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
            <label className="field field--row">
              <span className="field-label">减少动态效果</span>
              <button
                type="button"
                className={`switch${draft.reduceMotion ? ' is-on' : ''}`}
                role="switch"
                aria-checked={Boolean(draft.reduceMotion)}
                onClick={() => saveRender({ reduceMotion: !draft.reduceMotion })}
              >
                <i />
              </button>
            </label>
            <label className="field field--row">
              <span className="field-label">窗口化运行</span>
              <button
                type="button"
                className={`switch${draft.renderWindowed ? ' is-on' : ''}`}
                role="switch"
                aria-checked={Boolean(draft.renderWindowed)}
                onClick={() => saveRender({ renderWindowed: !draft.renderWindowed })}
              >
                <i />
              </button>
            </label>
            <div className="render-preview">
              <span>本次启动参数</span>
              <code>{renderPreview}</code>
            </div>
            <p className="drawer-hint">窗口化 + 低分辨率是最稳的排障组合；游戏内视频设置仍可随时再改。</p>
          </section>

          <section {...sectionProps('compat')}>
            <h3>启动兼容</h3>
            <p className="drawer-hint">老电脑上游戏“起来了但没窗口”时打开：窗口化 800×600 + OpenGL + 固定堆大小。</p>
            <label className="field field--row">
              <span className="field-label">兼容模式（窗口化）</span>
              <button
                type="button"
                className={`switch${draft.compatMode ? ' is-on' : ''}`}
                role="switch"
                aria-checked={Boolean(draft.compatMode)}
                onClick={() => {
                  const next = { ...draft, compatMode: !draft.compatMode };
                  setDraft(next);
                  onSave?.(next);
                }}
              >
                <i />
              </button>
            </label>
            <button
              type="button"
              className="btn btn--ghost drawer-actions"
              onClick={async () => {
                try {
                  const result = await window.electronAPI.app.exportDiagnosis();
                  if (result?.canceled) return;
                  toast(`诊断包已导出：${result?.path || ''}`, 'ok');
                } catch (err) {
                  toast(errorText(err, '导出失败，请稍后再试'), 'error');
                }
              }}
            >
              <Icon name="download" size={15} /> 导出诊断包
            </button>
            <p className="drawer-hint">包含启动参数、游戏进程与最近启动日志，老电脑出问题发这个就行。</p>
          </section>

          <section {...sectionProps('security')}>
            <h3>账号安全</h3>
            {/* 没绑邮箱才提示：绑过的账号不再占地方。
                沿用本区块已有的说明行样式（drawer-hint），不新增样式与配色。 */}
            {!boundEmail ? (
              <p className="drawer-hint">绑定邮箱后可以自助找回密码，不用再找管理员。</p>
            ) : null}

            <div className="path-box">
              <span className="path-label">已绑定邮箱</span>
              <code>{boundEmail || '未绑定'}</code>
            </div>

            <label className="field">
              <span className="field-label">QQ 邮箱</span>
              <div className="field-input">
                <Icon name="shield" size={16} />
                <input
                  type="email"
                  value={mail.email}
                  placeholder="you@qq.com"
                  onChange={(e) => setMail({ ...mail, email: e.target.value })}
                />
              </div>
            </label>

            {codeSent ? (
              <label className="field">
                <span className="field-label">6 位验证码</span>
                <div className="field-input">
                  <Icon name="shield" size={16} />
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={mail.code}
                    placeholder="123456"
                    onChange={(e) =>
                      setMail({ ...mail, code: e.target.value.replace(/\D/g, '').slice(0, 6) })
                    }
                  />
                </div>
              </label>
            ) : null}

            <div className="drawer-actions">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={sendEmailCode}
                disabled={mailBusy}
              >
                {codeSent ? '重新发送验证码' : '发送验证码'}
              </button>
              {codeSent ? (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={bindEmail}
                  disabled={mailBusy}
                >
                  绑定邮箱
                </button>
              ) : null}
            </div>

            <h4 className="drawer-subhead">修改密码</h4>
            <label className="field">
              <span className="field-label">当前密码</span>
              <div className="field-input">
                <Icon name="shield" size={16} />
                <input
                  type="password"
                  value={pwd.old}
                  autoComplete="current-password"
                  onChange={(e) => setPwd({ ...pwd, old: e.target.value })}
                />
              </div>
            </label>
            <label className="field">
              <span className="field-label">新密码</span>
              <div className="field-input">
                <Icon name="shield" size={16} />
                <input
                  type="password"
                  value={pwd.next}
                  autoComplete="new-password"
                  placeholder={`至少 ${PASSWORD_MIN} 位，含三类字符`}
                  onChange={(e) => setPwd({ ...pwd, next: e.target.value })}
                />
              </div>
            </label>
            <label className="field">
              <span className="field-label">确认新密码</span>
              <div className="field-input">
                <Icon name="shield" size={16} />
                <input
                  type="password"
                  value={pwd.confirm}
                  autoComplete="new-password"
                  onChange={(e) => setPwd({ ...pwd, confirm: e.target.value })}
                />
              </div>
            </label>
            <button
              type="button"
              className="btn btn-ghost btn-sm btn-block"
              onClick={changePassword}
              disabled={pwdBusy || !pwd.old || !pwd.next}
            >
              {pwdBusy ? '修改中…' : '修改密码（改完需重新登录）'}
            </button>

            <h4 className="drawer-subhead">两步验证（2FA）</h4>
            {totp.enabled ? (
              <>
                <p className="drawer-hint">
                  已开启。登录时除了密码，还需要输入验证器 App 里的 6 位动态码。
                </p>
                {totp.backupCodes.length ? (
                  <div className="path-box">
                    <span className="path-label">备用码（只显示一次，请抄下来）</span>
                    <code>{totp.backupCodes.join('  ')}</code>
                  </div>
                ) : null}
                <label className="field">
                  <span className="field-label">当前密码（用于关闭）</span>
                  <div className="field-input">
                    <Icon name="shield" size={16} />
                    <input
                      type="password"
                      value={totp.password}
                      autoComplete="current-password"
                      onChange={(e) => setTotp({ ...totp, password: e.target.value })}
                    />
                  </div>
                </label>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm btn-block"
                  onClick={disableTotp}
                  disabled={totp.busy || !totp.password}
                >
                  {totp.busy ? '处理中…' : '关闭两步验证'}
                </button>
              </>
            ) : totp.setup ? (
              <>
                <p className="drawer-hint">
                  用验证器 App（Google Authenticator / Microsoft Authenticator）添加下面这串密钥，或手动输入：
                </p>
                <div className="path-box">
                  <span className="path-label">密钥（Base32）</span>
                  <code>{totp.setup.secret}</code>
                </div>
                <div className="path-box">
                  <span className="path-label">otpauth 链接</span>
                  <code>{totp.setup.otpauthUrl}</code>
                </div>
                <label className="field">
                  <span className="field-label">输入 App 显示的 6 位码</span>
                  <div className="field-input">
                    <Icon name="shield" size={16} />
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={totp.code}
                      placeholder="123456"
                      onChange={(e) =>
                        setTotp({ ...totp, code: e.target.value.replace(/\D/g, '').slice(0, 6) })
                      }
                    />
                  </div>
                </label>
                <div className="drawer-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={confirmTotp}
                    disabled={totp.busy || totp.code.length !== 6}
                  >
                    {totp.busy ? '确认中…' : '确认开启'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setTotp({ ...totp, setup: null, code: '' })}
                    disabled={totp.busy}
                  >
                    取消
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="drawer-hint">开启后，即使密码泄露，别人没有你的手机也无法登录。</p>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm btn-block"
                  onClick={startTotp}
                  disabled={totp.busy}
                >
                  {totp.busy ? '生成中…' : '开启两步验证'}
                </button>
              </>
            )}

            <h4 className="drawer-subhead">登录设备</h4>
            <div className="session-list">
              {sessions.length === 0 ? (
                <p className="drawer-hint">暂无会话记录。</p>
              ) : (
                sessions.map((item) => (
                  <div key={item.id} className={`session-row${item.current ? ' is-current' : ''}`}>
                    <div className="session-main">
                      <b>{item.current ? '本机（当前）' : deviceLabel(item.userAgent)}</b>
                      <span>
                        {item.ip || '-'} · {item.lastSeenAt ? String(item.lastSeenAt).slice(0, 10) : '-'}
                      </span>
                    </div>
                    {item.current ? (
                      <span className="session-tag">当前</span>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => revokeSession(item.id)}
                        disabled={sessBusy}
                      >
                        退出
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm btn-block"
              onClick={revokeOthers}
              disabled={sessBusy || sessions.filter((s) => !s.current).length === 0}
            >
              {sessBusy ? '处理中…' : '退出其它所有设备'}
            </button>
          </section>

          <section {...sectionProps('account')}>
            <h3>账号</h3>
            <p className="drawer-hint">头像会显示在标题栏、在线列表和大厅频道里。</p>

            <div className="avatar-picker">
              {AVATAR_CHOICES.map((choice) => (
                <button
                  key={choice}
                  type="button"
                  className={`avatar-option${user?.avatar === choice ? ' is-active' : ''}`}
                  onClick={() => onAvatarChange?.(choice)}
                  title={`使用 ${choice} 作为头像`}
                >
                  {choice}
                </button>
              ))}
              <button
                type="button"
                className={`avatar-option avatar-option--reset${user?.avatar ? '' : ' is-active'}`}
                onClick={() => onAvatarChange?.('')}
                title="用昵称首字"
              >
                首字
              </button>
            </div>

            <div className="avatar-upload-row">
              <label className={`btn btn-ghost btn-sm${uploadingAvatar ? ' is-busy' : ''}`}>
                {uploadingAvatar ? <span className="spinner" /> : <Icon name="spark" size={14} />}
                {uploadingAvatar ? '处理中…' : '上传自定义头像'}
                <input type="file" accept="image/*" hidden onChange={uploadAvatar} />
              </label>
              {user?.avatarUrl ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => onAvatarData?.('')}
                >
                  恢复文字头像
                </button>
              ) : null}
            </div>
            <p className="drawer-hint">支持 jpg / png / webp，自动裁成方形，建议用清晰的头像图。</p>

            <div className="profile-name-block">
              <label className="profile-name-field">
                <span className="field-label">账号</span>
                <div className="profile-name-readonly">
                  <Icon name="user" size={14} />
                  <b>{user?.username || '—'}</b>
                  <em>不可修改</em>
                </div>
              </label>

              <label className="profile-name-field">
                <span className="field-label">游戏昵称</span>
                <div className="profile-name-row">
                  <input
                    className="profile-name-input"
                    type="text"
                    maxLength={16}
                    value={nameDraft}
                    disabled={!user?.canChangeGameName || savingName}
                    onChange={(event) => setNameDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        saveGameName();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={!user?.canChangeGameName || savingName || !nameDraft.trim() || nameDraft.trim() === user?.gameName}
                    onClick={saveGameName}
                  >
                    {savingName ? <span className="spinner" /> : '保存'}
                  </button>
                </div>
                <small className={`profile-name-hint${user?.canChangeGameName ? '' : ' is-locked'}`}>
                  {user?.canChangeGameName
                    ? '每天可修改 1 次，进入服务器会自动同步'
                    : `今天已修改，${nextNameChangeLabel(user?.nextGameNameChangeAt)} 后可再改`}
                </small>
              </label>
            </div>

            <div className="drawer-actions">
              <button type="button" className="btn btn-ghost btn-block" onClick={onLogout}>
                <Icon name="logout" size={15} /> 退出登录
              </button>
            </div>
          </section>

          <section {...sectionProps('about')}>
            <h3>关于</h3>
            <dl className="kv">
              <div>
                <dt>启动器</dt>
                <dd>v{appInfo?.version || '—'}</dd>
              </div>
              <div>
                <dt>最新版本</dt>
                <dd>{updateInfo ? `v${updateInfo.latest}` : '点下面检查'}</dd>
              </div>
              {staff && (
                <>
                  <div>
                    <dt>Electron</dt>
                    <dd>{appInfo?.electron || '—'}</dd>
                  </div>
                  <div>
                    <dt>数据目录</dt>
                    <dd className="kv-path">{appInfo?.userDataDir || '—'}</dd>
                  </div>
                </>
              )}
            </dl>

            <button
              type="button"
              className="btn btn-ghost btn-block"
              style={{ marginTop: 10 }}
              disabled={checking || autoStatus?.status === 'downloading'}
              onClick={async () => {
                setChecking(true);
                try {
                  if (autoStatus?.status === 'downloaded') {
                    await window.electronAPI.update.install();
                    return;
                  }

                  const auto = await window.electronAPI.update.autoCheck();
                  if (auto && (auto.status === 'dev' || auto.status === 'unconfigured')) {
                    const info = await window.electronAPI.update.check();
                    setUpdateInfo(info);
                    toast(
                      auto.status === 'dev'
                        ? '开发模式下只做版本对比，不下载安装包'
                        : '还没配置自动更新源，先用手动检查',
                      'ok'
                    );
                    return;
                  }

                  if (auto?.status === 'current') {
                    toast('已经是最新版本', 'ok');
                    return;
                  }

                  if (auto?.status === 'checking' || auto?.status === 'available') {
                    toast('已开始检查更新，下载进度会显示在下方', 'ok');
                    return;
                  }

                  if (auto?.status === 'downloaded') {
                    toast(`v${auto.version || ''} 已下载，点按钮重启安装`, 'ok');
                    return;
                  }

                  if (auto?.status === 'error') {
                    toast(errorText(auto.message, '检查更新失败，请稍后再试'), 'error');
                  }
                } catch (err) {
                  toast(errorText(err, '操作没成功，请稍后再试'), 'error');
                } finally {
                  setChecking(false);
                }
              }}
            >
              {checking ? (
                <span className="spinner" />
              ) : autoStatus?.status === 'downloaded' ? (
                <Icon name="download" size={14} />
              ) : (
                <Icon name="refresh" size={14} />
              )}
              {checking
                ? '检查中…'
                : autoStatus?.status === 'downloaded'
                  ? `重启安装 v${autoStatus.version || ''}`
                  : '检查更新'}
            </button>

            {autoStatus && ['checking', 'available', 'downloading', 'downloaded', 'error'].includes(autoStatus.status) && (
              <p className="update-status">
                {autoStatus.status === 'checking' && '正在检查更新…'}
                {autoStatus.status === 'available' && `发现 v${autoStatus.version}，正在下载…`}
                {autoStatus.status === 'downloading' && `下载中 ${autoStatus.percent || 0}%`}
                {autoStatus.status === 'downloaded' && `v${autoStatus.version} 已下载，重启后生效`}
                {autoStatus.status === 'error' && `更新失败：${autoStatus.message}`}
              </p>
            )}

            {autoStatus?.status === 'downloading' && (
              <div className="update-progress">
                <span style={{ width: `${autoStatus.percent || 0}%` }} />
              </div>
            )}

            {updateInfo?.hasUpdate && updateInfo.downloadUrl ? (
              <button
                type="button"
                className="btn btn-primary btn-block"
                style={{ marginTop: 8 }}
                onClick={async () => {
                  try {
                    await window.electronAPI.shell.openExternal(updateInfo.downloadUrl);
                  } catch (err) {
                    toast(errorText(err, '操作没成功，请稍后再试'), 'error');
                  }
                }}
              >
                <Icon name="external" size={14} /> 下载 v{updateInfo.latest}
              </button>
            ) : null}

            {staff && (
              <button
                type="button"
                className="btn btn-ghost btn-block"
                style={{ marginTop: 8 }}
                onClick={async () => {
                  try {
                    await window.electronAPI.shell.openDataDir();
                  } catch (err) {
                    toast(errorText(err, '操作没成功，请稍后再试'), 'error');
                  }
                }}
              >
                <Icon name="external" size={14} /> 打开数据目录
              </button>
            )}
          </section>
    </Modal>
  );
}
