import Icon from './Icon';
import { canSpectateServer, spectateSeatsFull } from '../lib/spectate';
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
  dense = false,
}) {
  if (servers.length === 0) return null;

  return (
    <div className={`lobby-rooms${dense ? ' is-dense' : ''}`}>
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
        const participant = Boolean(
          rankedParticipant || challengeParticipant || arena?.participant
        );
        // 比赛服只要有两人就视为在打：后来的人只能排队或观战，点「加入」会被插件分边
        const inPlay = Boolean(ranked || challenge || (server.isMatch && Number(server.players) >= 2));
        const arenaLive = arena?.phase === 'live';
        const arenaLocked = Boolean(arenaLive && !arena.participant && arena.joinMode !== 'spectate');
        const locked = Boolean(inPlay && !participant) || arenaLocked;

        let action = '加入';
        let onAction = () => onJoin && onJoin(server);
        if (!server.online) {
          action = '离线';
          onAction = null;
        } else if (inPlay && !participant) {
          if (ranked) {
            action = '查看排位';
            onAction = () => onOpenRanked && onOpenRanked();
          } else if (challenge) {
            action = '查看约战';
            onAction = () => onOpenChallenge && onOpenChallenge();
          } else if (onQueue) {
            action = '排队';
            onAction = () => onQueue(server);
          } else {
            action = '已开赛';
            onAction = null;
          }
        } else if (ranked) {
          action = '进入比赛';
        } else if (challenge) {
          action = '进入约战';
        } else if (arena && arena.participant) {
          action = '进入比赛';
        } else if (arenaLive && arena.joinMode === 'spectate') {
          action = `观战 ${arena.spectatorCount}/${arena.spectatorLimit}`;
          onAction = () => onSpectate && onSpectate(server);
        } else if (arenaLive && arena.joinMode === 'queue') {
          action = '满员等待';
          onAction = null;
        } else if (arenaLocked) {
          action = '已锁服';
          onAction = null;
        } else if (arena?.phase === 'waiting' && arena.participant) {
          action = '等待开赛';
          onAction = null;
        }

        // 开赛后额外给「观战」；约战要判断观战位，排位/单挑直接用原生观战
        const canSpectate = Boolean(onSpectate) && canSpectateServer(server, currentUserId);
        const canQueue = Boolean(
          inPlay &&
            !participant &&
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
              {ranked && <em className="is-ranked">排位 {ranked.mode} 进行中</em>}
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
              <span className="lobby-room-actions">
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
                        : !onAction
                          ? '当前不可加入，稍后再试'
                          : action
                  }
                  onClick={onAction || undefined}
                >
                  {busy ? <span className="spinner" /> : action}
                </button>
              </span>
            </footer>
          </article>
        );
      })}
    </div>
  );
}