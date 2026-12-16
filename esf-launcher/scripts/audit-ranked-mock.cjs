/* 2026-12-15 九段天梯 mock：1v1 / 2v2 各自独立的数据、榜单、历史与晋级样例。仅审计截图使用。 */
module.exports = function createRankedMock({ me, iso, scenario }) {
  const tierProbe = /^ranked-tier-(\d)$/.exec(scenario);
  const PROFILES = {
    '1v1': { rating: 870, tier: '龟仙弟子', wins: 2, losses: 7, matches: 9, winRate: 22, rank: 4, coins: 128 },
    '2v2': { rating: 1090, tier: '龟仙传人', wins: 9, losses: 3, matches: 12, winRate: 75, rank: 2, coins: 128 },
  };
  const modeOf = (value) => (value === '2v2' ? '2v2' : '1v1');
  const boards = {
    '1v1': [
      { position: 1, id: 10, gameName: '悟空', avatar: '🐒', rating: 1125, matches: 16, winRate: 69 },
      { position: 2, id: 6, gameName: 'yun', avatar: '🥋', rating: 1050, matches: 18, winRate: 66 },
      { position: 3, id: 9, gameName: '克林', avatar: '', rating: 970, matches: 13, winRate: 54 },
      { position: 4, id: me.id, gameName: me.gameName, avatar: me.avatar, rating: 870, matches: 9, winRate: 22 },
      { position: 5, id: 8, gameName: '悟饭', avatar: '👦', rating: 720, matches: 11, winRate: 49 },
      { position: 6, id: 12, gameName: '比克', avatar: '', rating: 680, matches: 9, winRate: 44 },
      { position: 7, id: 13, gameName: '天津饭', avatar: '', rating: 610, matches: 8, winRate: 38 },
      { position: 8, id: 14, gameName: '饺子', avatar: '', rating: 545, matches: 10, winRate: 30 },
    ],
    '2v2': [
      { position: 1, id: 8, gameName: '悟饭', avatar: '👦', rating: 1210, matches: 14, winRate: 71 },
      { position: 2, id: me.id, gameName: me.gameName, avatar: me.avatar, rating: 1090, matches: 12, winRate: 75 },
      { position: 3, id: 12, gameName: '比克', avatar: '', rating: 1080, matches: 15, winRate: 67 },
      { position: 4, id: 13, gameName: '天津饭', avatar: '', rating: 1045, matches: 11, winRate: 55 },
      { position: 5, id: 6, gameName: 'yun', avatar: '🥋', rating: 1010, matches: 13, winRate: 54 },
      { position: 6, id: 10, gameName: '悟空', avatar: '🐒', rating: 980, matches: 10, winRate: 50 },
      { position: 7, id: 9, gameName: '克林', avatar: '', rating: 930, matches: 9, winRate: 44 },
      { position: 8, id: 14, gameName: '饺子', avatar: '', rating: 850, matches: 8, winRate: 38 },
    ],
  };
  function row(mode, i, result, before, after, opponent, map) {
    const teamB = [{ id: opponent[0], gameName: opponent[1], avatar: opponent[2] || '', team: 'b', rating: after, ratingAfter: after }];
    const players = mode === '2v2'
      ? [
        { id: me.id, gameName: me.gameName, avatar: me.avatar, team: 'a', rating: before, ratingAfter: after },
        { id: 8, gameName: '悟饭', avatar: '👦', team: 'a', rating: 1180, ratingAfter: 1190 },
        ...teamB,
        { id: 12, gameName: '比克', avatar: '', team: 'b', rating: 1120, ratingAfter: 1110 },
      ]
      : [{ id: me.id, gameName: me.gameName, avatar: me.avatar, team: 'a', rating: before, ratingAfter: after }, ...teamB];
    const minutes = [32, 96, 1530, 1542, 1554][i] || 30;
    return {
      id: 201 + i, matchId: 201 + i, mode, map, result, myTeam: 'a', players,
      ratingBefore: before, ratingAfter: after, ratingDelta: after - before,
      finishedAt: iso(minutes), startedAt: iso(minutes + 7), afk: false,
    };
  }
  const historyRows = [
    row('1v1', 0, 'win', 845, 870, [10, '悟空', '🐒'], 'ape_foreshadow'),
    row('1v1', 1, 'loss', 865, 845, [6, 'yun', '🥋'], 'esf_city'),
    row('1v1', 2, 'win', 840, 865, [9, '克林', ''], 'ape_foreshadow'),
    row('1v1', 3, 'loss', 860, 840, [8, '悟饭', '👦'], 'esf_city'),
    row('1v1', 4, 'loss', 880, 860, [12, '比克', ''], 'esf_city'),
    row('2v2', 0, 'win', 1068, 1090, [9, '克林', ''], 'ape_foreshadow'),
    row('2v2', 1, 'win', 1050, 1068, [10, '悟空', '🐒'], 'esf_city'),
    row('2v2', 2, 'loss', 1066, 1050, [13, '天津饭', ''], 'esf_city'),
    row('2v2', 3, 'win', 1045, 1066, [14, '饺子', ''], 'ape_foreshadow'),
    row('2v2', 4, 'win', 1026, 1045, [6, 'yun', '🥋'], 'esf_city'),
  ];
  // 2026-12-17：全员就绪的 1v1 匹配（含真实 player/team 形状），用于验证共享一次性自动进入。
  const autoMatch = () => {
    const a = { id: me.id, username: me.username, gameName: me.gameName, avatar: me.avatar, avatarUrl: '', team: 'a', slot: 1, ready: true, afk: false, rating: 870, ratingBefore: 870, ratingAfter: null };
    const b = { id: 134, username: 'whyss002', gameName: 'XiaoMi', avatar: '', avatarUrl: '', team: 'b', slot: 1, ready: true, afk: false, rating: 1000, ratingBefore: 1000, ratingAfter: null };
    return { id: 990002, mode: '1v1', status: 'live', winner: null, map: 'esf_city', server: { serverKey: 'fcx-1v1-1', name: '[ESF-FCX]单挑房[1]', ip: '114.132.84.150', port: 27016, map: 'esf_city' }, createdAt: iso(2), startedAt: iso(1), finishedAt: null, players: [a, b], teams: { a: [a], b: [b] }, readyCount: 2, playerCount: 2, allReady: true, pool: { a: 0, b: 0, total: 0 }, betCount: 0, myBet: null, spectatorCount: 0, isParticipant: true };
  };

  return {
    state: async (modeArg) => {
      if ((scenario === 'ranked-auto-live' || scenario === 'ranked-auto-live-fail') && modeOf(modeArg) === '1v1') {
        return { state: 'matched', mode: '1v1', profile: PROFILES['1v1'], match: autoMatch() };
      }

      const mode = tierProbe ? '1v1' : modeOf(modeArg);
      let profile = PROFILES[mode];
      if (tierProbe) {
        const ratings = [0, 250, 500, 750, 1000, 1250, 1500, 1750, 2000];
        const at = Math.max(1, Math.min(9, Number(tierProbe[1]))) - 1;
        profile = { ...PROFILES['1v1'], rating: ratings[at], rank: at + 1 };
      }
      if (scenario === 'ranked-result' && mode === '1v1') {
        return {
          state: 'idle', mode, profile,
          lastResult: {
            id: 101, matchId: 101, result: 'win', winner: 'a', mode: '1v1', map: 'ape_foreshadow',
            server: { name: '[ESF-FCX]单挑房[1]' },
            ratingBefore: 995, ratingAfter: 1020, ratingDelta: 25,
            startedAt: iso(28), finishedAt: iso(5), afk: false,
            players: [
              { id: me.id, gameName: me.gameName, avatar: me.avatar, team: 'a', rating: 995, ratingAfter: 1020 },
              { id: 10, gameName: '悟空', avatar: '🐒', team: 'b', rating: 1100, ratingAfter: 1070 },
            ],
          },
        };
      }
      if (scenario === 'ranked-queue' || scenario === 'lobby-queue') {
        return { state: 'queued', mode, profile, queue: { mode, elapsed: 23, joinedAt: iso(1) } };
      }
      return { state: 'idle', mode, profile };
    },
    leaderboard: async (limit = 20, modeArg = '1v1') => {
      const mode = modeOf(modeArg);
      return { mode, players: boards[mode].slice(0, Math.max(1, Number(limit) || 20)) };
    },
    history: async (limit = 30, modeArg = null) => {
      const mode = modeArg ? modeOf(modeArg) : null;
      const rows = mode ? historyRows.filter((item) => item.mode === mode) : historyRows;
      return { matches: rows.slice(0, Math.max(1, Number(limit) || 30)) };
    },
  };
};