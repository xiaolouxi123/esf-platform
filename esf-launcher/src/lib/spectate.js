/**
 * 能不能观战这台服。
 *
 * 大厅房间卡（LobbyRooms）与服务器列表（ServerRoomList）共用这一个判定，
 * 避免两处各算各的、出现「大厅有按钮、服务器列表没有」的漂移。
 *
 * 分工：
 * - 服务端 server.canSpectate 负责「这台服现在有没有对局可看」（镜像 tokenService 的放行条件）
 * - 这里补「我是不是参赛者」；约战观战席满没满交给 spectateSeatsFull（按钮禁用 + 提示）
 */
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
  // （与两个组件里既有的 rankedPlayers 推导保持一致，避免这里比它们更宽松）。
  const ranked = server.ranked;
  const rankedPlayers = ranked
    ? ranked.players || [...(ranked.teams?.a || []), ...(ranked.teams?.b || [])]
    : [];
  if (rankedPlayers.some((player) => Number(player.id) === Number(currentUserId))) return false;
  if (server.arena?.participant) return false;

  return true;
}

/**
 * 约战观战席是否已满（4 人上限）。
 *
 * 满席时按钮照常渲染但禁用，并给出原因——直接不渲染会让玩家以为「没有观战功能」。
 * 服务端 joinSpectate 仍会再校验一次上限，这里只是提前把状态说清楚。
 */
export function spectateSeatsFull(server) {
  return Boolean(server?.challenge) && !server.challenge.spectatorAllowed;
}

export default canSpectateServer;
