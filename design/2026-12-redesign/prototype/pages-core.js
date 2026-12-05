/* 页面：大厅 / 排位 / 约战 / 约战房间（内容与分区取自 Lobby.jsx、RankedPage.jsx、ChallengePage.jsx） */
const PAGES = {};

PAGES.lobby = function () {
  const rooms = ROOMS.slice(0, 3).map(function (r) {
    return rowItem({
      lead: icon('server', 18),
      title: '<span class="flag">' + r.flag + '</span><b>' + r.name + '</b>' +
        tag(r.kind, r.kind === '比赛服' ? 'is-amber' : '') + tag(r.mode),
      sub: (r.map || '未知地图') + ' · ' + r.ip + ':' + r.port + ' · ' + r.state,
      tail: seats(r.on, r.max) +
        '<span class="ping ' + pingCls(r.ping) + ' num">' + (r.off ? '离线' : r.ping + 'ms') + '</span>' +
        btn(r.act, 'is-sm', r.off ? 'disabled' : 'data-act="enter"')
    });
  }).join('');
  const pills = HISTORY.slice(0, 5).map(function (h) {
    return '<span class="pill ' + (h.win ? 'is-win' : 'is-lose') + '">' + (h.win ? '胜' : '负') + '</span>';
  }).join('');
  const assets = ASSETS.slice(0, 3).map(function (a) {
    return '<span class="chip">' + a.kind + ' · ' + a.name + '</span>';
  }).join('');

  return pageHead({
    kicker: 'DRAGON BALL · ESF · 已就绪 · 进服自动认身份',
    title: '把对局变成一段旅程',
    desc: '账号、房间、连服凭证一次打通；从平台进服，游戏里自动认身份。',
    actions: btn(icon('map', 14) + '换地图', 'btn--quiet', 'data-rail="map"') +
      btn('本地对局', 'btn--quiet', '') +
      btn(icon('play', 14) + '快速匹配', 'btn--primary', 'data-tour="lobby-cta" data-nav="ranked"')
  }) +
  '<div class="stat-row">' + stat('2', '台在线') + stat('7', '人在打') +
    stat('32', '平均延迟', 'ms') + stat('128', '我的金币') + '</div>' +
  '<div class="grid-2 is-narrow-stack">' +
    section({
      title: '在线房间', note: '3 间 · 15 秒自动刷新', more: '全部', moreAttr: 'data-nav="servers"',
      body: rooms
    }) +
    '<div>' +
      '<section class="section">' +
        '<div class="section-head"><h2>天梯排位</h2><span>SEASON 1 · 赛季进行中</span>' +
        '<button type="button" class="more" data-nav="ranked">战绩与排行</button></div>' +
        '<div class="rank-line"><b class="tier-name">鹤仙传人</b>' + starsHtml(3, 5) +
        '<span class="num">1380 分</span></div>' +
        '<div class="sub" style="font-size:var(--fs-sm);color:var(--ink-3)">平台第 3 名 · 42 场 · 胜率 62%</div>' +
        '<div class="field-label" style="margin-top:12px">近 5 场</div>' +
        '<div class="pills">' + pills + '</div>' +
      '</section>' +
      section({
        title: '约战', note: 'BO1 / BO3 · 不计分',
        body: '<div style="font-size:var(--fs-sm);color:var(--ink-2);margin-bottom:10px">约熟人开一场，地图、人数、赛制都由你定。</div>' +
          btn('去开房', 'is-sm', 'data-nav="challenges"')
      }) +
    '</div>' +
  '</div>' +
  section({
    title: '平台公告', note: '公开', more: '版本记录',
    moreAttr: 'data-overlay="releases" data-tour="release-link"',
    body: '<div class="notice"><b>提示</b>平台已接入真实账号与连服凭证，进入游戏后自动完成身份校验。</div>' +
      '<div class="chips" style="margin-top:12px"><span class="chip is-on">最近上架</span>' + assets + '</div>'
  });
};

