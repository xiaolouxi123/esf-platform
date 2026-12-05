/* ESF 平台 · 重设计原型 —— 数据与外壳
   入口位置与信息架构保持不变：顶栏 7 项 / 左轨 4 工具 + 底部雷达·设置·退出 / 右侧成员栏 / 状态栏
   图标取自 src/components/Icon.jsx；段位取自 src/lib/rankLadder.js；地图取自 src/lib/maps.js；
   版本记录取自 src/data/releases.json；文案取自各组件源码，不新造功能。 */

const ICONS = {
  home: '<path d="M4 10.6 12 4l8 6.6V19a1 1 0 0 1-1 1h-4.2v-5.6H9.2V20H5a1 1 0 0 1-1-1z" />',
  download: '<path d="M12 4v10" /><path d="m8 10 4 4 4-4" /><path d="M5 19h14" />',
  server: '<rect x="3.5" y="4" width="17" height="6.2" rx="1.6" /><rect x="3.5" y="13.8" width="17" height="6.2" rx="1.6" /><path d="M7 7.1h.01M7 16.9h.01" />',
  plug: '<path d="M9 3.8v3.4M15 3.8v3.4" /><path d="M7 7.2h10v4.1a5 5 0 0 1-10 0z" /><path d="M12 16.3v3.8" />',
  settings: '<circle cx="12" cy="12" r="3.1" /><path d="M12 3.2v2.1M12 18.7v2.1M4.8 7.9l1.8 1M17.4 15.1l1.8 1M19.2 7.9l-1.8 1M6.6 15.1l-1.8 1" />',
  play: '<path d="M8 5.4v13.2L19 12z" fill="currentColor" stroke="none" />',
  pause: '<rect x="7" y="5" width="3.4" height="14" rx="1" fill="currentColor" stroke="none" /><rect x="13.6" y="5" width="3.4" height="14" rx="1" fill="currentColor" stroke="none" />',
  refresh: '<path d="M20 11.5a8 8 0 1 0-2.3 5.9" /><path d="M20 5.5v6h-6" />',
  search: '<circle cx="11" cy="11" r="6.2" /><path d="m16 16 4 4" />',
  star: '<path d="m12 4.4 2.4 4.9 5.4.8-3.9 3.8.9 5.4-4.8-2.6-4.8 2.6.9-5.4L4.2 10l5.4-.8z" />',
  starFill: '<path d="m12 4.4 2.4 4.9 5.4.8-3.9 3.8.9 5.4-4.8-2.6-4.8 2.6.9-5.4L4.2 10l5.4-.8z" fill="currentColor" stroke="none" />',
  users: '<circle cx="9" cy="8.4" r="3.3" /><path d="M3.4 20c.6-3.1 2.9-5 5.6-5s5 1.9 5.6 5" /><path d="M16 5.6a3.2 3.2 0 0 1 0 6M17.6 15.2c1.8.6 3 2.2 3.4 4.3" />',
  trophy: '<path d="M7 4.5h10v4.2a5 5 0 0 1-10 0z" /><path d="M7 6H4.6v1.4A3.4 3.4 0 0 0 8 10.8M17 6h2.4v1.4a3.4 3.4 0 0 1-3.4 3.4" /><path d="M12 13.7V17M8.4 19.8h7.2" />',
  gift: '<rect x="3.6" y="8.4" width="16.8" height="4" rx="1" /><path d="M5.2 12.4V19a1 1 0 0 0 1 1h11.6a1 1 0 0 0 1-1v-6.6M12 8.4V20" /><path d="M12 8.4c-1.2 0-4.4-.4-4.4-2.6a2 2 0 0 1 4-1c.2.9.4 2 .4 3.6zm0 0c1.2 0 4.4-.4 4.4-2.6a2 2 0 0 0-4-1c-.2.9-.4 2-.4 3.6z" />',
  bell: '<path d="M18 9.5a6 6 0 1 0-12 0c0 4.2-1.3 5.4-1.3 5.4h14.6S18 13.7 18 9.5" /><path d="M10.3 18.4a1.9 1.9 0 0 0 3.4 0" />',
  chat: '<path d="M20 12.2c0 3.6-3.6 6.5-8 6.5-.9 0-1.8-.1-2.6-.4L5 20l1.2-3.2C4.8 15.6 4 14 4 12.2 4 8.6 7.6 5.7 12 5.7s8 2.9 8 6.5Z" />',
  help: '<circle cx="12" cy="12" r="8.2" /><path d="M9.6 9.6a2.5 2.5 0 1 1 3.4 2.3c-.7.3-1 .9-1 1.6v.4M12 17.2h.01" />',
  logout: '<path d="M14.5 4.5H18a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-3.5" /><path d="M10 8.2 13.8 12 10 15.8M13.8 12H4.4" />',
  minimize: '<path d="M5 12h14" />',
  close: '<path d="m6 6 12 12M18 6 6 18" />',
  chevron: '<path d="m6 9.5 6 6 6-6" />',
  chevronRight: '<path d="m9.5 6 6 6-6 6" />',
  chevronLeft: '<path d="m14.5 6-6 6 6 6" />',
  chevronUp: '<path d="m6 14.5 6-6 6 6" />',
  eye: '<path d="M2.5 12s3.6-6 9.5-6 9.5 6 9.5 6-3.6 6-9.5 6-9.5-6-9.5-6z" /><circle cx="12" cy="12" r="2.6" />',
  eyeOff: '<path d="M4 4.5 20 20" /><path d="M9.9 6.3A9.6 9.6 0 0 1 12 6c5.9 0 9.5 6 9.5 6a17 17 0 0 1-3.3 4" /><path d="M6.3 7.8A17.6 17.6 0 0 0 2.5 12s3.6 6 9.5 6a9.4 9.4 0 0 0 3.4-.6" /><path d="M10.2 10.3a2.6 2.6 0 0 0 3.6 3.6" />',
  more: '<circle cx="5.4" cy="12" r="1.1" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none" /><circle cx="18.6" cy="12" r="1.1" fill="currentColor" stroke="none" />',
  copy: '<rect x="9" y="9" width="10.5" height="10.5" rx="2" /><path d="M6.5 15H5.6A1.6 1.6 0 0 1 4 13.4V5.6A1.6 1.6 0 0 1 5.6 4h7.8A1.6 1.6 0 0 1 15 5.6v.9" />',
  check: '<path d="m5 12.5 4.6 4.5L19 7" />',
  alert: '<path d="M12 4.6 21 20H3z" /><path d="M12 10v4.2M12 17.3h.01" />',
  map: '<path d="m3.6 7 5.4-2.4 6 2.4 5.4-2.4v12.4l-5.4 2.4-6-2.4L3.6 19.4z" /><path d="M9 4.6v12.4M15 7v12.4" />',
  clock: '<circle cx="12" cy="12" r="8.2" /><path d="M12 7.4V12l3.2 2" />',
  signal: '<path d="M4.5 15.5v3M9.5 12v6.5M14.5 8.5v10M19.5 5v13.5" />',
  shield: '<path d="M12 3.6 19 6v6c0 4-3 7.4-7 8.4-4-1-7-4.4-7-8.4V6z" /><path d="m9 12 2.2 2.2L15.4 10" />',
  user: '<circle cx="12" cy="8.2" r="3.6" /><path d="M5 20c.8-3.6 3.6-5.6 7-5.6s6.2 2 7 5.6" />',
  folder: '<path d="M3.6 7.2a1.6 1.6 0 0 1 1.6-1.6h4l2 2.4h6.2a1.6 1.6 0 0 1 1.6 1.6v8.2a1.6 1.6 0 0 1-1.6 1.6H5.2a1.6 1.6 0 0 1-1.6-1.6z" />',
  image: '<rect x="3.5" y="5" width="17" height="14" rx="2.2" /><circle cx="8.6" cy="10" r="1.4" /><path d="m4.5 17 4.8-4.6 3.4 3.3 2.2-2.1 4.6 4.4" />',
  external: '<path d="M13.5 5H19v5.5" /><path d="M19 5l-8 8" /><path d="M18 14.5V18a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 18V7.5A1.5 1.5 0 0 1 6 6h3.5" />',
  plus: '<path d="M12 5v14M5 12h14" />',
  spark: '<path d="M12 3.5 13.9 9l5.6 1.9-5.6 1.9L12 18.4 10.1 12.8 4.5 10.9 10.1 9z" />',
  swords: '<path d="m14.5 3.5 6 6-9.5 9.5-3-3z" /><path d="m3.5 14.5 6 6M8 18l-2 2M16 6l2-2" />',
  leaf: '<path d="M4 20c8 0 14-5 16-16C10 4 4 9 4 17z" /><path d="M4 20c2-6 6-9 11-11" />',
  book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v15H6.5A2.5 2.5 0 0 0 4 20.5z" /><path d="M4 5.5v15M8 7.5h7M8 11h7" />',
  wifi: '<path d="M4 9.5a12 12 0 0 1 16 0M7 13a8 8 0 0 1 10 0M10 16.4a3.4 3.4 0 0 1 4 0" />',
  power: '<path d="M12 4v7" /><path d="M7.4 7a7.4 7.4 0 1 0 9.2 0" />',
  dot: '<circle cx="12" cy="12" r="3.4" fill="currentColor" stroke="none" />'
};
const icon = (name, size) =>
  '<svg viewBox="0 0 24 24" width="' + (size || 16) + '" height="' + (size || 16) +
  '" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"' +
  ' aria-hidden="true">' + (ICONS[name] || ICONS.dot) + '</svg>';

