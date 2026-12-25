import Icon from './Icon';
import { canSpectateServer, spectateSeatsFull } from '../lib/spectate';
import {
  isArenaParticipant,
  isArenaSpectating,
  isArenaQueued,
  arenaSpectateOpen,
} from '../lib/spectate';
import { mapMeta } from '../lib/maps';

/**
 * 大厅专用房间卡：替代密集表格，两列卡片。
 * 比赛服 / 公开服用边框与标签强区分；锁定房只给「查看」入口。
 */
export default function LobbyRooms({
  servers = [],
  busyKey = '',
  favorites,
  onToggleFavorite,
  onJoin,
  onSpectate,
  onQueue,
  currentUserId = null,
  onOpenRanked,
  onOpenChallenge,
}) {
  if (servers.length === 0) return null;

  return (
    <div className="lobby-rooms">
      {servers.map((server) => {
        const ranked = server.ranked || null;
        const challenge = server.challenge || null;
        const arena = server.arena || null;
        const kind = server.isMatch ? 'match' : server.isChallenge ? 'challenge' : 'public';
        const kindLabel = kind === 'match' ? '比赛服' : kind === 'challenge' ? '约战服' : '公开服';
        const key = server.serverKey;
        const favorite = favorites ? favorites.has(key) : false;
        const busy = busyKey === key;
        const rankedPlayers = ranked
          ? ranked.players || [...(ranked.teams?.a || []), ...(ranked.teams?.b || [])]
          : [];
        const rankedParticipant = rankedPlayers.some((player) => Number(player.id) === Number(currentUserId));
        const challengeParticipant = Boolean(challenge?.participant);
        // 观战票 / 排队票永远不算参赛者，只有真实参赛者才显示「进入比赛」
        const arenaParticipant = isArenaParticipant(server);
        const arenaSpectating = isArenaSpectating(server);
        const arenaQueued = isArenaQueued(server);
        const arenaOpen = arenaSpectateOpen(server);
        const participant = Boolean(rankedParticipant || challengeParticipant || arenaParticipant);
        const rankedLocked = Boolean(ranked && !rankedParticipant);
        const challengeLocked = Boolean(challenge && !challengeParticipant);
        const arenaActive = Boolean(arena && arena.phase !== 'idle');
        const arenaUnavailable = Boolean(arenaActive && !arenaParticipant);
        const arenaLocked = Boolean(
          arenaUnavailable && !arenaOpen && !arenaSpectating && !arenaQueued
        );
        // 比赛服只要有人在对打就算开局：后来的人只能观战，点「加入」会被插件分边
        const inPlay = Boolean(
          ranked || challenge || (server.isMatch && Number(server.players) >= 2) || arenaUnavailable
        );
        const locked = Boolean((inPlay && !participant) || arenaLocked);

        let action = '加入';
        let lockLabel = '';
        let onAction = () => onJoin && onJoin(server);
        if (!server.online) {
          action = '离线';
          onAction = null;
        } else if (rankedLocked) {
          action = '查看排位';
          lockLabel = '排位锁服';
          onAction = () => onOpenRanked && onOpenRanked();
        } else if (challengeLocked) {
          action = '查看约战';
          lockLabel = '约战锁服';
          onAction = () => onOpenChallenge && onOpenChallenge();
        } else if (arenaUnavailable) {
          if (arenaQueued) {
            action = '已排队';
            lockLabel = '擂台排队中';
            onAction = null;
          } else if (arenaSpectating) {
            action = '观战中';
            lockLabel = '擂台观战';
            onAction = null;
          } else if (arenaOpen) {
            action = `观战 ${arena.spectatorCount}/${arena.spectatorLimit}`;
            onAction = onSpectate ? () => onSpectate(server) : null;
          } else if (arena.joinMode === 'queue') {
            action = '擂台满员';
            lockLabel = '擂台满员';
            onAction = null;
          } else if (arena.joinMode === 'locked') {
            action = '擂台锁服';
            lockLabel = '擂台锁服';
            onAction = null;
          } else {
            action = '已锁服';
            lockLabel = '已锁服';
            onAction = null;
          }
        } else if (ranked) {
          action = '进入比赛';
        } else if (challenge) {
          action = '进入约战';
        } else if (arenaParticipant) {
          if (arena?.phase === 'waiting') {
            action = '等待开赛';
            onAction = null;
          } else {
            action = '进入比赛';
          }
        } else if (inPlay) {
          action = '已开赛';
          lockLabel = '已锁服';
          onAction = null;
        }

        // 开赛后额外给「观战」；约战要判断观战位，排位/单挑直接用原生观战
        const canSpectate = Boolean(onSpectate) && canSpectateServer(server, currentUserId);
        const canQueue = Boolean(
          inPlay &&
            !participant &&
            !arenaActive &&
            server.online &&
            onQueue &&
            action !== '排队'
        );

        return (
          <article
            key={key}
            className={`lobby-room is-${kind}${server.online ? '' : ' is-offline'}`}
          >
            <header>
              <span className="lobby-room-kind">{kindLabel}</span>
              <b title={server.name}>{server.name}</b>
              {onToggleFavorite && (
                <button
                  type="button"
                  className={`icon-btn icon-btn--xs${favorite ? ' is-on' : ''}`}
                  title={favorite ? '取消收藏' : '收藏房间'}
                  aria-label={favorite ? '取消收藏房间' : '收藏房间'}
                  aria-pressed={favorite}
                  onClick={() => onToggleFavorite(key)}
                >
                  <Icon name={favorite ? 'starFill' : 'star'} size={13} />
                </button>
              )}
            </header>

            <p className="lobby-room-meta">
              {server.map ? mapMeta(server.map).name : '未知地图'}
              <i>·</i>
              {server.mode || '混战'}
              {ranked && (
                <em className="is-ranked">
                  排位 {ranked.mode} · {ranked.status === 'live' ? '比赛中' : '等待准备'}
                </em>
              )}
              {challenge && (
                <em className="is-challenge">
                  约战 {challenge.mode} · BO{Number(challenge.bestOf) === 1 ? 1 : 3} ·{' '}
                  {challenge.map ? mapMeta(challenge.map).name : '未选图'} ·{' '}
                  {challenge.status === 'live' ? '比赛中' : challenge.status || '进行中'}
                </em>
              )}
              {/* 顶层观战位（/api/servers 新增）：擂台已有自己的观战/排队行，这里只补约战房与其它房间 */}
              {!arena && server.spectatorLimit ? (
                <em className="is-spectate">
                  观战 {server.spectatorCount ?? 0}/{server.spectatorLimit}
                </em>
              ) : null}
              {arena && arena.phase !== 'idle' && (
                <em className="is-arena">
                  擂台 {arena.phase === 'live' ? '进行中' : '等待开赛'} · 观战 {arena.spectatorCount}/
                  {arena.spectatorLimit} · 排队 {arena.queueLength}/{arena.queueLimit}
                </em>
              )}
            </p>

            <footer>
              <span className={`lobby-room-ping${!server.online || server.ping > 90 ? ' is-warn' : ''}`}>
                {server.online ? `${server.ping}ms` : '离线'}
              </span>
              <span className="lobby-room-count">
                {server.players}
                <em>/{server.maxPlayers}</em>
              </span>
              <span className="lobby-room-spacer" />
              {canSpectate && (
                <button
                  type="button"
                  className="btn btn-sm lobby-spectate"
                  disabled={busy || spectateSeatsFull(server)}
                  title={
                    spectateSeatsFull(server)
                      ? '观战位已满（最多 4 人）'
                      : '以原生观战模式进入，不占参赛席位'
                  }
                  onClick={() => onSpectate(server)}
                >
                  <Icon name="eye" size={13} /> 观战
                </button>
              )}
              {canQueue && (
                <button
                  type="button"
                  className="btn btn-sm lobby-queue"
                  disabled={busy}
                  title="进入排队，等下一场开始"
                  onClick={() => onQueue(server)}
                >
                  <Icon name="clock" size={13} /> 排队
                </button>
              )}
              <button
                type="button"
                className={`btn btn-sm lobby-join lobby-join--${kind}${locked ? ' is-locked' : ''}`}
                disabled={!server.online || busy || !onAction}
                title={
                  !server.online
                    ? '服务器当前离线'
                    : busy
                      ? '正在进入…'
                      : lockLabel && onAction
                        ? `${lockLabel}：只有本场参赛玩家可以进入，点此查看详情`
                        : lockLabel
                          ? `${lockLabel}，当前不可加入`
                          : !onAction
                            ? '当前不可加入，稍后再试'
                            : action
                }
                onClick={onAction || undefined}
              >
                {busy ? <span className="spinner" /> : action}
              </button>
            </footer>
          </article>
        );
      })}
    </div>
  );
}