/**
 * 能不能观战这台服 / 擂台票据角色。
 *
 * 大厅房间卡（LobbyRooms）与服务器列表（ServerRoomList）共用这一个判定，
 * 避免两处各算各的、出现「大厅有按钮、服务器列表没有」的漂移。
 *
 * 分工：
 * - 服务端 server.canSpectate 负责「这台服现在有没有对局可看」
 * - 这里补「我是不是参赛者」「观战席满没满」；
 * - 观战票 / 排队票永远不算参赛者（不显示「进入比赛」）。
 */
export function isArenaParticipant(server) {
  const arena = server?.arena;
  if (!arena || !arena.participant) return false;
  // 服务端 participant 已只认真实参赛者；客户端再兜一层，观战/排队票不得算参赛
  return !arena.spectating && !arena.queued;
}

export function isArenaSpectating(server) {
  const arena = server?.arena;
  return Boolean(arena && arena.spectating && !isArenaParticipant(server));
}

export function isArenaQueued(server) {
  const arena = server?.arena;
  return Boolean(arena && arena.queued && !isArenaParticipant(server));
}

/** 擂台当前有没有可用的观战席位（本人已在观战席视为可继续观战） */
export function arenaSpectateOpen(server) {
  const arena = server?.arena;
  if (!arena || arena.phase === 'idle' || isArenaParticipant(server)) return false;
  if (isArenaSpectating(server)) return true;
  if (arena.joinMode === 'queue' || arena.joinMode === 'locked') return false;
  const limit = Number(arena.spectatorLimit ?? 4);
  const count = Number(arena.spectatorCount || 0);
  if (count >= limit) return false;
  return arena.joinMode === 'spectate' || arena.joinMode === undefined;
}

export function canSpectateServer(server, currentUserId) {
  if (!server?.online) return false;
  if (!server.canSpectate) return false;

  if (server.challenge) {
    if (server.challenge.participant) return false;
    // 观战席满不在这里拦：按钮仍要渲染成禁用态，玩家才知道「为什么点不了」。
    // 满席由 spectateSeatsFull 提供，两个组件都用它决定 disabled 与提示文案。
    return true;
  }

  // 排位选手名单：服务端给 players，老数据与审计 mock 只有 teams，两种都认
  const ranked = server.ranked;
  const rankedPlayers = ranked
    ? ranked.players || [...(ranked.teams?.a || []), ...(ranked.teams?.b || [])]
    : [];
  if (rankedPlayers.some((player) => Number(player.id) === Number(currentUserId))) return false;
  if (isArenaParticipant(server)) return false;

  return true;
}

/**
 * 观战席是否已满（约战 4 人上限 / 擂台 4 人上限）。
 * 满席时按钮照常渲染但禁用，并给出原因——直接不渲染会让玩家以为「没有观战功能」。
 * 服务端 ensureTicket 仍会在事务内复核上限，这里只是提前把状态说清楚。
 */
export function spectateSeatsFull(server) {
  if (Boolean(server?.challenge) && !server.challenge.spectatorAllowed) return true;
  const arena = server?.arena;
  if (!arena || arena.phase === 'idle' || isArenaParticipant(server)) return false;
  if (isArenaSpectating(server)) return false;
  return !arenaSpectateOpen(server);
}

export default canSpectateServer;