/* ---------------- 假数据（与现状审计同一套，便于新旧对比） ---------------- */
/* 格斗等级：src/lib/ranks.js（未定级 / D / C / B / A / X / S，界面只显示字母，不带中文后缀） */
const COMBAT = { '未定级': '#7C879E', D: '#9AA7BD', C: '#64D8A2', B: '#5DBBFF', A: '#B18CFF', X: '#FF8A5B', S: '#FFD166' };
/* 天梯段位配色：src/lib/rankLadder.js */
const TIER_COLOR = ['#a3b58f', '#c98f5a', '#6fd3a3', '#46c7ff', '#a78bfa', '#ffd166', '#ff9f1a', '#ff4d8d', '#67e8f9', '#b45cff'];
/* 角色配色：MemberSidebar.jsx 的 ROLE_COLOR */
const ME = { name: '测试玩家', account: 'tester', avatar: '🐉', role: '所有者' };
/* 已装版本 / 线上最新版：状态栏、关于区、版本记录徽标、更新失败弹窗共用，避免自相矛盾 */
const APP_VERSION = '0.6.64';
const APP_LATEST = '0.6.65';
const MEMBERS = [
  { g: '所有者', c: '#FF8A1F', rows: [{ n: '测试玩家', a: '🐉', role: '所有者', rc: '#FF8A1F', lv: 'S', sub: '在大厅', meta: '128 场 · 金币 128', self: true }] },
  { g: '管理员', c: '#FF5F6D', rows: [{ n: 'yun', a: '🥋', role: '管理员', rc: '#FF5F6D', lv: 'A', sub: '约战游戏中 · 2v2 · esf_cell_games_v4', staff: true }] },
  { g: '运营', c: '#3FD0FF', rows: [{ n: '小K', a: '⚡', role: '运营', rc: '#3FD0FF', lv: 'B', sub: '在大厅', staff: true }] },
  { g: '作者', c: '#A78BFA', rows: [{ n: '悟空', a: '🐒', role: '作者', rc: '#A78BFA', lv: 'X', sub: '在做模型' }] },
  { g: '玩家', c: '#94A0B8', rows: [{ n: '克林', a: '', lv: 'C', sub: '离线', off: true }, { n: '悟饭', a: '', lv: 'D', sub: '离线', off: true }] }
];

