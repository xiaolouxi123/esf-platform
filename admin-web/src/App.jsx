import { Fragment, useEffect, useMemo, useState } from 'react';
import { useApp } from './app/context';
import { IS_DEMO } from './lib/client';
import { Banner, Button, Field, Icon, Input, Seg, Spinner, Switch, Toasts, cx } from './ui';
import { ROLE_LABELS } from './lib/format';
import Login from './modules/Login';
import Overview from './modules/Overview';
import Rooms from './modules/Rooms';
import Users from './modules/Users';
import Assets from './modules/Assets';
import Announcements from './modules/Announcements';
import Logs from './modules/Logs';

const MODULES = [
  { id: 'overview', label: '概览', sub: '今天值班先看这里', icon: 'overview', cap: 'overview.view', group: '值班', Component: Overview },
  { id: 'rooms', label: '房间与服务器', sub: '平台记的和服务器上的是不是一回事', icon: 'rooms', cap: 'rooms.view', group: '值班', Component: Rooms },
  { id: 'users', label: '玩家与账号', sub: '找人、看详情、处置与举报', icon: 'users', cap: 'users.view', group: '账号与内容', Component: Users },
  { id: 'assets', label: '资源审核', sub: '待审、新版本、精选与合集', icon: 'assets', cap: 'assets.review', group: '账号与内容', Component: Assets },
  {
    id: 'announcements',
    label: '公告与版本',
    sub: '公告、维护模式、版本记录与更新包',
    icon: 'notices',
    cap: ['notices.edit', 'releases.view'],
    group: '发布与追溯',
    Component: Announcements,
  },
  { id: 'logs', label: '运维日志', sub: '谁在什么时候动了什么', icon: 'logs', cap: 'logs.view', group: '发布与追溯', Component: Logs },
];

function allowed(module, can) {
  return Array.isArray(module.cap) ? module.cap.some(can) : can(module.cap);
}

function badgeFor(module, overview, badges) {
  if (module.id === 'rooms') return badges.rooms ? { count: badges.rooms, tone: 'bad' } : null;
  if (module.id === 'users' && overview && overview.reports.open) return { count: overview.reports.open, tone: 'warn' };
  if (module.id === 'assets' && overview) {
    const count = overview.assets.pending + overview.assets.pendingVersions;
    return count ? { count, tone: 'warn' } : null;
  }
  return null;
}

function DemoBar({ role, onRole, onReset }) {
  return (
    <div className="demo-bar">
      <Icon name="info" size={15} />
      <span>
        <strong>演示数据 · 未连接后端</strong>　这里看到的一切都是内置的示例，改动只影响这个页面。
      </span>
      <span className="grow" />
      <span>切换视角</span>
      <Seg
        value={role}
        onChange={onRole}
        options={[
          { value: 'ops', label: '运营' },
          { value: 'admin', label: '管理员' },
          { value: 'owner', label: '所有者' },
        ]}
      />
      <Button size="sm" variant="ghost" icon="reset" onClick={onReset}>
        重置数据
      </Button>
    </div>
  );
}

function Centered({ children }) {
  return (
    <div className="login">
      <div className="login-card">{children}</div>
    </div>
  );
}

/** 管理员重置过密码：改完之前不进值班台（服务端也会拦其它接口）。 */
function PasswordChange() {
  const { changePassword, pendingOldPassword, user, signOut } = useApp();
  const [oldPassword, setOldPassword] = useState(pendingOldPassword || '');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    if (next.length < 10) return setError('新密码至少 10 位');
    if (next !== confirm) return setError('两次输入的新密码不一致');
    if (next === oldPassword) return setError('新密码不能和临时密码一样');
    setBusy(true);
    setError('');
    try {
      await changePassword(oldPassword, next);
    } catch (err) {
      setError((err && err.message) || '修改失败');
      setBusy(false);
    }
  }

  return (
    <Centered>
      <div className="login-title">先改密码</div>
      <div className="login-sub">
        管理员给你重置过密码。改完之前，值班台不开放其它功能。
        {user ? '（' + user.username + '）' : ''}
      </div>
      <form onSubmit={submit} className="col" style={{ gap: 12 }}>
        <Field label="当前密码（管理员给的临时密码）">
          <Input type="password" value={oldPassword} onChange={setOldPassword} autoComplete="current-password" />
        </Field>
        <Field label="新密码（至少 10 位）">
          <Input type="password" value={next} onChange={setNext} autoComplete="new-password" />
        </Field>
        <Field label="再输一遍新密码">
          <Input type="password" value={confirm} onChange={setConfirm} autoComplete="new-password" />
        </Field>
        {error ? <Banner tone="bad">{error}</Banner> : null}
        <div className="row">
          <Button type="submit" variant="primary" loading={busy}>
            保存新密码
          </Button>
          <Button variant="ghost" onClick={signOut} disabled={busy}>
            退出登录
          </Button>
        </div>
      </form>
    </Centered>
  );
}

