// 审核版用的演示数据：一间「正在值班」的服务器现场。
//
// 刻意造了几个真实会遇到的情形，切换视角（运营 / 管理员 / 所有者）能看到界面怎么变：
//   一区单挑  擂台局等了 13 分钟还没开赛，1/2 已准备（异常）
//   二区单挑  服务器离线，平台还挂着 3 张票据（异常）
//   一区 2v2  一场进行中的排位，带竞猜和观战（正常；票据跟着对局走，不算滞留）
//   二区单挑  平台记为进行中，服务器上 0 人，观战 6/4 超上限（线上 0.6.73 的真实症状；作废这局要管理员）
//   混战服    三个玩家在服里玩了两个小时（正常；在服票据不算滞留）
//   新手服    没有任何平台状态（正常）
//   三区单挑  两个约战房，一个在等人（正常）
//   四区单挑  已下架的备用服（正常）

const MIN = 60;
const HOUR = 3600;
const DAY = 86400;

export function createFixtures() {
  const now = Date.now();
  const iso = (offsetSec) => new Date(now + offsetSec * 1000).toISOString();
  const day = (offsetDays) => new Date(now + offsetDays * DAY * 1000).toISOString().slice(0, 10);

  const users = [
    { id: 1, username: 'xinyu', gameName: '心雨', role: 'owner', status: 'active', sessions: 412, totalSeconds: 1984500, createdAt: iso(-420 * DAY), lastLoginAt: iso(-30 * MIN), email: 'xinyu@esf.cn', coins: 12840 },
    { id: 2, username: 'laoban', gameName: '老板', role: 'admin', status: 'active', sessions: 268, totalSeconds: 1203000, createdAt: iso(-400 * DAY), lastLoginAt: iso(-2 * HOUR), email: 'laoban@esf.cn', coins: 5320 },
    { id: 3, username: 'aqian', gameName: '阿浅', role: 'admin', status: 'active', sessions: 151, totalSeconds: 640000, createdAt: iso(-330 * DAY), lastLoginAt: iso(-1 * DAY), email: 'aqian@esf.cn', coins: 2100 },
    { id: 4, username: 'zhiban', gameName: '值班小周', role: 'ops', status: 'active', sessions: 96, totalSeconds: 310000, createdAt: iso(-260 * DAY), lastLoginAt: iso(-5 * MIN), email: 'zhou@esf.cn', coins: 980 },
    { id: 5, username: 'xiaohe', gameName: '小禾', role: 'ops', status: 'active', sessions: 74, totalSeconds: 240000, createdAt: iso(-240 * DAY), lastLoginAt: iso(-3 * HOUR), email: 'he@esf.cn', coins: 760 },
    { id: 6, username: 'wukong', gameName: '悟空', role: 'creator', status: 'active', sessions: 203, totalSeconds: 890000, createdAt: iso(-300 * DAY), lastLoginAt: iso(-40 * MIN), email: null, coins: 4200 },
    { id: 7, username: 'beijita', gameName: '贝吉塔', role: 'creator', status: 'active', sessions: 88, totalSeconds: 300000, createdAt: iso(-280 * DAY), lastLoginAt: iso(-6 * HOUR), email: null, coins: 1750 },
    { id: 8, username: 'duke', gameName: '杜克', role: 'creator', status: 'active', sessions: 31, totalSeconds: 90000, createdAt: iso(-120 * DAY), lastLoginAt: iso(-3 * DAY), email: null, coins: 320 },
    { id: 9, username: 'lili', gameName: '莉莉', role: 'user', status: 'active', sessions: 64, totalSeconds: 180000, createdAt: iso(-200 * DAY), lastLoginAt: iso(-15 * MIN), email: null, coins: 860 },
    { id: 10, username: 'akai', gameName: '阿凯', role: 'user', status: 'active', sessions: 12, totalSeconds: 21000, createdAt: iso(-90 * DAY), lastLoginAt: iso(-2 * DAY), email: null, coins: 120 },
    { id: 11, username: 'madao', gameName: '麻岛', role: 'user', status: 'active', sessions: 45, totalSeconds: 120000, createdAt: iso(-150 * DAY), lastLoginAt: iso(-1 * HOUR), email: null, coins: 430 },
    { id: 12, username: 'zhangsan', gameName: '张三', role: 'user', status: 'active', sessions: 132, totalSeconds: 520000, createdAt: iso(-180 * DAY), lastLoginAt: iso(-12 * MIN), email: 'zs@qq.com', coins: 2640 },
    { id: 13, username: 'lisi', gameName: '李四', role: 'user', status: 'active', sessions: 98, totalSeconds: 410000, createdAt: iso(-170 * DAY), lastLoginAt: iso(-12 * MIN), email: null, coins: 1890 },
    { id: 14, username: 'wangwu', gameName: '王五', role: 'user', status: 'active', sessions: 77, totalSeconds: 260000, createdAt: iso(-160 * DAY), lastLoginAt: iso(-75 * MIN), email: null, coins: 940 },
    { id: 15, username: 'zhaoliu', gameName: '赵六', role: 'user', status: 'active', sessions: 54, totalSeconds: 150000, createdAt: iso(-140 * DAY), lastLoginAt: iso(-70 * MIN), email: null, coins: 610 },
    { id: 16, username: 'sunqi', gameName: '孙七', role: 'user', status: 'active', sessions: 39, totalSeconds: 98000, createdAt: iso(-100 * DAY), lastLoginAt: iso(-90 * MIN), email: null, coins: 350 },
    { id: 17, username: 'zhouba', gameName: '周八', role: 'user', status: 'active', sessions: 21, totalSeconds: 45000, createdAt: iso(-60 * DAY), lastLoginAt: iso(-8 * MIN), email: null, coins: 220 },
    { id: 18, username: 'wujiu', gameName: '吴九', role: 'user', status: 'active', sessions: 18, totalSeconds: 36000, createdAt: iso(-45 * DAY), lastLoginAt: iso(-25 * MIN), email: null, coins: 180 },
    { id: 19, username: 'zhengshi', gameName: '郑十', role: 'user', status: 'active', sessions: 9, totalSeconds: 14000, createdAt: iso(-30 * DAY), lastLoginAt: iso(-5 * MIN), email: null, coins: 90 },
    { id: 20, username: 'xiaofeng', gameName: '小冯', role: 'user', status: 'active', sessions: 6, totalSeconds: 9000, createdAt: iso(-20 * DAY), lastLoginAt: iso(-3 * MIN), email: null, coins: 60 },
    { id: 21, username: 'laohan', gameName: '老韩', role: 'user', status: 'active', sessions: 3, totalSeconds: 3000, createdAt: iso(-10 * DAY), lastLoginAt: iso(-2 * MIN), email: null, coins: 20 },
    { id: 22, username: 'daigua', gameName: '大瓜', role: 'user', status: 'banned', sessions: 27, totalSeconds: 61000, createdAt: iso(-80 * DAY), lastLoginAt: iso(-5 * DAY), email: null, coins: 0 },
    { id: 23, username: 'qianhe', gameName: '千鹤', role: 'user', status: 'active', sessions: 41, totalSeconds: 96000, createdAt: iso(-75 * DAY), lastLoginAt: iso(-2 * HOUR), email: null, coins: 310 },
    { id: 24, username: 'xiaoyu', gameName: '小鱼', role: 'user', status: 'active', sessions: 17, totalSeconds: 33000, createdAt: iso(-50 * DAY), lastLoginAt: iso(-3 * HOUR), email: null, coins: 150 },
    { id: 25, username: 'dazhuang', gameName: '大壮', role: 'user', status: 'active', sessions: 58, totalSeconds: 142000, createdAt: iso(-110 * DAY), lastLoginAt: iso(-90 * MIN), email: null, coins: 780 },
    { id: 26, username: 'momo', gameName: '沫沫', role: 'user', status: 'active', sessions: 8, totalSeconds: 12000, createdAt: iso(-25 * DAY), lastLoginAt: iso(-2 * DAY), email: null, coins: 40 },
    { id: 27, username: 'heihei', gameName: '嘿嘿', role: 'creator', status: 'active', sessions: 23, totalSeconds: 51000, createdAt: iso(-95 * DAY), lastLoginAt: iso(-1 * DAY), email: null, coins: 260 },
    { id: 28, username: 'tiantian', gameName: '天天', role: 'user', status: 'active', sessions: 2, totalSeconds: 1800, createdAt: iso(-3 * DAY), lastLoginAt: iso(-1 * DAY), email: null, coins: 10 },
    { id: 29, username: 'xiaobai', gameName: '小白', role: 'user', status: 'active', sessions: 5, totalSeconds: 6400, createdAt: iso(-14 * DAY), lastLoginAt: iso(-4 * HOUR), email: null, coins: 30 },
    { id: 30, username: 'doudou', gameName: '豆豆', role: 'user', status: 'active', sessions: 11, totalSeconds: 18000, createdAt: iso(-40 * DAY), lastLoginAt: iso(-50 * MIN), email: null, coins: 95 },
    { id: 31, username: 'afu', gameName: '阿福', role: 'user', status: 'active', sessions: 29, totalSeconds: 70000, createdAt: iso(-85 * DAY), lastLoginAt: iso(-5 * MIN), email: null, coins: 410 },
    { id: 32, username: 'shitou', gameName: '石头', role: 'user', status: 'active', sessions: 3, totalSeconds: 3900, createdAt: iso(-6 * DAY), lastLoginAt: iso(-2 * MIN), email: null, coins: 15 },
  ].map((user) => ({
    avatar: '',
    avatarUrl: '',
    titleId: null,
    emailVerified: Boolean(user.email),
    totpEnabled: false,
    mustChangePassword: false,
    deletedAt: null,
    failedLoginCount: 0,
    lockedUntil: null,
    tokenVersion: 1,
    ...user,
  }));

  const servers = [
    { id: 1, serverKey: 'fcx-1v1-1', name: '一区 · 单挑', ip: '114.215.42.10', port: 27015, mode: '单挑', enabled: 1, isMatch: 1, sort: 1, a2s: { online: 1, players: 5, maxPlayers: 16, map: 'de_dust2', pingMs: 23, updatedAt: iso(-12) } },
    { id: 2, serverKey: 'fcx-1v1-2', name: '二区 · 单挑', ip: '114.215.42.11', port: 27016, mode: '单挑', enabled: 1, isMatch: 1, sort: 2, a2s: { online: 0, players: 0, maxPlayers: 16, map: null, pingMs: 0, updatedAt: iso(-21 * MIN) } },
    { id: 3, serverKey: 'fcx-2v2-1', name: '一区 · 2v2', ip: '114.215.42.12', port: 27017, mode: '2v2', enabled: 1, isMatch: 1, sort: 3, a2s: { online: 1, players: 8, maxPlayers: 16, map: 'de_nuke', pingMs: 31, updatedAt: iso(-8) } },
    { id: 4, serverKey: 'fcx-1v1-3', name: '二区 · 单挑', ip: '114.215.42.13', port: 27018, mode: '单挑', enabled: 1, isMatch: 1, sort: 4, a2s: { online: 1, players: 0, maxPlayers: 16, map: 'de_dust2', pingMs: 27, updatedAt: iso(-15) } },
    { id: 5, serverKey: 'fcx-mix-1', name: '混战服', ip: '114.215.42.14', port: 27019, mode: '混战', enabled: 1, isMatch: 0, sort: 5, a2s: { online: 1, players: 3, maxPlayers: 16, map: 'de_dust2', pingMs: 27, updatedAt: iso(-15) } },
    { id: 6, serverKey: 'fcx-new-1', name: '新手服', ip: '114.215.42.15', port: 27020, mode: '新手', enabled: 1, isMatch: 0, sort: 6, a2s: { online: 1, players: 3, maxPlayers: 16, map: 'cs_italy', pingMs: 40, updatedAt: iso(-20) } },
    { id: 7, serverKey: 'fcx-1v1-4', name: '三区 · 单挑', ip: '114.215.42.16', port: 27021, mode: '单挑', enabled: 1, isMatch: 1, sort: 7, a2s: { online: 1, players: 6, maxPlayers: 16, map: 'de_dust2', pingMs: 35, updatedAt: iso(-10) } },
    { id: 8, serverKey: 'fcx-1v1-5', name: '四区 · 单挑（备用）', ip: '114.215.42.17', port: 27022, mode: '单挑', enabled: 0, isMatch: 1, sort: 8, a2s: { online: 0, players: 0, maxPlayers: 16, map: null, pingMs: 0, updatedAt: iso(-3 * HOUR) } },
  ];

  const matches = [
    {
      id: 1042, serverKey: 'fcx-1v1-1', mode: '1v1', matchType: 'arena', status: 'waiting', map: 'de_dust2', winner: null,
      createdAt: iso(-13 * MIN), startedAt: null, finishedAt: null,
      players: [
        { userId: 12, team: 'a', slot: 0, ready: 1 },
        { userId: 13, team: 'b', slot: 0, ready: 0 },
      ],
      bets: [{ id: 1, userId: 15, team: 'a', amount: 120, settled: 0, payout: 0 }],
      spectators: [],
    },
    {
      id: 1041, serverKey: 'fcx-2v2-1', mode: '2v2', matchType: 'queue', status: 'live', map: 'de_nuke', winner: null,
      createdAt: iso(-40 * MIN), startedAt: iso(-34 * MIN), finishedAt: null,
      players: [
        { userId: 9, team: 'a', slot: 0, ready: 1 },
        { userId: 10, team: 'a', slot: 1, ready: 1 },
        { userId: 11, team: 'b', slot: 0, ready: 1 },
        { userId: 14, team: 'b', slot: 1, ready: 1 },
      ],
      bets: [
        { id: 2, userId: 16, team: 'a', amount: 200, settled: 0, payout: 0 },
        { id: 3, userId: 17, team: 'b', amount: 150, settled: 0, payout: 0 },
        { id: 4, userId: 18, team: 'a', amount: 130, settled: 0, payout: 0 },
      ],
      spectators: [19, 20],
    },
    {
      id: 1040, serverKey: 'fcx-1v1-3', mode: '1v1', matchType: 'queue', status: 'live', map: 'de_dust2', winner: null,
      createdAt: iso(-55 * MIN), startedAt: iso(-48 * MIN), finishedAt: null,
      players: [
        { userId: 17, team: 'a', slot: 0, ready: 1 },
        { userId: 18, team: 'b', slot: 0, ready: 1 },
      ],
      bets: [],
      spectators: [],
    },
    {
      id: 1039, serverKey: 'fcx-1v1-1', mode: '1v1', matchType: 'queue', status: 'finished', map: 'de_dust2', winner: 'a',
      createdAt: iso(-3 * HOUR), startedAt: iso(-3 * HOUR + 90), finishedAt: iso(-3 * HOUR + 780),
      players: [
        { userId: 12, team: 'a', slot: 0, ready: 1 },
        { userId: 14, team: 'b', slot: 0, ready: 1 },
      ],
      bets: [{ id: 5, userId: 15, team: 'a', amount: 100, settled: 1, payout: 190 }],
      spectators: [],
    },
    {
      id: 1038, serverKey: 'fcx-2v2-1', mode: '2v2', matchType: 'queue', status: 'finished', map: 'de_nuke', winner: 'b',
      createdAt: iso(-5 * HOUR), startedAt: iso(-5 * HOUR + 120), finishedAt: iso(-5 * HOUR + 1100),
      players: [
        { userId: 9, team: 'a', slot: 0, ready: 1 },
        { userId: 10, team: 'a', slot: 1, ready: 1 },
        { userId: 11, team: 'b', slot: 0, ready: 1 },
        { userId: 16, team: 'b', slot: 1, ready: 1 },
      ],
      bets: [],
      spectators: [19],
    },
    {
      id: 1037, serverKey: 'fcx-1v1-2', mode: '1v1', matchType: 'arena', status: 'cancelled', map: 'de_dust2', winner: null,
      createdAt: iso(-2 * HOUR), startedAt: null, finishedAt: iso(-2 * HOUR + 600),
      players: [
        { userId: 15, team: 'a', slot: 0, ready: 1 },
        { userId: 16, team: 'b', slot: 0, ready: 0 },
      ],
      bets: [],
      spectators: [],
    },
  ];

  const tickets = [
    // 一区单挑：擂台局 1042 在等开赛（张三已准备，李四没准备）
    { id: 5012, userId: 12, serverKey: 'fcx-1v1-1', purpose: 'queue', state: 'matched', ready: 1, matchId: 1042, createdAt: iso(-13 * MIN) },
    { id: 5011, userId: 13, serverKey: 'fcx-1v1-1', purpose: 'queue', state: 'waiting', ready: 0, matchId: 1042, createdAt: iso(-12 * MIN) },
    // 二区单挑：服务器离线，票据还挂着（沫沫拿了票没进服，赵六在服里时服务器掉线）
    { id: 5010, userId: 26, serverKey: 'fcx-1v1-2', purpose: 'queue', state: 'queued', ready: 0, matchId: null, createdAt: iso(-75 * MIN) },
    { id: 5009, userId: 15, serverKey: 'fcx-1v1-2', purpose: 'queue', state: 'queued', ready: 0, matchId: null, createdAt: iso(-70 * MIN) },
    { id: 5008, userId: 16, serverKey: 'fcx-1v1-2', purpose: 'join', state: 'in_server', ready: 1, matchId: null, createdAt: iso(-90 * MIN) },
    // 一区 2v2：进行中的排位 1041，带两个观战
    { id: 5007, userId: 9, serverKey: 'fcx-2v2-1', purpose: 'queue', state: 'in_server', ready: 1, matchId: 1041, createdAt: iso(-40 * MIN) },
    { id: 5006, userId: 10, serverKey: 'fcx-2v2-1', purpose: 'queue', state: 'in_server', ready: 1, matchId: 1041, createdAt: iso(-40 * MIN) },
    { id: 5005, userId: 11, serverKey: 'fcx-2v2-1', purpose: 'queue', state: 'in_server', ready: 1, matchId: 1041, createdAt: iso(-39 * MIN) },
    { id: 5004, userId: 14, serverKey: 'fcx-2v2-1', purpose: 'queue', state: 'in_server', ready: 1, matchId: 1041, createdAt: iso(-39 * MIN) },
    { id: 5003, userId: 19, serverKey: 'fcx-2v2-1', purpose: 'spectate', state: 'spectating', ready: 1, matchId: 1041, createdAt: iso(-35 * MIN) },
    { id: 5002, userId: 20, serverKey: 'fcx-2v2-1', purpose: 'spectate', state: 'spectating', ready: 1, matchId: 1041, createdAt: iso(-34 * MIN) },
    // 二区单挑：平台记为进行中，服务器上 0 人；观战票 6 张，超出上限 4
    // （线上 0.6.73 的写法：观战 / 排队票也写 match_id）
    { id: 5001, userId: 17, serverKey: 'fcx-1v1-3', purpose: 'queue', state: 'matched', ready: 1, matchId: 1040, createdAt: iso(-55 * MIN) },
    { id: 5000, userId: 18, serverKey: 'fcx-1v1-3', purpose: 'queue', state: 'matched', ready: 1, matchId: 1040, createdAt: iso(-54 * MIN) },
    { id: 4996, userId: 21, serverKey: 'fcx-1v1-3', purpose: 'spectate', state: 'spectating', ready: 1, matchId: 1040, createdAt: iso(-50 * MIN) },
    { id: 4995, userId: 26, serverKey: 'fcx-1v1-3', purpose: 'spectate', state: 'spectating', ready: 1, matchId: 1040, createdAt: iso(-49 * MIN) },
    { id: 4994, userId: 27, serverKey: 'fcx-1v1-3', purpose: 'spectate', state: 'spectating', ready: 1, matchId: 1040, createdAt: iso(-48 * MIN) },
    { id: 4993, userId: 28, serverKey: 'fcx-1v1-3', purpose: 'spectate', state: 'spectating', ready: 1, matchId: 1040, createdAt: iso(-47 * MIN) },
    { id: 4992, userId: 29, serverKey: 'fcx-1v1-3', purpose: 'spectate', state: 'spectating', ready: 1, matchId: 1040, createdAt: iso(-46 * MIN) },
    { id: 4991, userId: 30, serverKey: 'fcx-1v1-3', purpose: 'spectate', state: 'spectating', ready: 1, matchId: 1040, createdAt: iso(-45 * MIN) },
    // 混战服：三个玩家在服里玩了两个小时（在服票据不算滞留）
    { id: 4999, userId: 23, serverKey: 'fcx-mix-1', purpose: 'join', state: 'in_server', ready: 1, matchId: null, createdAt: iso(-2 * HOUR) },
    { id: 4998, userId: 24, serverKey: 'fcx-mix-1', purpose: 'join', state: 'in_server', ready: 1, matchId: null, createdAt: iso(-100 * MIN) },
    { id: 4997, userId: 25, serverKey: 'fcx-mix-1', purpose: 'join', state: 'in_server', ready: 1, matchId: null, createdAt: iso(-90 * MIN) },
  ];

  const challengeRooms = [
    { id: 88, hostId: 17, title: '来个人单挑', mode: '1v1', map: 'de_dust2', serverKey: 'fcx-1v1-4', status: 'waiting', maxPlayers: 2, createdAt: iso(-8 * MIN), startedAt: null, closedAt: null, timeLimitSec: 900, players: 1, ready: 1, spectators: 0 },
    { id: 87, hostId: 18, title: '2v2 练习赛', mode: '2v2', map: 'de_nuke', serverKey: 'fcx-1v1-4', status: 'live', maxPlayers: 4, createdAt: iso(-30 * MIN), startedAt: iso(-25 * MIN), closedAt: null, timeLimitSec: 900, players: 4, ready: 4, spectators: 1 },
  ];

  const challengeQueue = [
    { id: 1, serverKey: 'fcx-1v1-4', userId: 31, kind: 'challenge', createdAt: iso(-5 * MIN) },
  ];

  const rankedQueue = [
    { userId: 13, mode: '1v1', joinedAt: iso(-12 * MIN), matchedMatchId: 1042 },
    { userId: 32, mode: '2v2', joinedAt: iso(-2 * MIN), matchedMatchId: null },
  ];

  const tokens = [
    { id: 901, userId: 12, serverKey: 'fcx-1v1-1', purpose: 'join', createdAt: iso(-14 * MIN), usedAt: iso(-13 * MIN), expiresAt: iso(-9 * MIN), authorizedUntil: iso(12 * HOUR) },
    { id: 902, userId: 13, serverKey: 'fcx-1v1-1', purpose: 'join', createdAt: iso(-13 * MIN), usedAt: null, expiresAt: iso(2 * MIN), authorizedUntil: null },
    { id: 903, userId: 16, serverKey: 'fcx-1v1-2', purpose: 'join', createdAt: iso(-95 * MIN), usedAt: iso(-90 * MIN), expiresAt: iso(-90 * MIN), authorizedUntil: iso(11 * HOUR) },
    { id: 904, userId: 9, serverKey: 'fcx-2v2-1', purpose: 'join', createdAt: iso(-41 * MIN), usedAt: iso(-40 * MIN), expiresAt: iso(-40 * MIN), authorizedUntil: iso(11 * HOUR) },
    { id: 905, userId: 19, serverKey: 'fcx-2v2-1', purpose: 'spectate', createdAt: iso(-36 * MIN), usedAt: iso(-35 * MIN), expiresAt: iso(-35 * MIN), authorizedUntil: iso(11 * HOUR) },
    { id: 906, userId: 23, serverKey: 'fcx-mix-1', purpose: 'join', createdAt: iso(-121 * MIN), usedAt: iso(-120 * MIN), expiresAt: iso(-120 * MIN), authorizedUntil: iso(10 * HOUR) },
    { id: 907, userId: 17, serverKey: 'fcx-1v1-3', purpose: 'join', createdAt: iso(-56 * MIN), usedAt: iso(-55 * MIN), expiresAt: iso(-55 * MIN), authorizedUntil: iso(11 * HOUR) },
  ];

  const sessions = [
    { id: 701, userId: 12, serverKey: 'fcx-1v1-1', startedAt: iso(-2 * HOUR), endedAt: iso(-2 * HOUR + 1500), durationSec: 1500 },
    { id: 702, userId: 12, serverKey: 'fcx-2v2-1', startedAt: iso(-1 * DAY), endedAt: iso(-1 * DAY + 2400), durationSec: 2400 },
    { id: 703, userId: 13, serverKey: 'fcx-1v1-1', startedAt: iso(-3 * HOUR), endedAt: iso(-3 * HOUR + 900), durationSec: 900 },
    { id: 704, userId: 14, serverKey: 'fcx-2v2-1', startedAt: iso(-40 * MIN), endedAt: null, durationSec: null },
    { id: 705, userId: 9, serverKey: 'fcx-2v2-1', startedAt: iso(-40 * MIN), endedAt: null, durationSec: null },
    { id: 706, userId: 22, serverKey: 'fcx-1v1-2', startedAt: iso(-6 * DAY), endedAt: iso(-6 * DAY + 1800), durationSec: 1800 },
  ];

  const assets = [
    { id: 301, kind: 'model', name: '超赛悟空 · 完整版', slug: 'goku-ssj', version: '1.2.0', compat: 'fcx', tags: '龙珠,模型,悟空', description: '含变身特效与 6 个动作，替换悟空默认模型。', fileSize: 8420000, fileCount: 6, status: 'pending', featured: 0, hiddenAt: null, hiddenBy: null, reviewNote: null, reviewedAt: null, reviewedBy: null, downloads: 0, ratingSum: 0, ratingCount: 0, commentCount: 0, createdAt: iso(-2 * HOUR), updatedAt: iso(-2 * HOUR), authorId: 6, cover: true },
    { id: 302, kind: 'map', name: '那美克星 · 决战', slug: 'namek-final', version: '1.0.0', compat: 'fcx', tags: '地图,龙珠', description: '三段式破坏地形，适合 1v1 与 2v2。', fileSize: 24100000, fileCount: 14, status: 'pending', featured: 0, hiddenAt: null, hiddenBy: null, reviewNote: null, reviewedAt: null, reviewedBy: null, downloads: 0, ratingSum: 0, ratingCount: 0, commentCount: 0, createdAt: iso(-5 * HOUR), updatedAt: iso(-5 * HOUR), authorId: 7, cover: true },
    { id: 303, kind: 'sound', name: '龟派气功音效包', slug: 'kamehameha-sfx', version: '1.0.1', compat: 'all', tags: '音效,龙珠', description: '蓄力、发射、命中三段音效。', fileSize: 1260000, fileCount: 4, status: 'pending', featured: 0, hiddenAt: null, hiddenBy: null, reviewNote: null, reviewedAt: null, reviewedBy: null, downloads: 0, ratingSum: 0, ratingCount: 0, commentCount: 0, createdAt: iso(-9 * HOUR), updatedAt: iso(-9 * HOUR), authorId: 6, cover: false },
    { id: 304, kind: 'sprite', name: '气焰贴图 · 蓝色', slug: 'aura-blue', version: '2.0.0', compat: 'all', tags: '贴图,特效', description: '给角色脚下的气焰，4 帧循环。', fileSize: 640000, fileCount: 3, status: 'pending', featured: 0, hiddenAt: null, hiddenBy: null, reviewNote: null, reviewedAt: null, reviewedBy: null, downloads: 0, ratingSum: 0, ratingCount: 0, commentCount: 0, createdAt: iso(-1 * DAY), updatedAt: iso(-1 * DAY), authorId: 8, cover: true },
    { id: 305, kind: 'model', name: '贝吉塔 · 战斗服', slug: 'vegeta-battle', version: '1.1.0', compat: 'fcx', tags: '龙珠,模型', description: '战斗服版，含披风物理。', fileSize: 7100000, fileCount: 5, status: 'approved', featured: 1, hiddenAt: null, hiddenBy: null, reviewNote: '模型比例正确，通过', reviewedAt: iso(-6 * DAY), reviewedBy: 4, downloads: 1820, ratingSum: 402, ratingCount: 86, commentCount: 23, createdAt: iso(-10 * DAY), updatedAt: iso(-6 * DAY), authorId: 7, cover: true },
    { id: 306, kind: 'map', name: '胶囊公司 · 屋顶', slug: 'capsule-roof', version: '1.0.0', compat: 'fcx', tags: '地图,龙珠', description: '高低差大，狙击位多。', fileSize: 18300000, fileCount: 11, status: 'approved', featured: 0, hiddenAt: null, hiddenBy: null, reviewNote: null, reviewedAt: iso(-19 * DAY), reviewedBy: 5, downloads: 960, ratingSum: 190, ratingCount: 41, commentCount: 9, createdAt: iso(-20 * DAY), updatedAt: iso(-19 * DAY), authorId: 6, cover: true },
    { id: 307, kind: 'sound', name: '战斗背景音乐 · 燃', slug: 'battle-bgm', version: '1.0.0', compat: 'all', tags: '音效,音乐', description: '循环无缝，120 秒。', fileSize: 4200000, fileCount: 1, status: 'approved', featured: 0, hiddenAt: null, hiddenBy: null, reviewNote: null, reviewedAt: iso(-8 * DAY), reviewedBy: 4, downloads: 540, ratingSum: 96, ratingCount: 22, commentCount: 4, createdAt: iso(-9 * DAY), updatedAt: iso(-8 * DAY), authorId: 8, cover: false },
    { id: 308, kind: 'model', name: '弗利萨 · 最终形态', slug: 'frieza-final', version: '0.9.0', compat: 'fcx', tags: '龙珠,模型', description: '最终形态，尾巴可动。', fileSize: 5200000, fileCount: 3, status: 'rejected', featured: 0, hiddenAt: null, hiddenBy: null, reviewNote: '贴图缺失，模型整体发白', reviewedAt: iso(-3 * DAY), reviewedBy: 4, downloads: 0, ratingSum: 0, ratingCount: 0, commentCount: 1, createdAt: iso(-4 * DAY), updatedAt: iso(-3 * DAY), authorId: 8, cover: true },
    { id: 309, kind: 'sprite', name: '旧版血条贴图', slug: 'old-hud', version: '1.0.0', compat: 'all', tags: '贴图,界面', description: '旧版 HUD 血条。', fileSize: 210000, fileCount: 2, status: 'approved', featured: 0, hiddenAt: iso(-4 * DAY), hiddenBy: 2, reviewNote: null, reviewedAt: iso(-30 * DAY), reviewedBy: 5, downloads: 88, ratingSum: 12, ratingCount: 3, commentCount: 0, createdAt: iso(-31 * DAY), updatedAt: iso(-4 * DAY), authorId: 8, cover: false },
    { id: 310, kind: 'other', name: '按键提示音', slug: 'ui-click', version: '1.0.0', compat: 'all', tags: '音效,界面', description: '菜单确认 / 返回提示音。', fileSize: 90000, fileCount: 2, status: 'approved', featured: 0, hiddenAt: null, hiddenBy: null, reviewNote: null, reviewedAt: iso(-12 * DAY), reviewedBy: 4, downloads: 310, ratingSum: 44, ratingCount: 10, commentCount: 1, createdAt: iso(-13 * DAY), updatedAt: iso(-12 * DAY), authorId: 6, cover: false },
  ];

  // 版本记录：每个资源一条当前版本；另有一条「已发布资源的新版本」在等审核
  const assetVersions = [];
  const assetFiles = [];
  let versionId = 1;
  let fileId = 1;
  for (const asset of assets) {
    assetVersions.push({
      id: versionId++,
      assetId: asset.id,
      version: asset.version,
      changelog: '初始版本',
      totalSize: asset.fileSize,
      fileCount: asset.fileCount,
      status: asset.status === 'rejected' ? 'rejected' : asset.status === 'pending' ? 'pending' : 'approved',
      reviewNote: asset.reviewNote,
      reviewedBy: asset.reviewedBy,
      reviewedAt: asset.reviewedAt,
      createdAt: asset.createdAt,
    });
    for (let i = 0; i < Math.min(asset.fileCount, 4); i += 1) {
      const ext = asset.kind === 'model' ? 'mdl' : asset.kind === 'map' ? 'bsp' : asset.kind === 'sound' ? 'wav' : asset.kind === 'sprite' ? 'spr' : 'txt';
      const path = asset.kind + '/' + asset.slug + '/part' + (i + 1) + '.' + ext;
      assetFiles.push({
        id: fileId++,
        assetId: asset.id,
        version: asset.version,
        path,
        name: 'part' + (i + 1) + '.' + ext,
        size: Math.round(asset.fileSize / asset.fileCount),
        sha256: (asset.id + '-' + i + '-demo').padEnd(64, '0').slice(0, 64),
      });
    }
  }
  const pendingVersionSeeds = [
    { assetId: 305, version: '1.2.0', changelog: '披风物理修复；新增受伤贴图', totalSize: 7350000, fileCount: 6 },
    { assetId: 306, version: '1.1.0', changelog: '修复出生点卡住的问题', totalSize: 18450000, fileCount: 12 },
    { assetId: 307, version: '1.0.1', changelog: '音量归一化', totalSize: 4180000, fileCount: 1 },
  ];
  for (const seed of pendingVersionSeeds) {
    assetVersions.push({
      id: versionId++,
      ...seed,
      status: 'pending',
      reviewNote: null,
      reviewedBy: null,
      reviewedAt: null,
      createdAt: iso(-3 * HOUR),
    });
    assetFiles.push({
      id: fileId++,
      assetId: seed.assetId,
      version: seed.version,
      path: 'update/' + seed.version + '/main.bin',
      name: 'main.bin',
      size: seed.totalSize,
      sha256: ('v' + seed.assetId + '-demo').padEnd(64, '0').slice(0, 64),
    });
  }

  const collections = [
    { id: 1, slug: 'dragonball', title: '龙珠系列', description: '龙珠相关的模型、地图与音效。', sort: 1, featured: 1 },
    { id: 2, slug: 'ui-sounds', title: '界面与提示音', description: '启动器与游戏内的界面音效。', sort: 2, featured: 0 },
  ];

  const collectionItems = [
    { collectionId: 1, assetId: 305, sort: 1 },
    { collectionId: 1, assetId: 306, sort: 2 },
    { collectionId: 2, assetId: 307, sort: 1 },
    { collectionId: 2, assetId: 310, sort: 2 },
  ];

  const assetReports = [
    { id: 1, assetId: 308, reason: '文件损坏，下载后游戏崩溃', status: 'open', reporter: 'lili', createdAt: iso(-2 * DAY) },
    { id: 2, assetId: 305, reason: '描述与实际不符', status: 'open', reporter: 'madao', createdAt: iso(-1 * DAY) },
    { id: 3, assetId: 309, reason: '与新版 HUD 冲突', status: 'resolved', reporter: 'akai', createdAt: iso(-6 * DAY) },
  ];

  const releases = [
    { id: 7, version: '0.6.74', releasedAt: day(3), summary: '值班台上线', items: ['管理台改为独立网页，权限按能力显示', '房间运维：复位房间、取消对局、清票、踢人', '资源审核支持批量与选择器'], downloadUrl: null, sha512: null, sizeBytes: null, status: 'draft', isLatest: 0, createdAt: iso(-2 * HOUR), updatedAt: iso(-2 * HOUR) },
    { id: 6, version: '0.6.73', releasedAt: '2026-12-20', summary: '资源库补全与两处修复', items: ['资源库：合集、精选与举报处理', '修复房间列表人数显示错误', '修复更新后偶发白屏'], downloadUrl: 'https://esf.example.com/ESF-Setup-0.6.73.exe', sha512: 'demo-sha512-0.6.73', sizeBytes: 86_400_000, status: 'published', isLatest: 1, createdAt: iso(-4 * DAY), updatedAt: iso(-4 * DAY) },
    { id: 5, version: '0.6.72', releasedAt: '2026-12-19', summary: '排位 2v2 与观战', items: ['2v2 排位上线', '对局观战席位', '修复竞猜结算偶发失败'], downloadUrl: 'https://esf.example.com/ESF-Setup-0.6.72.exe', sha512: 'demo-sha512-0.6.72', sizeBytes: 85_900_000, status: 'published', isLatest: 0, createdAt: iso(-5 * DAY), updatedAt: iso(-5 * DAY) },
    { id: 4, version: '0.6.71', releasedAt: '2026-12-18', summary: '约战房号与观战', items: ['约战房号按天重置', '约战观战记录'], downloadUrl: 'https://esf.example.com/ESF-Setup-0.6.71.exe', sha512: 'demo-sha512-0.6.71', sizeBytes: 85_100_000, status: 'published', isLatest: 0, createdAt: iso(-6 * DAY), updatedAt: iso(-6 * DAY) },
    { id: 3, version: '0.6.70', releasedAt: '2026-12-17', summary: '自动更新通道调整（此包有问题，已下架）', items: ['更新通道改为差量下载'], downloadUrl: null, sha512: null, sizeBytes: 84_700_000, status: 'published', isLatest: 0, createdAt: iso(-7 * DAY), updatedAt: iso(-7 * DAY) },
    { id: 2, version: '0.6.69', releasedAt: '2026-12-16', summary: '擂台票据与排队', items: ['擂台票据状态回传', '排队人数上限提示'], downloadUrl: 'https://esf.example.com/ESF-Setup-0.6.69.exe', sha512: 'demo-sha512-0.6.69', sizeBytes: 83_200_000, status: 'published', isLatest: 0, createdAt: iso(-8 * DAY), updatedAt: iso(-8 * DAY) },
    { id: 1, version: '0.6.68', releasedAt: '2026-12-15', summary: '启动器改版', items: ['深色舞台与琥珀强调', '顶栏地图侧柜', '成员栏'], downloadUrl: 'https://esf.example.com/ESF-Setup-0.6.68.exe', sha512: 'demo-sha512-0.6.68', sizeBytes: 82_900_000, status: 'published', isLatest: 0, createdAt: iso(-9 * DAY), updatedAt: iso(-9 * DAY) },
  ];

  const platform = {
    notice: '今晚 23:00 维护，预计 40 分钟，期间无法进服。',
    maintenance: false,
    maintenanceText: '平台维护中，请稍后再试',
    inviteRequired: false,
    latestVersion: '0.6.73',
    releaseNotes: '资源库补全与两处修复；资源库：合集、精选与举报处理；修复房间列表人数显示错误；修复更新后偶发白屏',
    downloadUrl: 'https://esf.example.com/ESF-Setup-0.6.73.exe',
  };

  const notices = [
    { id: 4, notice: platform.notice, maintenance: 0, maintenanceText: '平台维护中，请稍后再试', note: '例行维护预告', actorId: 4, actorName: 'zhiban', createdAt: iso(-3 * HOUR) },
    { id: 3, notice: '2v2 排位赛季已开启，初始 1000 分。', maintenance: 0, maintenanceText: '平台维护中，请稍后再试', note: '赛季公告', actorId: 5, actorName: 'xiaohe', createdAt: iso(-2 * DAY) },
    { id: 2, notice: '更新 0.6.73 后请重启启动器。', maintenance: 0, maintenanceText: '平台维护中，请稍后再试', note: '发版提醒', actorId: 2, actorName: 'laoban', createdAt: iso(-4 * DAY) },
    { id: 1, notice: '', maintenance: 1, maintenanceText: '服务器升级中，请 10 分钟后再试', note: '升级数据库', actorId: 2, actorName: 'laoban', createdAt: iso(-9 * DAY) },
  ];

  const sanctions = [
    { id: 1, userId: 22, kind: 'ban', reason: '恶意刷分', expiresAt: null, revokedAt: null, createdBy: 'laoban', createdAt: iso(-5 * DAY) },
    { id: 2, userId: 14, kind: 'mute', reason: '频道辱骂', expiresAt: iso(2 * DAY), revokedAt: null, createdBy: 'zhiban', createdAt: iso(-6 * HOUR) },
    { id: 3, userId: 15, kind: 'warn', reason: '消极比赛', expiresAt: null, revokedAt: null, createdBy: 'xiaohe', createdAt: iso(-3 * DAY) },
    { id: 4, userId: 13, kind: 'mute', reason: '发广告', expiresAt: iso(-1 * DAY), revokedAt: null, createdBy: 'zhiban', createdAt: iso(-4 * DAY) },
  ];

  const reports = [
    { id: 21, kind: 'chat', status: 'open', action: null, note: null, reason: '辱骂', body: '你会不会玩啊，滚出去！', targetUserId: 14, reporterId: 12, handledBy: null, handledAt: null, createdAt: iso(-25 * MIN) },
    { id: 20, kind: 'dm', status: 'open', action: null, note: null, reason: '骚扰', body: '加我微信，带你上分', targetUserId: 16, reporterId: 9, handledBy: null, handledAt: null, createdAt: iso(-2 * HOUR) },
    { id: 19, kind: 'chat', status: 'open', action: null, note: null, reason: '消极比赛', body: '挂机不动', targetUserId: 10, reporterId: 11, handledBy: null, handledAt: null, createdAt: iso(-5 * HOUR) },
    { id: 18, kind: 'chat', status: 'open', action: null, note: null, reason: '辱骂', body: '管理员了不起？', targetUserId: 4, reporterId: 22, handledBy: null, handledAt: null, createdAt: iso(-1 * HOUR) },
    { id: 17, kind: 'chat', status: 'resolved', action: 'mute', note: '禁言 1 天', reason: '广告', body: '低价代练，加 Q', targetUserId: 13, reporterId: 17, handledBy: 4, handledAt: iso(-4 * DAY), createdAt: iso(-4 * DAY) },
  ];

  // 审计日志：按时间倒序，id 越大越新
  const nameOf = (id) => (users.find((user) => user.id === id) || {}).username || 'system';
  const audit = [];
  let auditId = 1000;
  const log = (offsetSec, actorId, action, targetType, targetId, detail) => {
    auditId += 1;
    audit.push({
      id: auditId,
      createdAt: iso(offsetSec),
      actorId,
      actorName: nameOf(actorId),
      action,
      targetType,
      targetId,
      detail,
      ip: '10.0.0.' + (10 + (actorId % 20)),
    });
  };
  log(-25 * MIN, 4, 'room.ticket.close', 'ticket', null, { closed: 2, filters: ['server=fcx-1v1-2'], reason: '残留票据' });
  log(-50 * MIN, 5, 'room.match.cancel', 'match', 1037, { matchId: 1037, serverKey: 'fcx-1v1-2', previousStatus: 'waiting', players: 2, betsRefunded: 0, ticketsClosed: 2, reason: '服务器离线' });
  log(-2 * HOUR, 4, 'room.reset', 'server', null, { serverKey: 'fcx-1v1-2', matchesCancelled: 1, ticketsClosed: 3, challengeRoomsClosed: 0, reason: '对账不一致' });
  log(-3 * HOUR, 2, 'asset.hide', 'asset', 309, { assetIds: [309], count: 1, reason: '与新版 HUD 冲突' });
  log(-3 * HOUR, 4, 'platform.update', 'platform', null, { notice: platform.notice, maintenance: false, note: '例行维护预告' });
  log(-6 * HOUR, 4, 'moderation.mute', 'user', 14, { reason: '频道辱骂', days: 3, permanent: false, sanctionId: 2, reportId: 21 });
  log(-9 * HOUR, 6, 'asset.approve', 'asset', 301, { status: 'approved', name: '超赛悟空 · 完整版', batch: true });
  log(-12 * HOUR, 5, 'asset.version.approve', 'asset', 305, { version: '1.1.0', status: 'approved', batch: false });
  log(-1 * DAY, 4, 'asset.reject', 'asset', 308, { status: 'rejected', name: '弗利萨 · 最终形态', note: '贴图缺失，模型整体发白' });
  log(-1 * DAY, 4, 'room.kick', 'user', 22, { serverKey: 'fcx-1v1-1', userId: 22, username: 'daigua', ticketsClosed: 1, tokensRevoked: 1, reason: '恶意刷分' });
  log(-2 * DAY, 5, 'notice.restore', 'platform', 2, { note: '回到发版提醒' });
  log(-2 * DAY, 2, 'user.role', 'user', 8, { username: 'duke', from: { role: 'user' }, to: { role: 'creator' }, reason: '投稿作者' });
  log(-3 * DAY, 5, 'moderation.warn', 'user', 15, { reason: '消极比赛', days: null, permanent: false, sanctionId: 3 });
  log(-3 * DAY, 2, 'release.publish_latest', 'release', 6, { version: '0.6.73', setLatest: true });
  log(-4 * DAY, 2, 'release.create', 'release', 6, { version: '0.6.73', status: 'draft' });
  log(-4 * DAY, 4, 'moderation.mute', 'user', 13, { reason: '发广告', days: 1, permanent: false, sanctionId: 4, reportId: 17 });
  log(-5 * DAY, 2, 'user.ban', 'user', 22, { username: 'daigua', from: { role: 'user', status: 'active' }, to: { role: 'user', status: 'banned' }, reason: '恶意刷分' });
  log(-5 * DAY, 3, 'audit.export', 'audit', null, { rows: 320, truncated: false, format: 'csv' });
  log(-6 * DAY, 4, 'asset.approve', 'asset', 305, { status: 'approved', name: '贝吉塔 · 战斗服', note: '模型比例正确，通过' });
  log(-6 * DAY, 2, 'ops.restart', 'server', 2, { serverKey: 'fcx-1v1-2', command: 'restart' });
  log(-7 * DAY, 2, 'server.disable', 'server', 6, { serverKey: 'fcx-1v1-4', from: { enabled: 1 }, to: { enabled: 0 } });
  log(-8 * DAY, 4, 'asset.approve', 'asset', 307, { status: 'approved', name: '战斗背景音乐 · 燃' });
  log(-9 * DAY, 2, 'user.reset_password', 'user', 10, { username: 'akai', self: false });
  log(-10 * DAY, 5, 'user.batch.warn', 'user', null, { total: 3, ok: 3, failed: 0, reason: '新手场秩序提醒' });
  log(-12 * DAY, 4, 'asset.approve', 'asset', 310, { status: 'approved', name: '按键提示音' });
  log(-19 * DAY, 5, 'asset.approve', 'asset', 306, { status: 'approved', name: '胶囊公司 · 屋顶' });
  log(-30 * DAY, 5, 'asset.approve', 'asset', 309, { status: 'approved', name: '旧版血条贴图' });
  audit.sort((a, b) => b.id - a.id);

  const updateFiles = [
    { name: 'latest.yml', size: 312, updatedAt: iso(-4 * DAY) },
    { name: 'ESF-Setup-0.6.73.exe', size: 86_400_000, updatedAt: iso(-4 * DAY) },
    { name: 'ESF-Setup-0.6.73.exe.blockmap', size: 96_000, updatedAt: iso(-4 * DAY) },
  ];

  return {
    users,
    servers,
    matches,
    tickets,
    challengeRooms,
    challengeQueue,
    rankedQueue,
    tokens,
    sessions,
    assets,
    assetVersions,
    assetFiles,
    collections,
    collectionItems,
    assetReports,
    releases,
    platform,
    notices,
    sanctions,
    reports,
    audit,
    updateFiles,
    auditSeq: auditId,
    reportSeq: 21,
    sanctionSeq: 4,
    noticeSeq: 4,
    collectionSeq: 2,
    serverSeq: 8,
  };
}
