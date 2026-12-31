import { useCallback, useEffect, useRef, useState } from 'react';
import TitleBar from './components/TitleBar';
import Icon from './components/Icon';
import Toast from './components/Toast';
import LoginPage from './components/LoginPage';
import RegisterPage from './components/RegisterPage';
import Lobby from './components/Lobby';
import ErrorBoundary from './components/ErrorBoundary';
import DialogHost from './components/DialogHost';
import { askConfirm } from './lib/dialog';
import { bindUiSfx, playSfx, setSoundEnabled } from './lib/sfx';
import { applyUiPrefs, readUiPrefs } from './lib/uiPrefs';
import { bindLbxPressFx } from './lib/lbxFx';
import './App.css';
import './styles/rank-theme.css';
import './styles/lbx-polish.css';
import './styles/auth-art.css';
import { errorText } from './lib/errorText';

function Splash({ message }) {
  return (
    <div className="splash">
      <div className="splash-mark">
        <Icon name="shield" size={30} />
      </div>
      <h1>ESF PLATFORM</h1>
      <p>{message}</p>
      <span className="splash-bar">
        <span />
      </span>
    </div>
  );
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [bootMessage, setBootMessage] = useState('正在连接平台服务…');
  const [user, setUser] = useState(null);
  const [settings, setSettings] = useState(null);
  const [appInfo, setAppInfo] = useState(null);
  const [backend, setBackend] = useState({ ok: false, message: '检测中…' });
  const [notice, setNotice] = useState('');
  const [inviteRequired, setInviteRequired] = useState(false);
  const [authPage, setAuthPage] = useState('login');
  // 2026-12-12：提示改成队列。改前只有一条状态，新提示直接把旧的顶掉，
  // 连续操作时前面的结果会凭空消失；现在最多同时留 3 条，超出的顶掉最旧的。
  const [toasts, setToasts] = useState([]);
  const [forcePwd, setForcePwd] = useState(null);

  const toastSeq = useRef(0);
  // 强制改密弹窗打开期间，服务端会把其它接口都拒掉（请先修改密码）。
  // 这时后台轮询的报错不该弹出来刷屏：弹窗自己会把错误显示在表单里。
  const forcePwdOpen = useRef(false);
  // ref 只在 effect 里写：渲染期写 ref 会让组件不按预期更新（react-hooks/refs）。
  useEffect(() => {
    forcePwdOpen.current = Boolean(forcePwd);
  }, [forcePwd]);
  const showToast = useCallback((message, tone = 'ok') => {
    if (tone === 'error' && forcePwdOpen.current) return;
    if (tone === 'error') playSfx('error');
    toastSeq.current += 1;
    const id = `${Date.now()}-${toastSeq.current}`;
    setToasts((prev) => [...prev, { id, message, tone, at: Date.now() }].slice(-3));
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  // 悬停与点击的界面音效统一由这一处挂载，组件里不再各点各响
  useEffect(() => bindUiSfx(), []);
  useEffect(() => bindLbxPressFx(), []);
  // 界面字号 / 减少动效：启动时套一次，改设置时由设置抽屉直接写到 <html>
  useEffect(() => applyUiPrefs(readUiPrefs()), []);

  useEffect(() => {
    const report = (raw) => {
      // 全局兜底：原始错误串不再直接甩给玩家（技术串会露出来），统一走 errorText；
      // 完整错误仍然打在 console 里，排查不受影响。
      showToast(errorText(raw, '操作没成功，请稍后再试'), 'error');
    };
    const onError = (event) => {
      console.error('[app] uncaught', event?.error || event?.message);
      report(event?.error?.message || event?.message);
    };
    const onReject = (event) => {
      console.error('[app] unhandled rejection', event?.reason);
      report(event?.reason?.message || event?.reason);
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onReject);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onReject);
    };
  }, [showToast]);

  const notifySanctions = useCallback(
    (sanctions) => {
      const item = sanctions
        .slice()
        .sort((a, b) => Number(b.id) - Number(a.id))
        .find((row) => row.kind === 'mute' || row.kind === 'warn');
      if (!item) return;
      const until = item.expiresAt
        ? `（至 ${String(item.expiresAt).slice(0, 10)}）`
        : item.kind === 'mute'
          ? ''
          : '';
      showToast(`管理处理：${item.kind === 'mute' ? '禁言' : '警告'}${until} · ${item.reason || ''}`, 'error');
    },
    [showToast]
  );

  const checkBackend = useCallback(async () => {
    try {
      const config = await window.electronAPI.app.config();
      setBackend({
        ok: true,
        version: config.version,
        db: config.db,
        maintenance: config.maintenance,
      });
      setNotice(config.notice || '');
      setInviteRequired(Boolean(config.inviteRequired));
      return true;
    } catch (err) {
      setBackend({ ok: false, message: errorText(err, '操作没成功，请稍后再试') });
      return false;
    }
  }, []);

  useEffect(() => {
    const off = window.electronAPI?.game?.onMatchEnd?.(({ seconds } = {}) => {
      showToast(`比赛已结束，${seconds || 10} 秒后自动退出游戏`, 'ok');
    });
    return () => {
      if (typeof off === 'function') off();
    };
  }, [showToast]);

  useEffect(() => {
    let alive = true;

    (async () => {
      if (!window.electronAPI) {
        setBackend({ ok: false, message: '未在 Electron 环境运行' });
        setBooting(false);
        return;
      }

      try {
        const [loadedSettings, info] = await Promise.all([
          window.electronAPI.settings.get(),
          window.electronAPI.app.info(),
        ]);
        if (!alive) return;
        setSettings(loadedSettings);
        setSoundEnabled(loadedSettings?.soundEnabled !== false);
        setAppInfo(info);
      } catch (err) {
        if (!alive) return;
        setBackend({ ok: false, message: errorText(err, '操作没成功，请稍后再试') });
      }

      await checkBackend();
      if (!alive) return;

      setBootMessage('正在恢复登录状态…');
      try {
        const { user: me, sanctions } = await window.electronAPI.auth.me();
        if (alive) setUser(me);
        if (alive && sanctions && sanctions.length) notifySanctions(sanctions);
      } catch {
        /* 没登录就留在登录页 */
      } finally {
        if (alive) setBooting(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [checkBackend, notifySanctions]);

  const handleLogin = async ({ username, password, challengeToken, code }) => {
    const result = challengeToken
      ? await window.electronAPI.auth.twoFactor(challengeToken, code)
      : await window.electronAPI.auth.login(username, password);
    if (result?.twoFactorRequired) return result;
    let me = result.user;
    try {
      // 登录响应只带基础字段；再拉一次 /me 获取改名冷却等资料元数据。
      const fresh = await window.electronAPI.auth.me();
      if (fresh?.user) me = fresh.user;
      if (fresh?.sanctions?.length) notifySanctions(fresh.sanctions);
    } catch {
      /* 元数据拿不到时不影响登录 */
    }
    setUser(me);
    // 管理员重置过密码：登录后强制改密（旧密码就是他刚才输入的临时密码）
    if (me.mustChangePassword && password) {
      setForcePwd({ oldPassword: password, next: '', confirm: '', busy: false });
    }
    showToast(`欢迎回来，${me.gameName || me.username}`, 'ok');
    await checkBackend();
  };

  const submitForcePwd = async (event) => {
    event.preventDefault();
    if (!forcePwd || forcePwd.busy) return;
    // 与服务端口径一致：至少 10 位（服务端还会查弱密码）
    if (forcePwd.next.length < 10) return setForcePwd({ ...forcePwd, error: '新密码至少 10 位' });
    if (forcePwd.next !== forcePwd.confirm) return setForcePwd({ ...forcePwd, error: '两次输入的新密码不一致' });

    setForcePwd({ ...forcePwd, busy: true, error: '' });
    try {
      await window.electronAPI.auth.updateProfile({
        oldPassword: forcePwd.oldPassword,
        newPassword: forcePwd.next,
      });
      // 主进程已经清掉本地登录态（旧令牌全部失效）：直接回登录页，不再弹「退出登录？」确认。
      setForcePwd(null);
      setUser(null);
      showToast('密码已更新，请用新密码重新登录', 'ok');
    } catch (err) {
      setForcePwd({ ...forcePwd, busy: false, error: errorText(err, '修改没成功，请稍后再试') });
    }
  };

  const handleGuest = async () => {
    try {
      const result = await window.electronAPI.launch.guest();
      showToast(result.switched ? '已重启游戏，平台已收进托盘' : '已启动游戏，平台已收进托盘', 'ok');
    } catch (err) {
      showToast(errorText(err, '操作没成功，请稍后再试'), 'error');
    }
  };

  const handleRegister = async (payload) => {
    await window.electronAPI.auth.register(payload);
    setAuthPage('login');
    showToast('账号创建成功，请登录', 'ok');
  };

  const handleLogout = async () => {
    const ok = await askConfirm({
      title: '退出登录？',
      message: '退出后需要重新输入账号和密码；正在进行的对局不受影响。',
      confirmText: '退出登录',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await window.electronAPI.auth.logout();
    } catch {
      /* 本地照样清 */
    }
    setUser(null);
    setAuthPage('login');
    showToast('已退出登录', 'ok');
  };

  const handleSettingsChanged = (next) => {
    setSettings(next);
    setSoundEnabled(next?.soundEnabled !== false);
    checkBackend();
  };

  const handleAvatarChange = async (avatar) => {
    try {
      const result = await window.electronAPI.auth.updateProfile({ avatar });
      setUser(result.user);
      showToast(avatar ? `头像已换成 ${avatar}` : '头像已改回昵称首字', 'ok');
    } catch (err) {
      showToast(errorText(err, '操作没成功，请稍后再试'), 'error');
    }
  };

  const handleAvatarData = async (avatarData) => {
    try {
      const result = await window.electronAPI.auth.updateProfile({ avatarData });
      setUser(result.user);
      showToast(avatarData ? '自定义头像已更新' : '头像已恢复为文字', 'ok');
    } catch (err) {
      showToast(errorText(err, '操作没成功，请稍后再试'), 'error');
    }
  };

  const handleGameNameChange = async (gameName) => {
    const result = await window.electronAPI.auth.updateProfile({ gameName });
    setUser(result.user);
    showToast('游戏昵称已更新，进入服务器会自动同步', 'ok');
  };

  if (booting) return <Splash message={bootMessage} />;

  return (
    <div className={`app-root${settings?.reduceMotion ? ' is-static-motion' : ''}`}>
      {user ? (
        <ErrorBoundary key={user.id}>
        <Lobby
          user={user}
          settings={settings}
          appInfo={appInfo}
          backend={backend}
          notice={notice}
          toast={showToast}
          onSettingsChanged={handleSettingsChanged}
          onLogout={handleLogout}
          onAvatarChange={handleAvatarChange}
          onAvatarData={handleAvatarData}
          onGameNameChange={handleGameNameChange}
        />
        </ErrorBoundary>
      ) : (
        <div className="auth-shell">
          <TitleBar minimal appInfo={appInfo} />
          {authPage === 'login' ? (
            <LoginPage
              onLogin={handleLogin}
              onGoRegister={() => setAuthPage('register')}
              onGuest={handleGuest}
              backend={backend}
              appInfo={appInfo}
              notice={notice}
            />
          ) : (
            <RegisterPage
              onRegister={handleRegister}
              onGoLogin={() => setAuthPage('login')}
              inviteRequired={inviteRequired}
            />
          )}
        </div>
      )}

      {forcePwd ? (
        <div className="auth-forgot" style={{ position: 'fixed', zIndex: 60 }}>
          <form className="auth-forgot-card" onSubmit={submitForcePwd}>
            <header className="auth-forgot-head">
              <span className="eyebrow">安全提醒</span>
              <h3>请设置新密码</h3>
              <p>管理员重置了你的密码，设置新密码后才能继续使用平台。</p>
            </header>
            <label className="field">
              <span className="field-label">新密码</span>
              <div className="field-input">
                <input
                  type="password"
                  autoFocus
                  value={forcePwd.next}
                  placeholder="至少 10 位"
                  onChange={(e) => setForcePwd({ ...forcePwd, next: e.target.value })}
                />
              </div>
            </label>
            <label className="field">
              <span className="field-label">确认新密码</span>
              <div className="field-input">
                <input
                  type="password"
                  value={forcePwd.confirm}
                  placeholder="再输一次"
                  onChange={(e) => setForcePwd({ ...forcePwd, confirm: e.target.value })}
                />
              </div>
            </label>
            {forcePwd.error ? (
              <p className="form-error" role="alert" aria-atomic="true">
                {forcePwd.error}
              </p>
            ) : null}
            <button type="submit" className="btn btn-primary btn-block" disabled={forcePwd.busy}>
              {forcePwd.busy ? '保存中…' : '保存并重新登录'}
            </button>
          </form>
        </div>
      ) : null}

      <DialogHost />
      <Toast toasts={toasts} onDone={dismissToast} />
    </div>
  );
}