export default function App() {
  const {
    boot,
    bootError,
    user,
    role,
    can,
    nav,
    navigate,
    overview,
    badges,
    toasts,
    dismiss,
    refresh,
    autoRefresh,
    setAutoRefresh,
    motion,
    setMotion,
    signOut,
    reloadSession,
    dataTick,
    demo,
    demoRole,
    switchDemoRole,
    resetDemoData,
    staleInfo,
  } = useApp();

  const visible = useMemo(() => MODULES.filter((module) => allowed(module, can)), [can]);
  const active = visible.find((module) => module.id === nav.module) || visible[0] || null;

  useEffect(() => {
    if (active && active.id !== nav.module) navigate(active.id);
  }, [active, nav.module, navigate]);

  if (boot === 'loading') {
    return (
      <div className="login">
        <Spinner />
      </div>
    );
  }

  if (boot === 'anon') {
    return (
      <>
        <Login />
        <Toasts items={toasts} onDismiss={dismiss} />
      </>
    );
  }

  if (boot === 'password') {
    return (
      <>
        <PasswordChange />
        <Toasts items={toasts} onDismiss={dismiss} />
      </>
    );
  }

  if (boot === 'stale') {
    return (
      <Centered>
        <div className="login-title">这个页面该更新了</div>
        <div className="login-sub">
          服务端的能力矩阵已经变了，这个页面还是按旧能力渲染的：继续用会看得到点不动，或者点得到不该点的。请刷新页面拿最新版值班台。
        </div>
        {staleInfo ? (
          <div className="inline-note">
            服务端：版本 {String(staleInfo.serverVersion)} · 指纹 {String(staleInfo.serverDigest)}
            <br />
            本页：版本 {String(staleInfo.clientVersion)} · 指纹 {String(staleInfo.clientDigest)}
          </div>
        ) : null}
        <div className="row">
          <Button variant="primary" icon="refresh" onClick={() => window.location.reload()}>
            刷新页面
          </Button>
          <Button variant="ghost" icon="logout" onClick={signOut}>
            退出登录
          </Button>
        </div>
      </Centered>
    );
  }

  if (boot === 'forbidden') {
    return (
      <Centered>
        <div className="login-title">这个账号进不了值班台</div>
        <div className="login-sub">
          值班台只对运营、管理员和所有者开放。当前账号：{user ? user.username : '—'}
          {user && user.role ? '（' + (ROLE_LABELS[user.role] || user.role) + '）' : ''}
        </div>
        <Button variant="ghost" icon="logout" onClick={signOut}>
          换个账号登录
        </Button>
      </Centered>
    );
  }

  if (boot === 'error' || !active) {
    return (
      <Centered>
        <div className="login-title">值班台没起来</div>
        <div className="login-sub">{bootError || '没有可用的模块'}</div>
        <div className="row">
          <Button variant="primary" icon="refresh" onClick={reloadSession}>
            重试
          </Button>
          <Button variant="ghost" icon="logout" onClick={signOut}>
            退出登录
          </Button>
        </div>
      </Centered>
    );
  }

  const Active = active.Component;
  const displayName = (user && (user.gameName || user.username)) || '';

  return (
    <div className="app">
      <aside className="rail">
        <div className="brand">
          <div className="brand-mark">
            <i />
          </div>
          <div>
            <div className="brand-name">ESF 值班台</div>
            <div className="brand-sub">平台管理 · 内部</div>
          </div>
        </div>

        <nav className="nav">
          {visible.map((module, index) => {
            const badge = badgeFor(module, overview, badges);
            return (
              <Fragment key={module.id}>
                {index === 0 || visible[index - 1].group !== module.group ? (
                  <div className="nav-group">{module.group}</div>
                ) : null}
                <button
                  type="button"
                  className={cx('nav-item', active.id === module.id && 'is-active')}
                  onClick={() => navigate(module.id)}
                >
                  <Icon name={module.icon} size={17} />
                  <span>{module.label}</span>
                  {badge ? <span className={cx('nav-badge', 'is-' + badge.tone)}>{badge.count}</span> : null}
                </button>
              </Fragment>
            );
          })}
        </nav>

        <div className="rail-foot">
          <div className="who">
            <div className="avatar">{displayName.slice(0, 1)}</div>
            <div className="grow">
              <div className="who-name truncate">{displayName}</div>
              <div className="who-role truncate">
                {ROLE_LABELS[role] || role} · @{user ? user.username : ''}
              </div>
            </div>
          </div>
          <Button variant="ghost" size="sm" icon="logout" block onClick={signOut}>
            退出登录
          </Button>
        </div>
      </aside>

      <div className="main">
        {IS_DEMO ? <DemoBar role={demoRole} onRole={switchDemoRole} onReset={resetDemoData} /> : null}

        <header className="topbar">
          <div>
            <div className="topbar-title">{active.label}</div>
            <div className="topbar-sub">{active.sub}</div>
          </div>
          <div className="topbar-right">
            <span className="row" style={{ gap: 6 }}>
              <span className="muted" style={{ fontSize: 12 }}>
                自动刷新
              </span>
              <Switch checked={autoRefresh} onChange={setAutoRefresh} label="自动刷新" />
            </span>
            <span className="row" style={{ gap: 6 }}>
              <span className="muted" style={{ fontSize: 12 }}>
                动效
              </span>
              <Switch checked={motion} onChange={setMotion} label="界面动效" />
            </span>
            <Button variant="ghost" size="sm" icon="refresh" onClick={refresh}>
              刷新
            </Button>
          </div>
        </header>

        <main className="content">
          <Active key={active.id + ':' + role + ':' + dataTick} />
        </main>
      </div>

      <Toasts items={toasts} onDismiss={dismiss} />
    </div>
  );
}
