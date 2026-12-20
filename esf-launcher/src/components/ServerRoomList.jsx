import { Fragment, useCallback, useEffect, useState } from 'react';
import Icon from './Icon';
import EmptyState from './EmptyState';
import { errorText } from '../lib/errorText';

const KIND_LABEL = { match: '比赛服', challenge: '约战服', public: '公开服' };
const KIND_GROUP = { match: '比赛服', challenge: '约战服', public: '公开服' };
const KIND_NOTE = {
  match: '天梯 / 约战专用，开赛时整台锁定',
  challenge: '自定义约战专用，开赛时整台锁定',
  public: '所有人可进，不参与排位与约战',
};
const kindOf = (server) => (server.isMatch ? 'match' : server.isChallenge ? 'challenge' : 'public');
const flagOf = (server) => {
  const name = server.name || '';
  if (/^2\.1/.test(name)) return 'EVM';
  const tag = /\[ESF-([A-Z0-9]+)\]/i.exec(name);
  if (tag) return tag[1].toUpperCase();
  return String(server.serverKey || '').split('-')[0].toUpperCase();
};
import Avatar from './Avatar';
import { formatClock, pingTone } from '../lib/format';
import { canSpectateServer, spectateSeatsFull } from '../lib/spectate';
import {
  isArenaParticipant,
  isArenaSpectating,
  isArenaQueued,
  arenaSpectateOpen,
} from '../lib/spectate';