/* 服务器名与端口取自仓库里出现过的真实登记（002_seed.sql、ACCEPTANCE-0.6.61.md、CHANGELOG.md、
   docs/design/HANDOFF-MULTI-SERVER-AMXX.md）；IP 一律用 RFC 5737 文档地址，不碰线上主机。
   公开服没有对局时真实界面不显示状态标签，所以 state 留空。 */
const ROOMS = [
  { kind: '比赛服', flag: 'FCX', key: 'fcx-1v1-1', name: '[ESF-FCX]单挑房[1]', mode: '单挑', state: '排位 2v2 · 比赛中', map: 'ape_foreshadow',
    ip: '203.0.113.10', port: 27016, ping: 18, on: 4, max: 12, act: '查看排位', spec: '观战 2/4', queue: '排队', live: true, fav: true },
  { kind: '约战服', flag: 'EVM', key: 'evm-1v1-2', name: '[ESF-EVM]单挑房[2]', mode: '组队', state: '约战 2v2 · BO3', map: 'esf_cell_games_v4',
    ip: '203.0.113.11', port: 27015, ping: 26, on: 3, max: 8, act: '查看约战', spec: '观战 1/4', queue: '排队', live: true },
  { kind: '公开服', flag: 'FCX', key: 'fcx-1v1-2', name: '[ESF-FCX]新手房[2]', mode: '新手', state: '', map: 'esf_city',
    ip: '203.0.113.10', port: 27017, ping: 46, on: 0, max: 12, act: '加入', live: false },
  { kind: '公开服', flag: 'EVM', key: 'evm-1v1-3', name: '[ESF-EVM]单挑房[3]', mode: '组队', state: '', map: '',
    ip: '203.0.113.12', port: 27016, ping: 0, on: 0, max: 12, act: '离线', live: false, off: true }
];
const KIND_NOTE = {
  '比赛服': '天梯 / 约战专用，开赛时整台锁定',
  '约战服': '自定义约战专用，开赛时整台锁定',
  '公开服': '所有人可进，不参与排位与约战'
};