PAGES.ranked = function () {
  const meIdx = TIERS.indexOf('鹤仙');
  const ratio = meIdx / (TIERS.length - 1);
  const dots = TIERS.map(function (t, i) {
    return '<div class="tier-dot' + (i < meIdx ? ' is-done' : '') + (i === meIdx ? ' is-me is-done' : '') +
      '" title="' + TIER_FULL[i] + '"><i></i>' + t + '</div>';
  }).join('');
  const board = BOARD.map(function (b) {
    return '<tr' + (b.me ? ' style="background:rgba(255,138,31,0.08)"' : '') + '>' +
      '<td class="num">' + b.p + '</td>' +
      '<td>' + avatar(b.a, 'is-sm') + ' <b style="font-weight:600">' + b.n + '</b>' +
      (b.me ? ' <span class="me-flag">我</span>' : '') + '</td>' +
      '<td><span class="tier-name" style="color:' + TIER_COLOR[TIERS.indexOf(b.tier)] + '">' + TIER_FULL[TIERS.indexOf(b.tier)] + '</span></td>' +
      '<td class="num">' + b.r + ' 分</td>' +
      '<td class="num">' + b.w + ' 胜率</td></tr>';
  }).join('');
  const hist = HISTORY.slice(0, 5).map(function (h) {
    return rowItem({
      lead: '<span class="pill ' + (h.win ? 'is-win' : 'is-lose') + '">' + (h.win ? '胜' : '负') + '</span>',
      title: '<b>' + h.mode + ' 排位</b>' + tag(h.map) + (h.afk ? tag('AFK', 'is-bad') : ''),
      sub: '对手 ' + h.vs + ' · 用时 ' + h.dur + ' · ' + h.when,
      tail: '<span class="metric"><b class="num" style="color:' + (h.win ? 'var(--ok)' : 'var(--bad)') + '">' +
        h.delta + '</b>' + h.range + '</span>'
    });
  }).join('');
  /* 我的战绩的 3 项概览（RankedPage.jsx:257-270）：近 N 场 / 净胜分 / 场均对局 */
  const overview = '<div class="rank-overview">' +
    '<div><span>近 5 场</span><b>3 胜 2 负</b></div>' +
    '<div><span>净胜分</span><b class="num is-up">+25</b></div>' +
    '<div><span>场均对局</span><b>12 分钟</b></div></div>';

  return pageHead({
    kicker: '天梯排位 · SEASON 1 · 赛季进行中',
    title: '排位竞技场',
    desc: '全员准备后 3 秒进入比赛 · 匹配范围随时间扩大，1v1 需 2 人、2v2 需 4 人',
    actions: btn(icon('play', 14) + '开始匹配', 'btn--primary', 'data-tour="ranked-cta" data-act="queue"')
  }) +
  '<div class="tier-track"><div class="tier-line" style="left:5px;right:5px"></div>' +
    '<div class="tier-fill" style="width:calc(5px + (100% - 10px) * ' + ratio + ')"></div>' +
    '<div class="tier-dots">' + dots + '</div></div>' +
  '<div class="stat-row">' + stat('1380', '积分') + stat('26 / 16', '胜 · 负') +
    stat('62', '胜率', '%') + stat('3 / 5', '本段星级') + '</div>' +
  '<div class="filter-bar">' + segHtml(['1v1 · 单排', '2v2 · 双人'], 0) +
    '<span class="sub" style="font-size:var(--fs-sm);color:var(--ink-3)">单人匹配，纯个人实力</span>' +
    '<span class="spacer"></span>' + tag('比赛开始后服务器锁定', 'is-info') + '</div>' +
  '<div class="grid-2 is-narrow-stack">' +
    section({
      title: '天梯排行榜', note: 'TOP 8 · 按段位分排序 · 每 12 秒刷新',
      body: '<table class="table"><thead><tr><th class="num">#</th><th>玩家</th><th>段位</th>' +
        '<th class="num">积分</th><th class="num">胜率</th></tr></thead><tbody>' + board + '</tbody></table>' +
        '<div class="sub" style="margin-top:10px;font-size:var(--fs-sm);color:var(--ink-3)">你的位置：第 3 名 · 1380 分</div>'
    }) +
    section({
      title: icon('clock', 15) + '我的战绩', note: '最近 5 场',
      more: '历史战绩' + icon('chevronRight', 11),
      moreAttr: 'data-tour="ranked-history" data-overlay="history"',
      body: overview + hist
    }) +
  '</div>' +
  section({
    title: '赛季规则', note: 'SEASON 1',
    body: bullets(['胜利 +25 分，失败 -20 分，最低 0 分。', '比赛开始后服务器锁定，普通玩家无法加入。', '竞猜仅限赛前，参赛玩家不能下注自己的比赛。'])
  });
};