/** 三格信号条：延迟越低亮得越多 */
function PingBars({ ping, online }) {
  const level = !online ? 0 : ping <= 60 ? 3 : ping <= 140 ? 2 : 1;
  return (
    <span className={`ping-bars ping-bars--${level}`} aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

function severityOf(server) {
  if (!server.online) return 'offline';
  if (server.maxPlayers > 0 && server.players >= server.maxPlayers) return 'full';
  return pingTone(server.ping);
}

/**
 * 房间列表：表格行 + 点击展开实时详情（玩家 / 分数 / 在线时长）。
 *
 * 颜色区分：延迟分档 + 满房（红）+ 离线（灰）；
 * 展开后现场查 A2S，避免把每台服的玩家列表都提前拉一遍。
 */
export default function ServerRoomList({
  servers = [],
  loading = false,
  onJoin,
  busyKey = '',
  favorites,
  onToggleFavorite,
  emptyText = '没有符合条件的房间',
  syncedAt = null,
  showGroups = true,
  currentUserId = null,
  onOpenRanked,
  onSpectate,
  onOpenChallenge,
  onQueue,
}) {
  const [openKey, setOpenKey] = useState('');
  const [details, setDetails] = useState({});
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const secondsAgo = syncedAt ? Math.max(0, Math.round((now - syncedAt) / 1000)) : null;

  const loadDetail = useCallback(async (key, force = false) => {
    if (!force) {
      setDetails((prev) => {
        if (prev[key] && prev[key].data) return prev;
        return { ...prev, [key]: { loading: true } };
      });
    } else {
      setDetails((prev) => ({ ...prev, [key]: { ...prev[key], loading: true, error: '' } }));
    }

    try {
      const data = await window.electronAPI.servers.detail({ serverKey: key });
      setDetails((prev) => ({ ...prev, [key]: { data, loading: false } }));
    } catch (err) {
      setDetails((prev) => ({ ...prev, [key]: { loading: false, error: errorText(err, '操作没成功，请稍后再试') } }));
    }
  }, []);

  const toggle = (server) => {
    const key = server.serverKey;
    if (openKey === key) {
      setOpenKey('');
      return;
    }
    setOpenKey(key);
    if (!details[key] || (!details[key].data && !details[key].loading)) loadDetail(key);
  };

  const stop = (fn) => (event) => {
    event.stopPropagation();
    fn();
  };

  if (loading && servers.length === 0) {
    return (
      <EmptyState icon="server" tone="loading" title="正在获取房间列表…" compact />
    );
  }

  if (servers.length === 0) {
    return (
      <EmptyState icon="server" title={emptyText} compact />
    );
  }

  return (
    <div className="rooms">
      <div className="rooms-head">
        <span />
        <span>房间</span>
        <span>延迟</span>
        <span>人数</span>
        <span />
      </div>

      {servers.map((server, index) => {
        const key = server.serverKey;
        const kind = kindOf(server);
        const showGroup = showGroups && (index === 0 || kind !== kindOf(servers[index - 1]));
        const open = openKey === key;
        const tone = severityOf(server);
        const detail = details[key] || {};
        const favorite = favorites ? favorites.has(key) : false;
        const busy = busyKey === key;
        const ranked = server.ranked || null;
        const challenge = server.challenge || null;
        const arena = server.arena || null;
        const arenaActive = Boolean(arena && arena.phase !== 'idle');
        // 观战票 / 排队票永远不算参赛者，只有真实参赛者才显示「进入比赛」
        const arenaParticipant = isArenaParticipant(server);
        const arenaSpectating = isArenaSpectating(server);
        const arenaQueued = isArenaQueued(server);
        const arenaOpen = arenaSpectateOpen(server);
        const rankedPlayers = ranked
          ? ranked.players || [...(ranked.teams?.a || []), ...(ranked.teams?.b || [])]
          : [];
        const rankedParticipant = rankedPlayers.some(
          (player) => Number(player.id) === Number(currentUserId)
        );
        const challengeParticipant = Boolean(challenge?.participant);
        const participant = Boolean(rankedParticipant || challengeParticipant || arenaParticipant);
        const rankedLocked = Boolean(ranked && !rankedParticipant);
        const challengeLocked = Boolean(challenge && !challengeParticipant);
        const arenaUnavailable = Boolean(arenaActive && !arenaParticipant);
        const arenaLocked = Boolean(
          arenaUnavailable && !arenaOpen && !arenaSpectating && !arenaQueued
        );
        // 比赛服有人在对打就算开局：后来的人只能观战，不能直接加入被分边
        const inPlay = Boolean(
          ranked || challenge || (server.isMatch && Number(server.players) >= 2) || arenaUnavailable
        );
        const lockedForMe = Boolean((inPlay && !participant) || arenaLocked);

        let action = '加入';
        let actionTitle = '';
        let actionClick = () => onJoin && onJoin(server);
        if (!server.online) {
          action = '离线';
          actionClick = null;
        } else if (rankedLocked) {
          action = '查看排位';
          actionTitle = '排位锁服：只有本场参赛玩家可以进入；点此查看排位详情';
          actionClick = () => onOpenRanked?.();
        } else if (challengeLocked) {
          action = '查看约战';
          actionTitle = '约战锁服：只有本场参赛玩家可以进入；点此查看约战详情';
          actionClick = () => onOpenChallenge?.();
        } else if (arenaUnavailable) {
          if (arenaQueued) {
            action = '已排队';
            actionTitle = '已排队，等待下一场开赛';
            actionClick = null;
          } else if (arenaSpectating) {
            action = '观战中';
            actionTitle = '正在观战本场擂台';
            actionClick = null;
          } else if (arenaOpen) {
            action = '观战';
            actionTitle = '观战当前擂台（不占参赛席位）';
            actionClick = onSpectate ? () => onSpectate(server) : null;
          } else if (arena.joinMode === 'queue') {
            action = '擂台满员';
            actionTitle = '擂台满员：观战席已满，等这一场结束再来';
            actionClick = null;
          } else if (arena.joinMode === 'locked') {
            action = '擂台锁服';
            actionTitle = '擂台锁服：观战席与排队都已满，等这一场结束再来';
            actionClick = null;
          } else {
            action = '已锁服';
            actionTitle = '当前不可加入，稍后再试或选择观战';
            actionClick = null;
          }
        } else if (ranked) {
          action = '进入比赛';
        } else if (challenge) {
          action = '进入约战';
        } else if (arenaParticipant) {
          if (arena?.phase === 'waiting') {
            action = '等待开赛';
            actionClick = null;
          } else {
            action = '进入比赛';
          }
        } else if (server.isMatch && Number(server.players) >= 2) {
          action = '已开赛';
          actionTitle = '已开赛，排队等下一场或选择观战';
          actionClick = null;
        }
        const roomTone = tone === 'offline' ? 'offline' : challenge ? 'muted' : tone;

        return (
          <Fragment key={key}>
            {showGroup && (
              <div className={`room-group room-group--${kind}`}>
                <span className="room-group-label">{KIND_GROUP[kind]}</span>
                <small>{KIND_NOTE[kind]}</small>
                <em>{servers.filter((item) => kindOf(item) === kind).length} 台</em>
              </div>
            )}
            <div
              className={`room room--${roomTone} room--${kind}${open ? ' is-open' : ''}${ranked ? ' room--ranked' : ''}${challenge ? ' room--challenge' : ''}${challenge && !challengeParticipant ? ' room--challenge-locked' : ''}`}
            >
            <div
              className="room-row"
              role="button"
              tabIndex={0}
              onClick={() => toggle(server)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  toggle(server);
                }
              }}
            >
              <span className={`room-flag room-flag--${tone}`}>
                {flagOf(server)}
              </span>

              <span className="room-title">
                <b>
                  {server.name}
                  <span className={`room-kind is-${kind}`}>
                    {KIND_LABEL[kind]}
                  </span>
                  <span className="room-mode-tag">{server.mode || '混战'}</span>
                  {ranked && (
                    <span className="room-ranked-tag">
                      排位 {ranked.mode} · {ranked.status === 'live' ? '比赛中' : '等待准备'}
                    </span>
                  )}
                  {challenge && (
                    <span className="room-challenge-tag">
                      约战 {challenge.mode} · BO{Number(challenge.bestOf) === 1 ? 1 : 3}
                    </span>
                  )}
                  {arenaActive && (
                    <span className="room-arena-tag">
                      擂台 {arena.phase === 'live' ? '进行中' : '等待开赛'} · 观战 {arena.spectatorCount}/{arena.spectatorLimit}
                    </span>
                  )}
                </b>
                <small>
                  {server.map || '未知地图'} · {server.ip}:{server.port}
                </small>
              </span>

              <span className={`room-ping room-ping--${tone}`}>
                <PingBars ping={server.ping} online={server.online} />
                {server.online ? `${server.ping}ms` : '离线'}
              </span>

              <span className="room-count">
                {server.players}
                <em>/{server.maxPlayers}</em>
              </span>

              <span className="room-ops">
                {onToggleFavorite && (
                  <button
                    type="button"
                    className={`icon-btn icon-btn--xs${favorite ? ' is-on' : ''}`}
                    title={favorite ? '取消收藏' : '收藏房间'}
                    onClick={stop(() => onToggleFavorite(key))}
                  >
                    <Icon name={favorite ? 'starFill' : 'star'} size={13} />
                  </button>
                )}

                <button
                  type="button"
                  className={`btn btn-sm room-join room-join--${kind}${lockedForMe ? ' is-locked' : server.online ? ' is-active' : ' is-offline'}`}
                  disabled={!server.online || busy || !actionClick}
                  title={actionTitle || undefined}
                  onClick={stop(() => actionClick?.())}
                >
                  {busy ? <span className="spinner" /> : action}
                </button>

                {onSpectate && canSpectateServer(server, currentUserId) && (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost room-spectate-btn"
                      disabled={busy || spectateSeatsFull(server)}
                      title={
                        spectateSeatsFull(server)
                          ? '观战位已满（最多 4 人）'
                          : '以 Half-Life 原生观战模式进入，不占参赛席位'
                      }
                      onClick={stop(() => onSpectate(server))}
                    >
                      <Icon name="eye" size={13} /> 观战
                      {challenge && (
                        <>
                          {' '}
                          {Number(challenge.spectatorCount || 0)}/
                          {Number(challenge.spectatorLimit || 4)}
                        </>
                      )}
                    </button>
                  )}

                {(rankedLocked || challengeLocked) && server.online && onQueue && (
                  <button
                    type="button"
                    className={`btn btn-sm btn-ghost room-queue-btn${ranked ? ' is-ranked' : ' is-challenge'}`}
                    disabled={busy}
                    title={ranked ? '排位锁服：排位匹配玩家优先' : '约战锁服：可排队等下一场'}
                    onClick={stop(() => onQueue(server))}
                  >
                    <Icon name="clock" size={13} /> 排队
                  </button>
                )}

                <Icon name="chevron" size={14} className={`room-chev${open ? ' is-open' : ''}`} />
              </span>
            </div>

            {open && (
              <div className="room-detail">
                {ranked && (
                  <div className="room-ranked">
                    <div className="room-ranked-head">
                      <span>
                        <Icon name="trophy" size={14} /> 排位赛 {ranked.mode}
                      </span>
                      <em className={`room-ranked-status${ranked.status === 'live' ? ' is-live' : ''}`}>
                        {ranked.status === 'live' ? '比赛进行中' : '等待玩家准备'}
                      </em>
                    </div>

                    <div className="room-seats">
                      {['a', 'b'].map((team) => (
                        <div className="room-seat-team" key={team}>
                          <b>{team.toUpperCase()} 队</b>
                          {(ranked.teams?.[team] || []).map((player) => (
                            <div className="room-seat" key={player.id}>
                              <span className="room-seat-avatar">
                                <Avatar user={player} size="xs" />
                              </span>
                              <span>{player.gameName}</span>
                              <em className={player.ready ? 'is-ready' : ''}>
                                {player.ready ? '已准备' : '未准备'}
                              </em>
                            </div>
                          ))}
                          {Array.from(
                            { length: Math.max(0, (ranked.mode === '1v1' ? 1 : 2) - (ranked.teams?.[team]?.length || 0)) },
                            (_, index) => (
                              <div className="room-seat is-empty" key={`empty-${team}-${index}`}>
                                <span>等待加入</span>
                              </div>
                            )
                          )}
                        </div>
                      ))}
                    </div>

                    <div className="room-ranked-actions">
                      <span>服务器已锁定，只有本场参赛玩家可以进入</span>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={stop(() => onOpenRanked?.())}>
                        进入排位页 / 观战
                      </button>
                    </div>
                  </div>
                )}

                <div className="room-detail-top">
                  <span>
                    <em>地图</em>
                    <b>{server.map || '未知地图'}</b>
                  </span>
                  <span>
                    <em>模式</em>
                    <b>{server.mode || '混战'}</b>
                  </span>
                  <span>
                    <em>地址</em>
                    <b>
                      {server.ip}:{server.port}
                    </b>
                  </span>
                  <span>
                    <em>空位</em>
                    <b>{Math.max(0, Number(server.maxPlayers || 0) - Number(server.players || 0))} 个</b>
                  </span>
                </div>

                <div className="room-detail-head">
                  <span>玩家</span>
                  <span>分数</span>
                  <span>在线时长</span>
                  <button
                    type="button"
                    className="link"
                    disabled={detail.loading}
                    onClick={stop(() => loadDetail(key, true))}
                  >
                    {detail.loading ? '查询中…' : '刷新'}
                  </button>
                </div>

                {!detail.data && !detail.error ? (
                  <p className="room-detail-empty">正在查询服务器…</p>
                ) : detail.error ? (
                  <p className="room-detail-error">{detail.error}</p>
                ) : !detail.data.online ? (
                  <p className="room-detail-empty">服务器当前离线，无法获取玩家</p>
                ) : detail.data.playerList && detail.data.playerList.length > 0 ? (
                  detail.data.playerList.map((player, index) => (
                    <div className="player-line" key={`${player.name}-${index}`}>
                      <span className="player-name">{player.name || '未命名'}</span>
                      <span>{player.score}</span>
                      <span>{formatClock(player.durationSec)}</span>
                      <span />
                    </div>
                  ))
                ) : (
                  <p className="room-detail-empty">服务器里还没有玩家</p>
                )}

                <p className="room-detail-note">
                  {detail.data?.note || '击杀 / 死亡数据需要 AMXX 统计插件上报，接入后会自动多两列。'}
                </p>
              </div>
            )}
            </div>
          </Fragment>
        );
      })}

      {syncedAt && (
        <p className="rooms-sync">
          <Icon name="refresh" size={12} /> 每 15 秒自动刷新 · 上次同步 {secondsAgo} 秒前
        </p>
      )}
    </div>
  );
}