const CHALLENGES = [
  { mode: '2v2', title: '周末 2v2 友谊赛', when: '5 分钟前', map: 'esf_cell_games_v4', server: '[ESF-EVM]单挑房[2]',
    owner: 'yun', on: 3, max: 4, ready: '3/4', full: false, priv: false },
  { mode: '1v1', title: '单挑练枪 · 先到先进', when: '12 分钟前', map: 'ape_foreshadow', server: '[ESF-FCX]单挑房[2]',
    owner: '悟空', on: 1, max: 2, ready: '1/2', full: false, priv: true },
  { mode: '2v2', title: '新手局 · 随便玩', when: '28 分钟前', map: 'esf_city', server: '[ESF-FCX]新手房[2]',
    owner: '克林', on: 4, max: 4, ready: '4/4', full: true, priv: false }
];

/* 段位：src/lib/rankLadder.js（10 段 × 5 星，每段 250 分） */
const TIERS = ['村民', '学徒', '武者', '拳王', '龟仙', '鹤仙', '超赛', '神境', '界王', '破坏'];
const TIER_FULL = ['村民', '武道学徒', '武者', '天下拳王', '龟仙弟子', '鹤仙传人', '超级赛亚人', '神之境', '界王神', '破坏神'];
const HISTORY = [
  { win: true, mode: '2v2', map: 'ape_foreshadow', vs: '悟空、克林', dur: '14 分钟', when: '今天 06:26', delta: '+25', range: '1355 → 1380' },
  { win: false, mode: '1v1', map: 'esf_city', vs: 'yun', dur: '9 分钟', when: '今天 05:22', delta: '-20', range: '1375 → 1355' },
  { win: true, mode: '2v2', map: 'ape_foreshadow', vs: '小K、悟饭', dur: '18 分钟', when: '12-04 06:22', delta: '+25', range: '1350 → 1375' },
  { win: false, mode: '1v1', map: 'esf_cell_games_v4', vs: '悟空', dur: '3 分钟', when: '12-04 05:22', delta: '-30', range: '1380 → 1350', afk: true },
  { win: true, mode: '2v2', map: 'esf_cell_games_v4', vs: '克林、悟饭', dur: '16 分钟', when: '12-03 05:44', delta: '+25', range: '1345 → 1370' }
];
const BOARD = [
  { p: 1, n: '悟空', a: '🐒', tier: '超赛', r: 1640, w: '72%' },
  { p: 2, n: 'yun', a: '🥋', tier: '鹤仙', r: 1480, w: '66%' },
  { p: 3, n: '测试玩家', a: '🐉', tier: '鹤仙', r: 1380, w: '62%', me: true },
  { p: 4, n: '小K', a: '⚡', tier: '武者', r: 1160, w: '51%' },
  { p: 5, n: '克林', a: '', tier: '拳王', r: 980, w: '48%' },
  { p: 6, n: '悟饭', a: '', tier: '龟仙', r: 860, w: '44%' },
  { p: 7, n: '比克', a: '', tier: '武者', r: 720, w: '40%' },
  { p: 8, n: '天津饭', a: '', tier: '学徒', r: 540, w: '36%' }
];

