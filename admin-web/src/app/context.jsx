// 应用级状态：登录会话、能力清单、提示条、导航、刷新与动效开关。
// 任何模块都通过 useApp() 拿能力判断（can），不自己再存一份角色。
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, getToken, setToken, IS_DEMO } from '../lib/client';
import { CAPABILITIES_DIGEST, CAPABILITIES_VERSION } from '../lib/capabilities.generated';

const AppContext = createContext(null);

// 演示模块只在审核版里参与打包：正式构建里它被换成空壳，loadDemo 是 null，演示相关的代码被整段删掉。
import * as demoModule from '../lib/demo';
const loadDemo = IS_DEMO ? () => Promise.resolve(demoModule) : null;

const MOTION_KEY = 'esf.admin.motion';
let toastSeq = 0;

export function AppProvider({ children }) {
  const [boot, setBoot] = useState('loading'); // loading | anon | ready | forbidden | error
  const [bootError, setBootError] = useState('');
  const [session, setSession] = useState(null);
  const [caps, setCaps] = useState(null);
  const [toasts, setToasts] = useState([]);
  const [refreshToken, setRefreshToken] = useState(0);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [dataTick, setDataTick] = useState(0);
  const [nav, setNav] = useState({ module: 'overview', params: null, seq: 0 });
  const [overview, setOverview] = useState(null);
  const [badges, setBadges] = useState({});
  const [motion, setMotionState] = useState(() => {
    try {
      return window.localStorage.getItem(MOTION_KEY) !== 'off';
    } catch {
      return true;
    }
  });
  const [demoApi, setDemoApi] = useState(null);
  const [demoRole, setDemoRoleState] = useState('');
  const [pendingOldPassword, setPendingOldPassword] = useState('');
  const [staleInfo, setStaleInfo] = useState(null);
  const alive = useRef(true);

  useEffect(() => {
    if (!loadDemo) return undefined;
    let on = true;
    loadDemo().then((m) => {
      if (on) setDemoApi(m);
    });
    return () => {
      on = false;
    };
  }, []);

  useEffect(() => {
    if (demoApi) setDemoRoleState(demoApi.getDemoRole());
  }, [demoApi]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /* ---------- 提示条 ---------- */

  const dismiss = useCallback((id) => {
    setToasts((list) => list.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback(
    (item) => {
      const id = ++toastSeq;
      setToasts((list) => [...list.slice(-2), { id, ...item }]);
      setTimeout(() => dismiss(id), item.ttl || 5200);
    },
    [dismiss]
  );

  const toastError = useCallback(
    (error, title) => {
      toast({ tone: 'bad', title: title || '操作失败', text: (error && error.message) || String(error) });
    },
    [toast]
  );

  /* ---------- 会话 ---------- */

  const load = useCallback(async () => {
    try {
      const me = await api.me();
      // 管理员重置过密码：改密之前不进值班台（服务端也会拦其它接口）。
      if (me && me.user && me.user.mustChangePassword) {
        if (!alive.current) return;
        setSession(me);
        setCaps(null);
        setBoot('password');
        return;
      }
      let capabilities = null;
      try {
        capabilities = await api.capabilities();
      } catch (error) {
        if (error && error.status === 403) {
          if (!alive.current) return;
          setSession(me);
          setCaps(null);
          setBoot('forbidden');
          return;
        }
        throw error;
      }
      if (!alive.current) return;
      // 能力指纹：服务端能力矩阵变了而这个页面没跟着更新 → 整页拒绝。
      // 界面按能力渲染，不一致时既不能按旧能力放行，也不该半信半疑地只读，直接让人刷新。
      if (capabilities.version !== CAPABILITIES_VERSION || capabilities.digest !== CAPABILITIES_DIGEST) {
        setSession(me);
        setCaps(null);
        setStaleInfo({
          serverVersion: capabilities.version,
          serverDigest: capabilities.digest,
          clientVersion: CAPABILITIES_VERSION,
          clientDigest: CAPABILITIES_DIGEST,
        });
        setBoot('stale');
        return;
      }
      setStaleInfo(null);
      setSession(me);
      setCaps(capabilities);
      setBootError('');
      setBoot('ready');
    } catch (error) {
      if (!alive.current) return;
      setSession(null);
      setCaps(null);
      if (error && error.status === 401) {
        setBoot('anon');
      } else {
        setBootError((error && error.message) || '加载失败');
        setBoot('error');
      }
    }
  }, []);

  useEffect(() => {
    if (IS_DEMO) {
      if (!demoApi) return; // 演示模块还没到
      if (demoApi.isDemoSignedIn()) load();
      else setBoot('anon');
      return;
    }
    if (getToken()) load();
    else setBoot('anon');
  }, [load, demoApi]);

  useEffect(() => {
    const onUnauthorized = () => {
      setSession(null);
      setCaps(null);
      setOverview(null);
      setBoot('anon');
      toast({ tone: 'warn', title: '登录已过期', text: '请重新登录。' });
    };
    const onDemoChange = () => {
      if (demoApi) setDemoRoleState(demoApi.getDemoRole());
      setDataTick((n) => n + 1);
      // 先回到加载态再重拉：能力清单是异步的，不这样做界面会先用上一个视角的能力渲染一次、
      // 新能力到了再重挂一次，中间点的任何东西都会被丢掉
      setBoot('loading');
      load();
    };
    const onPasswordRequired = () => {
      setCaps(null);
      setBoot('password');
    };
    window.addEventListener('esf:unauthorized', onUnauthorized);
    window.addEventListener('esf:password-change-required', onPasswordRequired);
    if (IS_DEMO) window.addEventListener('esf:demo-change', onDemoChange);
    return () => {
      window.removeEventListener('esf:unauthorized', onUnauthorized);
      window.removeEventListener('esf:password-change-required', onPasswordRequired);
      if (IS_DEMO) window.removeEventListener('esf:demo-change', onDemoChange);
    };
  }, [load, toast, demoApi]);

  const signIn = useCallback(
    async (username, password) => {
      const data = await api.login(username, password);
      if (data && data.twoFactorRequired) return data;
      // 管理员重置过密码时，改密表单要拿它当「旧密码」
      setPendingOldPassword(password);
      setToken(data.accessToken);
      await load();
      return data;
    },
    [load]
  );

  const verify2fa = useCallback(
    async (challengeToken, code) => {
      const data = await api.verify2fa(challengeToken, code);
      setToken(data.accessToken);
      await load();
      return data;
    },
    [load]
  );

  const signOut = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // 令牌可能已经失效，登出失败不影响本地清理
    }
    setToken('');
    setSession(null);
    setCaps(null);
    setOverview(null);
    setBadges({});
    setBoot('anon');
  }, []);

  /* ---------- 能力 ---------- */

  const can = useCallback((capability) => Boolean(caps && caps.capabilities.includes(capability)), [caps]);

  const canActOn = useCallback(
    (targetRole) => {
      if (!caps || !targetRole || targetRole === 'owner') return false;
      if (caps.role === 'ops') return caps.limits.opsTargetRoles.includes(targetRole);
      return caps.role === 'admin' || caps.role === 'owner';
    },
    [caps]
  );

  /* ---------- 概览（侧栏徽标与概览页共用） ---------- */

  useEffect(() => {
    if (boot !== 'ready' || !caps || !caps.capabilities.includes('overview.view')) return undefined;
    let on = true;
    let busy = false;
    const pull = () => {
      // 页面不可见时不拉；上一轮没结束不发起下一轮（避免轮询风暴）。
      if (document.hidden || busy) return;
      busy = true;
      api.overview()
        .then(
          (data) => {
            if (on) setOverview(data);
          },
          () => {}
        )
        .then(() => {
          busy = false;
        });
    };
    pull();
    if (!autoRefresh) return () => {
      on = false;
    };
    const timer = setInterval(pull, 30000);
    return () => {
      on = false;
      clearInterval(timer);
    };
  }, [boot, caps, refreshToken, autoRefresh, dataTick]);

  const refresh = useCallback(() => setRefreshToken((n) => n + 1), []);

  const setBadge = useCallback((key, value) => {
    setBadges((prev) => (prev[key] === value ? prev : { ...prev, [key]: value }));
  }, []);

  /* ---------- 导航 ---------- */

  const navigate = useCallback((module, params) => {
    setNav((prev) => ({ module, params: params || null, seq: prev.seq + 1 }));
  }, []);

  /* ---------- 动效 ---------- */

  useEffect(() => {
    document.documentElement.dataset.motion = motion ? 'on' : 'off';
    try {
      window.localStorage.setItem(MOTION_KEY, motion ? 'on' : 'off');
    } catch {
      // 隐私模式下写不进去也没关系
    }
  }, [motion]);

  /* ---------- 演示版 ---------- */

  let switchDemoRole = null;
  let resetDemoData = null;
  if (IS_DEMO) {
    switchDemoRole = (next) => {
      if (demoApi) demoApi.setDemoRole(next);
    };
    resetDemoData = () => {
      if (demoApi) demoApi.resetDemo();
      toast({ tone: 'ok', title: '演示数据已重置' });
    };
  }

  /* ---------- 强制改密 ---------- */

  const changePassword = useCallback(
    async (oldPassword, newPassword) => {
      await api.changePassword(oldPassword, newPassword);
      // 改密后服务端让所有旧令牌失效：清掉本地令牌，回登录页用新密码登录
      setToken('');
      setSession(null);
      setCaps(null);
      setOverview(null);
      setPendingOldPassword('');
      setBoot('anon');
      toast({ tone: 'ok', title: '密码已更新', text: '请用新密码登录。' });
    },
    [toast]
  );

  const value = useMemo(
    () => ({
      boot,
      bootError,
      session,
      user: session ? session.user : null,
      caps,
      role: caps ? caps.role : '',
      can,
      canActOn,
      signIn,
      verify2fa,
      signOut,
      reloadSession: load,
      toasts,
      toast,
      toastError,
      dismiss,
      refreshToken,
      refresh,
      autoRefresh,
      setAutoRefresh,
      overview,
      badges,
      setBadge,
      nav,
      navigate,
      motion,
      setMotion: setMotionState,
      dataTick,
      demo: IS_DEMO,
      demoRole,
      switchDemoRole,
      resetDemoData,
      staleInfo,
      changePassword,
      pendingOldPassword,
    }),
    [
      boot,
      bootError,
      session,
      caps,
      can,
      canActOn,
      signIn,
      verify2fa,
      signOut,
      load,
      toasts,
      toast,
      toastError,
      dismiss,
      refreshToken,
      refresh,
      autoRefresh,
      overview,
      badges,
      setBadge,
      nav,
      navigate,
      motion,
      dataTick,
      demoRole,
      switchDemoRole,
      resetDemoData,,
      staleInfo,
      changePassword,
      pendingOldPassword
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp 只能在 AppProvider 里用');
  return value;
}

/** 模块从别的页面跳转过来时带的参数（每次跳转 seq 都会变） */
export function useNavParams(module) {
  const { nav } = useApp();
  if (nav.module !== module) return null;
  return { params: nav.params || {}, seq: nav.seq };
}
