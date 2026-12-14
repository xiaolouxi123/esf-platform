import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from './Icon';
import Avatar from './Avatar';
import { isStaff, roleLabel } from '../lib/format';
import dragonLoop from '../assets/brand-dragon.mp4';
import dragonPoster from '../assets/brand-dragon-poster.webp';

/**
 * 自定义标题栏。
 * 无边框窗口（frame:false）必须自己做拖拽区和最小化/关闭按钮，
 * 否则窗口既拖不动也关不掉。
 */
export default function TitleBar({
  page = 'lobby',
  onPage,
  user,
  coins = 0,
  online = 0,
  onOpenSettings,
  minimal = false,
  reduceMotion = false,
  appInfo = null,
}) {
  const staff = isStaff(user?.role);
  // 审核版标识：顶栏常驻，提醒这台连的是哪套数据（生产 / 本地）。
  const reviewOnProd = Boolean(appInfo?.review) && String(appInfo.apiBaseUrl || '').includes('119.29.82.217');
  const reviewBadge = appInfo?.review
    ? { text: reviewOnProd ? '审核版 · 生产数据' : '审核版 · 本地', prod: reviewOnProd }
    : null;
  const brandRef = useRef(null);
  const navRef = useRef(null);
  // 2026-12-09 顶栏神龙动画：顶栏徽章已移除，神龙从品牌文字左缘起画（龙在品牌文字前层），
  // 宽度按「品牌文字左缘 → 导航左缘」自适应，绝不压到导航按钮
  const [dragonBox, setDragonBox] = useState({ left: 0, width: 0 });
  const [motionOff, setMotionOff] = useState(Boolean(reduceMotion));

  // 「关闭动效」有三条来源：设置开关（.app-root.is-static-motion）、系统偏好、调用方传入的 prop
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    const root = document.querySelector('.app-root');
    const sync = () =>
      setMotionOff(Boolean(reduceMotion) || Boolean(mq?.matches) || Boolean(root?.classList.contains('is-static-motion')));
    sync();
    mq?.addEventListener?.('change', sync);
    const mo = root && typeof MutationObserver !== 'undefined' ? new MutationObserver(sync) : null;
    mo?.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => {
      mq?.removeEventListener?.('change', sync);
      mo?.disconnect();
    };
  }, [reduceMotion]);

  useLayoutEffect(() => {
    const measure = () => {
      const brand = brandRef.current;
      if (!brand) return;
      const b = brand.getBoundingClientRect();
      const nav = navRef.current;
      const limit = nav ? nav.getBoundingClientRect().left - 10 : b.right + 120;
      const width = Math.max(0, Math.min(216, Math.round(limit - b.left)));
      setDragonBox({ left: 0, width });
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(document.documentElement);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [minimal, staff]);

  const navItems = [
    { key: 'lobby', label: '大厅', icon: 'home' },
    { key: 'ranked', label: '排位', icon: 'trophy' },
    { key: 'challenges', label: '约战', icon: 'swords' },
    { key: 'servers', label: '服务器', icon: 'server' },
    { key: 'assets', label: '资源库', icon: 'spark' },
    ...(staff ? [{ key: 'admin', label: '管理台', icon: 'shield' }] : []),
    { key: 'settings', label: '设置', icon: 'settings' },
  ];

  const handleNav = (key) => {
    if (key === 'settings') {
      onOpenSettings?.();
      return;
    }
    onPage?.(key);
  };

  return (
    <header className={`titlebar${minimal ? ' titlebar--minimal' : ''}`}>
      <div className="brand" ref={brandRef}>
        <span className="brand-text">
          <b>ESF PLATFORM</b>
          <small>DRAGON BALL · ONLINE</small>
        </span>
        {dragonBox.width > 60 ? (
          <span className="brand-dragon-stage" style={{ left: dragonBox.left, width: dragonBox.width }}>
            {motionOff ? (
              <img className="brand-dragon brand-dragon--still" src={dragonPoster} alt="" aria-hidden="true" />
            ) : (
              <video
                className="brand-dragon"
                src={dragonLoop}
                poster={dragonPoster}
                autoPlay
                loop
                muted
                playsInline
                aria-hidden="true"
              />
            )}
          </span>
        ) : null}
      </div>

      {!minimal && (
        <nav className="nav" ref={navRef} aria-label="主导航">
          {navItems.map((item) => {
            const active = page === item.key;
            return (
              <button
                key={item.key}
                type="button"
                className={`nav-item${active ? ' is-active' : ''}`}
                data-sfx={item.key === 'settings' ? 'click' : 'tab'}
                // 2026-12-12：告诉读屏「当前在哪一页」，别只靠颜色区分
                aria-current={active ? 'page' : undefined}
                onClick={() => handleNav(item.key)}
              >
                <Icon name={item.icon} size={16} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      )}

      <div className="titlebar-right">
        {user && !minimal && (
          <div className="tb-chips">
            <span className="tb-chip" title="金币">
              <b>{Number(coins || 0).toLocaleString('zh-CN')}</b> 金币
            </span>
            <span className="tb-chip" title="在线房间">
              <i /> {online} 间房
            </span>
          </div>
        )}

        {user && !minimal && (
          <button type="button" className="user-chip" onClick={onOpenSettings} title="账号与平台设置">
            <Avatar user={user} />
            <span className="user-meta">
              <b>{user.gameName || user.username}</b>
              <small>
                <span className={`role-badge role-${user.role}`}>{roleLabel(user.role)}</span>
              </small>
            </span>
          </button>
        )}

        {reviewBadge ? (
          <span
            className={`tb-review-badge${reviewBadge.prod ? ' is-prod' : ''}`}
            title={`审核版：当前后端 ${appInfo.apiBaseUrl || '未知'}；只读复核，不要改生产数据`}
          >
            {reviewBadge.text}
          </span>
        ) : null}

        <div className="win-btns">
          <button
            type="button"
            className="win-btn"
            title="最小化"
            onClick={() => window.electronAPI?.win?.minimize?.()}
          >
            <Icon name="minimize" size={14} />
          </button>
          <button
            type="button"
            className="win-btn win-btn--danger"
            title="关闭"
            onClick={() => window.electronAPI?.win?.close?.()}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      </div>
    </header>
  );
}