const ASSETS = [
  { kind: '地图', name: '沙鲁游戏场 V4', by: '悟空', dl: 96, files: 4, size: '18.0 MB', v: '2.0.0', cover: 'MAP', hue: 150,
    installed: true, update: false, act: '重装', path: 'maps/esf_cell_games_v4.bsp', pack: '通用', tags: ['对战', '沙鲁'], rate: 4.6, rateN: 12 },
  { kind: '模型', name: '悟空 · 超赛形态', by: '模型作者', dl: 412, files: 6, size: '5.0 MB', v: '1.4.2', cover: 'GOKU', hue: 28,
    installed: true, update: true, act: '更新', path: 'models/player/goku/', pack: 'FCX 整合包', tags: ['悟空', '超赛', '模型'], rate: 4.8, rateN: 31,
    local: '1.4.1', updated: '2 天前', comments: 0 },
  { kind: '特效', name: '气功波特效贴图', by: '模型作者', dl: 37, files: 3, size: '128 KB', v: '0.9.1', cover: 'SPR', hue: 265,
    installed: false, update: false, act: '安装', path: 'sprites/kamehameha/', pack: '通用', tags: ['特效'], rate: 0, rateN: 0 },
  { kind: '声音', name: '龟派气功 · 蓄力音效', by: 'yun', dl: 128, files: 2, size: '200 KB', v: '1.0.0', cover: 'SFX', hue: 190,
    installed: false, update: false, act: '安装', path: 'sound/esf/', pack: 'EVM 整合包', tags: ['音效'], rate: 4.2, rateN: 5 }
];
const ASSET_KINDS = ['全部', '地图', '模型', '声音', '特效', '其它'];
const ASSET_SORTS = ['最近更新', '下载最多', '名称'];
const ASSET_VIEWS = ['全部资源', '已安装', '精选', '我的投稿'];

/* 举报处理只收频道与私聊工单（server/src/services/moderation.js 只接受 dm / chat）；
   资源举报在「资源管理 → 举报」页签，不进这里。已处理的行只显示动作标签，备注在详情里。 */
const REPORTS = [
  { src: '频道', from: '克林', target: '路人甲', snap: '「加我 QQ 群 12345，福利多多」', reason: '广告 / 拉人', when: '25 分钟前', status: '待处理' },
  { src: '私聊', from: '小K', target: '路人乙', snap: '「你打得什么垃圾」', reason: '骚扰', when: '1 小时前', status: '待处理' },
  { src: '私聊', from: '悟空', target: '路人丙', snap: '「再输一把我就删游戏」', reason: '不当言论', when: '昨天', status: '已处罚', act: '禁言', note: '多次辱骂，禁言七天' }
];
const REPORT_ACTIONS = [
  { label: '警告', hint: '通知对方，不禁止发言' },
  { label: '禁言', hint: '一段时间内不能发频道/私聊' },
  { label: '封禁', hint: '禁止登录；不选时长即永久' }
];
const REPORT_DURATIONS = ['1 天', '3 天', '7 天', '30 天', '永久'];