PAGES.challenges = function () {
  const list = CHALLENGES.map(function (c) {
    return rowItem({
      lead: tag(c.mode, 'is-amber'),
      title: '<b>' + c.title + '</b>' + (c.priv ? tag('私密') : ''),
      sub: c.when + ' · ' + c.map + ' · ' + c.server + ' · 房主 ' + c.owner,
      tail: '<span class="metric"><b class="num">' + c.on + '/' + c.max + '</b>准备 ' + c.ready + '</span>' +
        (c.full ? btn('已满员', 'is-sm', 'disabled')
          : btn(c.priv ? '输入密码' : '加入', 'is-sm', 'data-nav="room"'))
    });
  }).join('');
  const form =
    '<div class="form-row"><label class="field-label">模式</label>' +
      chipsHtml(['1v1 · 单挑 · 2 人', '2v2 · 组队 · 4 人'], 1) + '</div>' +
    '<div class="form-grid"><div>' + field({ label: '房间名（可选）', ph: '例如：周末 2v2 友谊赛' }) + '</div>' +
      '<div><label class="field-label">比赛服务器</label>' + selectHtml('[ESF-FCX]约战服 · 3/8 人') + '</div></div>' +
    '<div class="form-grid"><div><label class="field-label">目标地图</label>' + selectHtml('esf_cell_games_v4') +
      '<div class="sub" style="margin-top:4px;font-size:var(--fs-micro);color:var(--ink-3)">只读跟随所选服务器当前地图</div></div>' +
      '<div><label class="field-label">赛制</label>' + segHtml(['一局定胜负', '三局两胜'], 1) + '</div></div>' +
    '<div class="form-row"><label class="field-label">胜利条件</label>' +
      segHtml(['击杀数达到', '死亡数达到'], 0) + ' ' + chipsHtml(['3', '5', '10'], 1) + '</div>' +
    '<div class="form-row">' + checkHtml(false, '私密房') +
      '<div class="sub" style="margin-top:6px;font-size:var(--fs-micro);color:var(--ink-3)">4–32 位密码，列表不泄露密码</div></div>' +
    btn('创建约战房间', 'btn--primary', 'data-tour="challenge-create" data-nav="room"') +
    '<div class="sub" style="margin-top:10px;font-size:var(--fs-micro);color:var(--ink-3)">达到条件即结束 · 不结算排位分 · 开赛锁服</div>';

  return pageHead({
    kicker: '约战大厅 · 不限段位 · 自由约战 · 3 秒刷新',
    title: '约战',
    desc: '约熟人开一场，地图、人数、赛制都由你定；达到条件即结束，不计排位分。',
    actions: btn(icon('refresh', 14) + '刷新', '', '') + btn('约战战绩', 'btn--quiet', '')
  }) +
  '<div class="stat-row">' + stat('3', '房间总数') + stat('2', '可加入') + statText('等待中', '我的状态') + '</div>' +
  '<div class="filter-bar">' + segHtml(['全部 3', '可加入 2', '已满 1'], 0) +
    searchHtml('搜索房间 / 地图 / 房主') + '</div>' +
  section({
    title: '收到的邀请', note: '1 条待处理',
    body: rowItem({
      lead: avatar('🐒'),
      title: '<b>悟空</b> 邀请你加入「单挑练枪 · 先到先进」',
      sub: '12 分钟前 · ape_foreshadow · 1v1 · 房主 悟空',
      tail: btn('接受', 'is-sm', 'data-nav="room"') + btn('拒绝', 'is-sm', '')
    })
  }) +
  section({
    title: '正在进行', note: '观战最多 4 人，开赛中的服务器仅参赛与观战可进',
    body: rowItem({
      lead: icon('eye', 18),
      title: '<b>周末 2v2 友谊赛</b>' + tag('比赛中', 'is-amber') + tag('2v2'),
      sub: 'esf_cell_games_v4 · [ESF-FCX]约战服 · 第 2 局 · A 1:0 B',
      tail: btn('观战 2/4', 'is-sm', '')
    })
  }) +
  '<div class="grid-2 is-narrow-stack">' +
    section({ title: '开一间房', note: '目标地图跟随所选服务器当前地图', body: form }) +
    section({ title: '等待中的房间', note: '3 间', body: list }) +
  '</div>';
};

