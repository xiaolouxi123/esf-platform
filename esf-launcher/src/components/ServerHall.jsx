import { useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import ServerRoomList from './ServerRoomList';
import ByosServers from './ByosServers';
import { pingTone } from '../lib/format';
import { errorText } from '../lib/errorText';

/** 直连查询：输入 IP:端口 现场查一次，不依赖后台是否登记 */
function LookupBar({ onJoin, busyKey }) {
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const run = async () => {
    const value = address.trim();
    if (!value || busy) return;

    setBusy(true);
    setResult(null);
    try {
      const server = await window.electronAPI.servers.lookup(value);
      setResult(server);
    } catch (err) {
      setResult({ error: errorText(err, '操作没成功，请稍后再试'), address: value });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lookup">
      <div className="lookup-bar">
        <div className="search">
          <Icon name="wifi" size={15} />
          <input
            type="text"
            value={address}
            placeholder="直连查询：输入 IP:端口，例如 114.132.84.150:27016"
            onChange={(event) => setAddress(event.target.value)}
            onKeyDown={(event) => event.key === 'Enter' && run()}
          />
        </div>

        <button type="button" className="btn btn-ghost" onClick={run} disabled={busy}>
          {busy ? <span className="spinner" /> : <Icon name="search" size={15} />}
          {busy ? '查询中…' : '查询'}
        </button>
      </div>

      {result && (
        <div className={`probe${result.error ? ' is-error' : ''}`}>
          {result.error ? (
            <>
              <Icon name="alert" size={15} />
              <span>
                {result.address} 查询失败：{result.error}
              </span>
            </>
          ) : (
            <>
              <div className="probe-main">
                <span className={`dot dot--${result.online ? 'on' : 'off'}`} />
                <b>{result.name || result.registryName || result.address}</b>
                <code>{result.address}</code>
                {result.online ? (
                  <>
                    <span className="tag">
                      <Icon name="map" size={13} /> {result.map || '—'}
                    </span>
                    <span className="tag">
                      <Icon name="users" size={13} /> {result.players}/{result.maxPlayers}
                    </span>
                    <span className={`tag tag--${pingTone(result.ping)}`}>{result.ping}ms</span>
                  </>
                ) : (
                  <span className="tag tag--bad">离线</span>
                )}
              </div>

              <div className="probe-foot">
                {result.registered ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={!result.online || busyKey === result.serverKey}
                    onClick={() =>
                      onJoin({
                        serverKey: result.serverKey,
                        ip: result.ip,
                        port: result.port,
                        name: result.name || result.address,
                      })
                    }
                  >
                    <Icon name="play" size={13} /> 带平台身份加入
                  </button>
                ) : (
                  <span className="probe-hint">
                    这台服没在平台登记。可以把它加进「我的服务器」直接直连（不带平台身份）。
                  </span>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default function ServerHall({
  servers,
  loading,
  onRefresh,
  onJoin,
  favorites,
  onToggleFavorite,
  busyKey,
  toast,
  syncedAt,
  currentUserId,
  onOpenRanked,
  onSpectate,
  onOpenChallenge,
}) {
  const [keyword, setKeyword] = useState('');
  const [filter, setFilter] = useState('all');
  const [mode, setMode] = useState('all');
  const [onlyFree, setOnlyFree] = useState(false);
  const [customServers, setCustomServers] = useState([]);
  const [customOpen, setCustomOpen] = useState(false);
  const [customForm, setCustomForm] = useState({ name: '', address: '' });
  const [customBusy, setCustomBusy] = useState(false);
  const [customError, setCustomError] = useState('');
  const [footOpen, setFootOpen] = useState(false);
  const customRef = useRef(null);

  // 「添加服务器」：只把自建服面板滚进主内容区（.center），绝不碰窗口和标题栏。
  // 原来用 scrollIntoView，它会连带滚动所有可滚祖先；紧接着的 focus() 又会把祖先
  // 滚到「能看见输入框」的位置，于是整页（连标题栏）被顶走一截。
  // 现在只滚 .center，聚焦时用 preventScroll 禁止浏览器再滚任何祖先。
  const openCustom = () => {
    setCustomOpen(true);
    requestAnimationFrame(() => {
      const panel = customRef.current;
      if (!panel) return;
      const scroller = panel.closest('.center');
      if (scroller && scroller.scrollHeight > scroller.clientHeight) {
        const gap = 12;
        const box = scroller.getBoundingClientRect();
        const rect = panel.getBoundingClientRect();
        const below = rect.top - box.top - gap;
        const overflowBottom = rect.bottom - (box.bottom - gap);
        const delta = below > 0 ? below : (overflowBottom > 0 ? overflowBottom : 0);
        if (delta > 0) {
          scroller.scrollTo({ top: scroller.scrollTop + delta, behavior: 'smooth' });
        }
      }
      panel.querySelector('input')?.focus({ preventScroll: true });
    });
  };

  useEffect(() => {
    let alive = true;
    window.electronAPI.servers
      .customList()
      .then((data) => {
        if (alive) setCustomServers(data.servers || []);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const addCustom = async (event) => {
    event.preventDefault();
    if (customBusy) return;

    setCustomError('');
    setCustomBusy(true);
    try {
      const data = await window.electronAPI.servers.customAdd({
        name: customForm.name.trim(),
        address: customForm.address.trim(),
      });
      setCustomServers(data.servers || []);
      setCustomForm({ name: '', address: '' });
      setCustomOpen(false);
      toast?.(`已添加 ${customForm.address.trim()}`, 'ok');
    } catch (err) {
      setCustomError(errorText(err, '操作没成功，请稍后再试'));
    } finally {
      setCustomBusy(false);
    }
  };

  const removeCustom = async (address) => {
    try {
      const data = await window.electronAPI.servers.customRemove(address);
      setCustomServers(data.servers || []);
    } catch (err) {
      setCustomError(errorText(err, '操作没成功，请稍后再试'));
    }
  };

  const visible = servers.filter((server) => {
    if (filter === 'online' && !server.online) return false;
    if (filter === 'fav' && !favorites.has(server.serverKey)) return false;
    if (mode !== 'all' && (server.mode || '混战') !== mode) return false;
    if (onlyFree && (!server.online || server.players >= server.maxPlayers)) return false;

    const text = `${server.name} ${server.map || ''} ${server.ip}`.toLowerCase();
    return text.includes(keyword.trim().toLowerCase());
  });
  const rankOf = (server) => (server.isMatch ? 2 : server.isChallenge ? 1 : 0);
  visible.sort((a, b) => rankOf(b) - rankOf(a));

  const filters = [
    { key: 'all', label: '全部' },
    { key: 'online', label: '在线' },
    { key: 'fav', label: '收藏' },
  ];

  const onlineList = servers.filter((server) => server.online);
  const onlinePlayers = onlineList.reduce((sum, server) => sum + (Number(server.players) || 0), 0);
  const freeList = onlineList.filter(
    (server) => server.players < server.maxPlayers && !server.ranked && !server.challenge
  );
  const offlineCount = servers.length - onlineList.length;
  const fullCount = onlineList.filter((server) => server.players >= server.maxPlayers).length;
  const avgPing = onlineList.length
    ? Math.round(onlineList.reduce((sum, server) => sum + (Number(server.ping) || 0), 0) / onlineList.length)
    : 0;

  const MODE_ORDER = ['单挑', '新手', '混战', '组队', '生存', '剧情', '其他'];
  const modeCounts = new Map();
  for (const server of servers) {
    const key = server.mode || '混战';
    modeCounts.set(key, (modeCounts.get(key) || 0) + 1);
  }
  const modeOptions = [
    { key: 'all', label: '全部模式', count: servers.length },
    ...MODE_ORDER.filter((key) => modeCounts.has(key)).map((key) => ({
      key,
      label: key,
      count: modeCounts.get(key),
    })),
    ...[...modeCounts.keys()]
      .filter((key) => !MODE_ORDER.includes(key))
      .map((key) => ({ key, label: key, count: modeCounts.get(key) })),
  ];

  return (
    <div className="hall servers-page">
      <header className="hero servers-hero hero--dragon">

        <div className="hero-content">
          <div className="eyebrow">
            <Icon name="servers" size={12} />
            服务器大厅
            <b className="eyebrow-status">{onlineList.length > 0 ? '在线' : '全部离线'}</b>
            <span className="eyebrow-note">平台登记 + 直连，两种都能进</span>
          </div>

          <h1 className="hero-title">服务器大厅</h1>

          <div className="hero-tags">
            <span className="tag tag--code">{servers.length} 台已登记</span>
            <span className="tag">15 秒自动刷新</span>
            <span className="tag">AMXX 身份校验</span>
            {offlineCount > 0 && <span className="tag">离线 {offlineCount} 台</span>}
          </div>
        </div>

        <div className="hero-foot">
          <div className="hud">
            <div className="hud-cell hud-cell--rooms">
              <span>在线服务器</span>
              <b>
                {onlineList.length}
                <em>/{servers.length}</em>
              </b>
            </div>
            <div className="hud-cell hud-cell--map">
              <span>在线玩家</span>
              <b>{onlinePlayers}</b>
            </div>
            <div className="hud-cell hud-cell--ping">
              <span>平均延迟</span>
              <b>
                {avgPing > 0 ? avgPing : '—'}
                {avgPing > 0 && <em>ms</em>}
              </b>
            </div>
          </div>

          <div className="hero-actions">
            <button
              type="button"
              className="btn btn-ghost btn-lg servers-refresh"
              onClick={onRefresh}
              disabled={loading}
            >
              {loading ? <span className="spinner" /> : <Icon name="refresh" size={15} />}
              {loading ? '刷新中…' : '刷新列表'}
            </button>
            <button type="button" className="btn btn-primary btn-lg hero-cta" onClick={openCustom}>
              <Icon name="plus" size={15} />
              添加服务器
            </button>
          </div>
        </div>
      </header>

      <div className="servers-filters">
        <div className="search">
          <Icon name="search" size={15} />
          <input
            type="text"
            value={keyword}
            placeholder="筛选：名称 / 地图 / IP"
            onChange={(event) => setKeyword(event.target.value)}
          />
        </div>

        <div className="servers-modes">
          {modeOptions.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`hall-mode${mode === item.key ? ' is-active' : ''}`}
              onClick={() => setMode(item.key)}
            >
              {item.label}
              <em>{item.count}</em>
            </button>
          ))}
        </div>

        <div className="segmented">
          {filters.map((item) => (
            <button
              key={item.key}
              type="button"
              className={filter === item.key ? 'is-active' : ''}
              onClick={() => setFilter(item.key)}
            >
              {item.label}
            </button>
          ))}
          <button
            type="button"
            className={onlyFree ? 'is-active' : ''}
            onClick={() => setOnlyFree((value) => !value)}
            title={`只显示在线且未满、也没有排位/约战锁定的服务器（当前满员 ${fullCount} 台）`}
          >
            有空位 <em>{freeList.length}</em>
          </button>
        </div>
      </div>

      <ServerRoomList
        servers={visible}
        loading={loading}
        onJoin={onJoin}
        busyKey={busyKey}
        favorites={favorites}
        onToggleFavorite={onToggleFavorite}
        syncedAt={syncedAt}
        currentUserId={currentUserId}
        onOpenRanked={onOpenRanked}
        onSpectate={onSpectate}
        onOpenChallenge={onOpenChallenge}
      />

      <div className={`servers-foot${footOpen ? ' is-open' : ''}`}>
        {!footOpen ? (
          <div className="servers-foot-bar">
            <button type="button" className="servers-foot-btn" onClick={() => setFootOpen(true)}>
              <Icon name="server" size={14} />
              我的服务器
              <b>{customServers.length}</b>
            </button>
            <button type="button" className="servers-foot-btn" onClick={() => setFootOpen(true)}>
              <Icon name="wifi" size={14} />
              直连查询
            </button>
            <span className="servers-foot-hint">自定义服只存在本机，不占平台名额</span>
          </div>
        ) : (
          <>
            <div className="servers-foot-head">
              <span>我的服务器与直连查询</span>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setFootOpen(false)}>
                <Icon name="close" size={13} />
                收起
              </button>
            </div>
        <ByosServers toast={toast} />

        <section className={`custom-servers${customServers.length === 0 ? ' is-empty' : ''}`} ref={customRef}>
          {customServers.length === 0 && !customOpen ? (
            <div className="custom-empty-row">
              <span className="custom-empty-icon">
                <Icon name="server" size={15} />
              </span>
              <div className="custom-empty-copy">
                <b>还没有自建服务器</b>
                <small>只存在本机，不走平台登记，也不带平台身份</small>
              </div>
              <button type="button" className="btn btn-sm btn-ghost" onClick={openCustom}>
                <Icon name="plus" size={14} />
                添加服务器
              </button>
            </div>
          ) : (
            <>
              <div className="section-head">
                <h2>
                  我的服务器 <span className="pill">{customServers.length}</span>
                </h2>

                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setCustomOpen((value) => !value)}>
                  <Icon name={customOpen ? 'close' : 'plus'} size={14} />
                  {customOpen ? '收起' : '添加服务器'}
                </button>
              </div>

              {customServers.length > 0 && (
                <p className="custom-hint">
                  只保存在本机，不走平台登记；直连时不带平台身份，AMXX 不会做身份校验。
                </p>
              )}
            </>
          )}

          {customOpen && (
            <form className="custom-form" onSubmit={addCustom}>
              <input
                type="text"
                value={customForm.name}
                placeholder="名称（可选）"
                onChange={(event) => setCustomForm((prev) => ({ ...prev, name: event.target.value }))}
              />
              <input
                type="text"
                value={customForm.address}
                placeholder="IP:端口，例如 1.2.3.4:27016"
                onChange={(event) => setCustomForm((prev) => ({ ...prev, address: event.target.value }))}
              />
              <button type="submit" className="btn btn-primary btn-sm" disabled={customBusy || !customForm.address.trim()}>
                {customBusy ? <span className="spinner" /> : '添加'}
              </button>
            </form>
          )}

          {customError && <p className="custom-error">{customError}</p>}

          {customServers.length > 0 && (
            <div className="custom-list">
              {customServers.map((server) => (
                <div className="custom-row" key={server.address}>
                  <span className="room-flag room-flag--custom">自建</span>
                  <div className="custom-meta">
                    <b>{server.name}</b>
                    <small>{server.address}</small>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => removeCustom(server.address)}
                  >
                    删除
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={busyKey === server.address}
                    onClick={() => onJoin({ custom: true, name: server.name, address: server.address })}
                  >
                    {busyKey === server.address ? <span className="spinner" /> : '加入'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="lookup-panel">
          <div className="section-head">
            <h2>直连查询</h2>
            <span className="lookup-note">不依赖登记</span>
          </div>

          <LookupBar onJoin={onJoin} busyKey={busyKey} />
        </section>
          </>
        )}
      </div>

    </div>
  );
}