const MSGS = [
  { who: 'yun', a: '🥋', title: '管理员', when: '8 分钟前', body: '新版本的大厅频道上线了，进来试试' },
  { who: '克林', a: '', when: '3 分钟前', body: '单挑房有人吗？' },
  { who: '测试玩家', a: '🐉', when: '1 分钟前', body: '我在 ape_foreshadow，直接进来', mine: true }
];
const CHANNEL_INFO = [
  ['可见范围', '全服公开'], ['发言权限', '全体玩家'], ['刷新间隔', '6 秒'], ['保留条数', '最近 300 条']
];
const CHANNEL_CMDS = [['/who', '看在线人'], ['/ip', '查当前地图 IP'], ['/report', '反馈问题']];
const DM = [
  { who: 'yun', a: '🥋', role: '管理员', when: '18 分钟前', body: '好，房号发我，我直接进', unread: 2 },
  { who: '悟空', a: '🐒', role: '作者', when: '2 小时前', body: '我：收到，我明天看', unread: 0 },
  { who: '克林', a: '', role: '玩家', when: '10 分钟前', body: '带新手吗？', unread: 1 }
];
const DM_MSGS = [
  { who: 'yun', a: '🥋', when: '18 分钟前', body: '晚上 8 点打 2v2 吗？' },
  { who: '测试玩家', a: '🐉', when: '16 分钟前', body: '来，我先去约战开房', mine: true, receipt: '已读' },
  { who: 'yun', a: '🥋', when: '14 分钟前', body: '好，房号发我，我直接进' },
  { who: '测试玩家', a: '🐉', when: '13 分钟前', body: '房间号 7，密码 1234', mine: true, receipt: '已送达' }
];

/* 地图表（49 张）与版本记录（43 条）由 data-gen.js 从 src/lib/maps.js、src/data/releases.json 生成，
   不在这里手抄，避免与源码漂移。 */

/* 龙珠雷达：RadarBadge.jsx 的 7 个节点 */
const RADAR = [
  ['平台服务', true], ['数据库', true], ['游戏目录', true], ['游戏模组', true],
  ['服务器在线', true], ['在线状态', true], ['版本更新', false]
];

/* ---------------- 小部件 ---------------- */
const avatar = (a, cls) => (a
  ? '<span class="avatar ' + (cls || '') + '">' + a + '</span>'
  : '<span class="avatar is-neutral ' + (cls || '') + '">' + icon('user', 14) + '</span>');
const tag = (text, kind) => '<span class="tag ' + (kind || '') + '">' + text + '</span>';
/* 格斗等级徽章：MemberSidebar.jsx 的 member-rank-chip（字母 + 等级色） */
const combatChip = (letter, prefix) =>
  '<span class="lv" style="color:' + COMBAT[letter] + ';border-color:' + COMBAT[letter] + '44;background:' + COMBAT[letter] + '12">' +
  (prefix || '') + letter + '</span>';
const btn = (label, kind, attrs) =>
  '<button type="button" class="btn ' + (kind || '') + '"' + (attrs ? ' ' + attrs : '') + '>' + label + '</button>';
const stat = (value, label, unit) =>
  '<div class="stat"><b class="num">' + value + (unit ? '<small>' + unit + '</small>' : '') + '</b><span>' + label + '</span></div>';
const seats = (on, max) => {
  let out = '<span class="seats">';
  for (let i = 0; i < max; i += 1) out += '<i class="seat' + (i < on ? ' is-on' : '') + '"></i>';
  return out + '</span>';
};
const pingCls = (p) => (p <= 0 ? 'is-off' : p < 40 ? 'is-good' : p < 90 ? 'is-mid' : 'is-bad');
/* 自绘下拉外观：Windows 原生 select 会弹白底菜单，与主题冲突（SelectMenu.jsx 的理由） */
const selectHtml = (value, ph) =>
  '<span class="field is-select"><span>' + (value || ph || '') + '</span>' + icon('chevron', 14) + '</span>';

/* ---------------- 外壳 ---------------- */
const NAV = [
  ['lobby', '大厅', 'home'], ['ranked', '排位', 'trophy'], ['challenges', '约战', 'swords'],
  ['servers', '服务器', 'server'], ['assets', '资源库', 'spark'], ['admin', '管理台', 'shield'],
  ['settings', '设置', 'settings']
];
const RAIL = [['map', '地图', 'map'], ['channel', '频道', 'bell', 1], ['dm', '私聊', 'chat', 3], ['plugins', '插件', 'plug']];