PAGES.room = function () {
  const slot = function (o) {
    if (o.empty) return '<div class="seat-slot is-empty">点击邀请</div>';
    return '<div class="seat-slot">' + avatar(o.a) +
      '<div><div style="font-size:var(--fs-sm);font-weight:600">' + o.n +
      (o.flag ? ' <span class="me-flag">' + o.flag + '</span>' : '') + '</div>' +
      '<div style="font-size:var(--fs-micro);color:var(--ink-3)">' + o.sub + '</div></div>' +
      '<span class="spacer"></span>' + tag(o.ready ? '已准备' : '未准备', o.ready ? 'is-ok' : '') + '</div>';
  };

  return pageHead({
    kicker: '约战房间 · 2v2 · 房主 yun · 开赛锁服',
    title: '周末 2v2 友谊赛',
    desc: 'esf_cell_games_v4 · [ESF-FCX]约战服 · 三局两胜 · 击杀数达到 5 次',
    actions: btn('邀请玩家', '', '') + btn('复制房间信息', 'btn--quiet', '') +
      btn(icon('play', 14) + '开始约战', 'btn--primary', 'data-tour="room-start" data-act="start"')
  }) +
  '<div class="section"><div class="seat-grid">' +
    '<div class="seat-col is-a"><div class="team-head"><span>A 队</span><span class="num">2/2 · 已准备</span></div>' +
      slot({ n: 'yun', a: '🥋', flag: '房主', sub: '延迟 18ms', ready: true }) +
      slot({ n: '测试玩家', a: '🐉', flag: '你', sub: '延迟 32ms', ready: true }) + '</div>' +
    '<div class="vs">VS</div>' +
    '<div class="seat-col is-b"><div class="team-head"><span>B 队</span><span class="num">1/2 · 等待加入</span></div>' +
      slot({ n: '悟空', a: '🐒', sub: '延迟 41ms', ready: false }) + slot({ empty: true }) + '</div>' +
  '</div></div>' +
  '<div class="grid-2">' +
    section({
      title: '房间信息',
      body: kvList([['模式', '2v2'], ['地图', 'esf_cell_games_v4'], ['服务器', '[ESF-FCX]约战服'],
        ['胜利条件', '击杀数达到 5 次'], ['限时', '15 分钟'], ['准备', '3/4 人']])
    }) +
    section({
      title: '房主操作', note: '开赛锁服，仅参赛与观战可进',
      body: '<div style="display:flex;gap:10px;flex-wrap:wrap">' + btn('转让房主', '', '') +
        btn('关闭房间', 'btn--danger', 'data-tour="room-close" data-overlay="confirmClose"') +
        btn('离开房间', 'btn--quiet', '') + '</div>' +
        '<div class="notice" style="margin-top:12px"><b>还差 1 人</b>全员就绪后可以开始 · 开赛锁服</div>'
    }) +
  '</div>' +
  section({
    title: '观战', note: '观战最多 4 人',
    body: rowItem({
      lead: icon('eye', 18),
      title: '<b>观战 2/4</b>',
      sub: '开赛中的服务器仅参赛与观战可进',
      tail: btn('观战本场', 'is-sm', '')
    })
  });
};