function shell(page) {
  const nav = NAV.map(function (item) {
    const key = item[0];
    return '<button type="button" class="nav-item' + (page === key ? ' is-active' : '') + '" data-nav="' + key + '">' +
      icon(item[2]) + '<span>' + item[1] + '</span></button>';
  }).join('');
  const rail = RAIL.map(function (item) {
    const key = item[0];
    const badge = item[3];
    return '<button type="button" class="rail-tile' + (page === key ? ' is-active' : '') + '" data-rail="' + key + '">' +
      icon(item[2], 18) + '<small>' + (page === key ? '返回' : item[1]) + '</small>' +
      (badge && page !== key ? '<span class="rail-badge num">' + badge + '</span>' : '') + '</button>';
  }).join('');
  const groups = MEMBERS.map(function (g) {
    return '<div class="m-group"><i style="background:' + g.c + '"></i>' + g.g + '<span class="num">' + g.rows.length + '</span></div>' +
      g.rows.map(function (m) {
        return '<div class="m-row' + (m.self ? ' is-self' : '') + (m.off ? ' is-off' : '') + '" data-member="' + m.n + '">' +
          '<span class="avatar is-sm" style="position:relative">' + (m.a || icon('user', 12)) +
          '<i class="presence' + (m.off ? ' is-off' : '') + '"></i></span>' +
          '<div class="m-main"><div class="m-name"><b>' + m.n + '</b>' + (m.self ? '<span class="me-flag">我</span>' : '') +
          (m.role ? '<span class="role" style="color:' + m.rc + '">' + m.role + '</span>' : '') +
          (m.lv ? combatChip(m.lv) : '') + '</div>' +
          '<div class="m-sub">' + m.sub + (m.meta ? ' · ' + m.meta : '') + '</div></div>' +
          (m.staff ? '<button type="button" class="m-more" data-member-menu="' + m.n + '" aria-label="管理成员" title="管理成员">' + icon('more', 14) + '</button>' : '') +
          '</div>';
      }).join('');
  }).join('');

  return (
    '<header class="titlebar">' +
    '<div class="brand"><span class="brand-mark"><img src="../../../esf-launcher/src/assets/dragon-ball.webp" alt=""></span>' +
    '<span><b>ESF PLATFORM</b><small>DRAGON BALL · ONLINE</small></span></div>' +
    '<nav class="nav" aria-label="主导航">' + nav + '</nav>' +
    '<div class="tb-right"><span class="tb-stat" title="金币"><b class="num">128</b> 金币</span><span class="tb-sep"></span>' +
    '<span class="tb-stat" title="在线房间"><b class="num">2</b> 间房</span><span class="tb-sep"></span>' +
    '<div class="user">' + avatar(ME.avatar) + '<span><b>' + ME.name + '</b><small>' + ME.role + '</small></span></div>' +
    '<div class="win-btns"><button type="button" class="win-btn" aria-label="最小化">' + icon('minimize', 14) + '</button>' +
    '<button type="button" class="win-btn is-danger" aria-label="关闭">' + icon('close', 14) + '</button></div></div></header>' +
    '<aside class="rail">' + rail + '<span class="rail-spacer"></span>' +
    '<button type="button" class="rail-tile" data-rail="radar" title="龙珠雷达 6/7">' + icon('dot', 18) + '<small>雷达</small></button>' +
    '<button type="button" class="rail-tile" data-rail="settings" title="设置">' + icon('settings', 18) + '<small>设置</small></button>' +
    '<button type="button" class="rail-tile is-danger" data-rail="logout" title="退出登录">' + icon('logout', 18) + '<small>退出</small></button></aside>' +
    '<main class="content" id="content"><div class="content-inner" id="inner"></div></main>' +
    '<aside class="members"><div class="members-head"><b>成员</b><i class="dot"></i><span class="num">4 在线 · 6 位</span>' +
    '<button type="button" class="link" data-nav="admin" title="打开管理台">管理台</button></div>' +
    '<div class="members-search">' + icon('search', 14) + '搜索成员</div><div class="members-body">' + groups + '</div></aside>' +
    '<footer class="statusbar"><i class="dot"></i>平台服务在线<span>·</span><span class="num">2/3 在线</span><span>·</span>' +
    '<span>帮助中心</span><span class="spacer"></span><span class="num">v' + APP_VERSION + '</span></footer>'
  );
}
