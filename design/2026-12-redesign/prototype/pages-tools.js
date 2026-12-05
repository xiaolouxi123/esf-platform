/* 页面：服务器 / 资源库 / 管理台 / 插件（内容取自 ServerHall、ServerRoomList、AssetLibrary、AdminPanel、AdminReports、PluginsPage） */

PAGES.servers = function () {
  const kinds = ['比赛服', '约战服', '公开服'];
  /* 行内展开详情：ServerRoomList.jsx 的 room-detail（地图 / 模式 / 地址 / 空位 + 排位座位 + 锁定说明） */
  const seat = function (name, ready) {
    return '<div class="room-seat"><span>' + name + '</span><em class="' + (ready ? 'is-ready' : '') + '">' +
      (ready ? '已准备' : '未准备') + '</em></div>';
  };
  const rankedDetail =
    '<div class="room-detail">' +
      kvList([['地图', 'ape_foreshadow'], ['模式', '单挑'], ['地址', '203.0.113.10:27016'], ['空位', '8 个']]) +
      '<div class="room-ranked">' +
        '<div class="room-ranked-head"><span>排位赛 2v2</span><em class="is-live">比赛进行中</em></div>' +
        '<div class="room-seats">' +
          '<div class="room-seat-team"><b>A 队</b>' + seat('测试玩家', true) + seat('yun', true) + '</div>' +
          '<div class="room-seat-team"><b>B 队</b>' + seat('比克', true) + seat('天津饭', true) + '</div>' +
        '</div>' +
        '<div class="room-ranked-actions"><span>服务器已锁定，只有本场参赛玩家可以进入</span>' +
          btn('进入排位页 / 观战', 'is-sm', 'data-nav="ranked"') + '</div>' +
      '</div>' +
      '<div class="sub" style="margin-top:10px;font-size:var(--fs-micro);color:var(--ink-3)">击杀 / 死亡数据需要 AMXX 统计插件上报，接入后会自动多两列。</div>' +
    '</div>';
  const groups = kinds.map(function (kind) {
    const rows = ROOMS.filter(function (r) { return r.kind === kind; }).map(function (r) {
      const attrs = (r.off ? 'disabled' : 'data-act="enter"') +
        (kind === '比赛服' ? ' data-tour="server-enter"' : '');
      return rowItem({
        cls: (kind === '比赛服' ? 'is-open' : '') + ' is-narrow-wrap',
        lead: icon('server', 18),
        title: '<span class="flag">' + r.flag + '</span><b>' + r.name + '</b>' + tag(r.mode) +
          (r.state ? tag(r.state, r.live ? 'is-amber' : '') : ''),
        sub: (r.map || '未知地图') + ' · ' + r.ip + ':' + r.port,
        tail: iconBtn('star', r.fav ? '取消收藏' : '收藏房间', !!r.fav) +
          '<span class="ping ' + pingCls(r.ping) + ' num">' + (r.off ? '离线' : r.ping + 'ms') + '</span>' +
          '<span class="metric"><b class="num">' + r.on + '/' + r.max + '</b>人</span>' +
          (r.spec ? btn(r.spec, 'is-sm', '') : '') +
          (r.queue ? btn(r.queue, 'is-sm', '') : '') +
          btn(r.act, kind === '比赛服' ? 'is-sm btn--primary' : 'is-sm', attrs) +
          icon('chevronRight', 14)
      }) + (kind === '比赛服' ? rankedDetail : '');
    }).join('');
    return section({
      title: kind, note: KIND_NOTE[kind],
      body: rows || '<div class="sub" style="font-size:var(--fs-sm);color:var(--ink-3)">没有符合条件的房间</div>'
    });
  }).join('');

  return pageHead({
    kicker: '服务器大厅 · 平台登记 + 直连，两种都能进 · 15 秒自动刷新 · AMXX 身份校验',
    title: '服务器大厅',
    desc: '比赛服与约战服开赛时整台锁定；公开服所有人可进，不参与排位与约战。',
    actions: btn(icon('refresh', 14) + '刷新列表', '', '') + btn('添加服务器', '', '')
  }) +
  '<div class="stat-row">' + stat('2', '在线服务器', '/ 3') + stat('7', '在线玩家') +
    stat('32', '平均延迟', 'ms') + '</div>' +
  '<div class="filter-bar">' + searchHtml('筛选：名称 / 地图 / IP') +
    chipsHtml(['全部模式', '单挑', '新手', '混战', '组队', '生存', '剧情', '其他'], 0) +
    '<span class="spacer"></span>' + segHtml(['全部', '在线', '收藏'], 0) + tag('有空位 2', 'is-info') + '</div>' +
  groups +
  section({
    title: '我的服务器与直连查询', note: '折叠',
    body: rowItem({
      lead: icon('folder', 18),
      title: '<b>自建服务器 · 平台登记 · 直连查询</b>',
      sub: '自建只保存在本机、不带平台身份；平台登记的服务器带平台身份，验证后进约战池',
      tail: btn('展开', 'is-sm', '')
    })
  });
};

PAGES.assets = function () {
  const cards = ASSETS.map(function (a, i) { return assetCard(a, i === 1); }).join('');
  return pageHead({
    kicker: 'GOLDSRC · 模组资源 · 作者上传 · 管理员审核 · 安装前自动备份',
    title: '资源库',
    desc: '安装前自动备份原文件；整包逐文件校验 sha256，失败自动回滚。',
    actions: btn(icon('refresh', 14) + '刷新', '', '') +
      btn(icon('plus', 14) + '上传资源', 'btn--primary', 'data-tour="asset-upload" data-overlay="upload"')
  }) +
  '<div class="stat-row">' + stat('4', '已上架') + stat('673', '总下载') +
    stat('3', '作者') + stat('今天', '最近更新') + '</div>' +
  '<div class="filter-bar">' + searchHtml('搜索资源名称 / 标识 / 说明') +
    segHtml(ASSET_KINDS, 0) + '<span class="spacer"></span>' + segHtml(ASSET_SORTS, 0) + '</div>' +
  '<div class="filter-bar">' + segHtml(ASSET_VIEWS, 0) +
    chipsHtml(['通用', 'FCX 整合包', 'EVM 整合包'], 0) +
    '<span class="spacer"></span>' + chipsHtml(['对战', '沙鲁', '悟空', '超赛', '模型', '特效', '音效'], -1) + '</div>' +
  section({
    title: '全部资源', note: '最近更新 · 点开看落地路径与文件',
    body: '<div class="asset-grid">' + cards + '</div>'
  }) +
  section({
    title: '安装说明',
    body: bullets([
      '地图会安装到模组目录的 maps/，进游戏换图即可；安装前会备份同名文件到 .esf-backup。',
      '整包会逐文件校验 sha256 后写入模组目录；原文件备份到 .esf-backup，失败自动回滚。'
    ])
  });
};

PAGES.admin = function () {
  const sections = ['服务器列表', '举报处理', '协作者动态', '玩家管理', '频道头衔', '运营设置',
    '注册与邀请', '资源管理', '占用看板', '操作审计', '转让所有权', '开发者工具'];
  const list = REPORTS.map(function (r, i) {
    return rowItem({
      cls: i === 1 ? 'is-on' : '',
      lead: tag(r.src, r.src === '私聊' ? 'is-info' : ''),
      title: '<b>' + r.target + '</b>' + tag(r.status, r.status === '待处理' ? 'is-amber' : 'is-ok') +
        (r.act ? tag(r.act, 'is-bad') : ''),
      sub: r.snap + ' · ' + r.when,
      tail: btn(i === 1 ? '处理中' : '查看', 'is-sm', i === 1 ? 'data-tour="admin-handle"' : '')
    });
  }).join('');
  const detail =
    '<div class="panel">' +
      '<div class="row" style="border-bottom:0;padding-top:0">' + avatar('', 'is-sm') +
        '<div class="main"><div class="title"><b>路人乙</b>' + tag('私聊') + tag('玩家') + '</div>' +
        '<div class="sub">举报人 小K · 1 小时前 · 原因「骚扰」</div></div></div>' +
      '<blockquote class="quote">「你打得什么垃圾」</blockquote>' +
      '<div class="sub" style="font-size:var(--fs-micro);color:var(--ink-3);margin:8px 0 14px">只展示被举报的这一条，管理员不能查看完整私聊。</div>' +
      '<div class="field-label">该玩家最近处罚</div>' +
      '<div class="row" style="border-bottom:0;padding:6px 0">' +
        '<div class="main"><div class="title"><b>禁言</b>' + tag('生效中') + '</div>' +
        '<div class="sub">多次辱骂 · 3 天前</div></div>' +
        btn('撤销', 'is-sm btn--quiet', '') + '</div>' +
      '<div class="form-row" style="margin-top:14px"><label class="field-label">处理</label>' +
        segHtml(['警告', '禁言', '封禁', '驳回'], 1) +
        '<div class="sub" style="margin-top:6px;font-size:var(--fs-micro);color:var(--ink-3)">一段时间内不能发频道/私聊</div></div>' +
      '<div class="form-row"><label class="field-label">时长</label>' + chipsHtml(REPORT_DURATIONS, 1) + '</div>' +
      '<div class="form-row">' + field({ label: '备注（会写进审计）', ph: '例如：多次辱骂，禁言七天' }) + '</div>' +
      '<div class="stack">' + btn('关闭', 'btn--quiet', '') + btn('确认禁言', 'btn--primary', '') + '</div>' +
    '</div>';
  /* 审计表：时间走 formatRelative，对象是 type#id，详情是 JSON 摘要；
     ACTION_LABELS 里没有治理动作，所以 moderation.* 会直接显示原键（现状如此，设计稿照实保留）。 */
  const audit = [
    ['刚刚', '系统/CLI', '通过资源', 'asset#12', '{"status":"approved"}', '203.0.113.5'],
    ['35 分钟前', 'yun', 'moderation.mute', 'user#87', '{"days":3,"reason":"骚扰"}', '203.0.113.8'],
    ['2 小时前', '悟空', '上传资源', 'asset#12', '{"version":"1.4.2"}', '203.0.113.9'],
    ['昨天', 'yun', '调整角色', 'user#31', '{"from":"creator","to":"ops"}', '203.0.113.8']
  ].map(function (a) {
    return '<tr><td>' + a[0] + '</td><td>' + a[1] + '</td><td>' + a[2] + '</td><td class="num">' + a[3] +
      '</td><td class="num">' + a[4] + '</td><td class="num">' + a[5] + '</td></tr>';
  }).join('');
  /* 真实管理台每个分区各自可折叠，这里照实渲染成 8 个折叠的分区头，不额外造分组标题 */
  const COLLAPSED_NOTE = { '玩家管理': '封禁 2 · 管理员 1 · 运营 1' };
  const collapsed = ['服务器列表', '协作者动态', '玩家管理', '频道头衔', '运营设置', '注册与邀请', '转让所有权', '开发者工具']
    .map(function (name) {
      return '<section class="section is-collapsed"><div class="section-head"><h2>' + name + '</h2>' +
        (COLLAPSED_NOTE[name] ? '<span>' + COLLAPSED_NOTE[name] + '</span>' : '') +
        '<button type="button" class="more">展开</button></div></section>';
    }).join('');

  return pageHead({
    compact: true,
    kicker: '管理台 · 所有者 · 普通玩家看不到这个页面',
    title: '管理台',
    desc: '账号 · 资源 · 服务器 · 审计。运营能进；改角色、审计与开发者工具只给管理员；转让所有权只给所有者。',
    actions: btn(icon('refresh', 14) + '刷新', '', '') + btn('登记服务器', '', '')
  }) +
  '<div class="filter-bar">' + chipsHtml(sections, 1) + '</div>' +
  '<div class="stat-row">' + stat('128', '账号 · 封禁 2 · 管理员 1 · 运营 1') + stat('3', '待审资源 · 已上架 4') +
    stat('2 / 3', '服务器 · 在线 / 已启用') + stat('12', '今日进场 · 累计 1,204') + '</div>' +
  section({
    title: '举报处理', note: '只看被举报那一条的快照，不读私聊上下文',
    body: '<div class="filter-bar" style="padding-top:0">' + segHtml(['待处理 2', '已处罚 1', '已驳回 0'], 0) + '</div>' +
      '<div class="grid-2">' + '<div>' + list + '</div>' + detail + '</div>'
  }) +
  section({
    title: '资源管理', note: '待审 3',
    body: '<div class="filter-bar" style="padding-top:0">' +
      segHtml(['待审资源', '待审版本', '举报', '合集与推荐', '已下架'], 0) + '</div>' +
      rowItem({ lead: icon('image', 18), title: '<b>沙鲁游戏场 V4</b>' + tag('map') + tag('v2.0.0') + tag('4 文件'),
        sub: '悟空 · 18.0 MB · maps/esf_cell_games_v4.bsp',
        tail: btn('通过', 'is-sm btn--primary', '') + btn('驳回', 'is-sm btn--danger', '') }) +
      rowItem({ lead: icon('image', 18), title: '<b>气功波特效贴图</b>' + tag('sprite') + tag('v0.9.2') + tag('3 文件'),
        sub: '模型作者 · 128.0 KB · sprites/kamehameha/',
        tail: btn('通过', 'is-sm btn--primary', '') + btn('驳回', 'is-sm btn--danger', '') })
  }) +
  section({
    title: '占用看板', note: '1 房 · 1 排队',
    body: '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:18px">' +
      '<div><div class="field-label">进行中约战 <span class="num">1</span></div>' +
        rowItem({ title: '<b>#7 周末 2v2 友谊赛</b>', sub: '2v2 · evm-1v1-2 · 3/4 人 · 观战 2 · 比赛中', tail: '' }) + '</div>' +
      '<div><div class="field-label">锁服排队 <span class="num">1</span></div>' +
        rowItem({ title: '<b>1. 比克</b>' + tag('排位优先', 'is-amber'), sub: 'fcx-1v1-1 · 排位 · 等待中', tail: '' }) + '</div>' +
      '<div><div class="field-label">实时排位 <span class="num">1</span></div>' +
        rowItem({ title: '<b>#21 2v2 排位</b>', sub: 'fcx-1v1-1 · 4 人 · 进行中', tail: '' }) + '</div>' +
    '</div>'
  }) +
  section({
    title: '操作审计', note: '全部动作',
    body: '<table class="table"><thead><tr><th>时间</th><th>操作人</th><th>动作</th><th>对象</th><th>详情</th><th>IP</th></tr></thead>' +
      '<tbody>' + audit + '</tbody></table>'
  }) +
  collapsed;
};

PAGES.plugins = function () {
  /* 本地插件：main.cjs 的 LOCAL_AMXX_PLUGINS。version 只能等于 expected，读不到时界面显示「版本未识别」 */
  const plugins = [
    { label: '身份 / 心跳', file: 'esf_platform_auth.amxx', version: '0.47', size: '212.0 KB', present: true, match: true },
    { label: '排位 / 约战锁服', file: 'esf_ranked_lock.amxx', version: '1.3.0', size: '96.0 KB', present: true, match: true },
    { label: '排位 / 约战流程', file: 'test_ranked.amxx', version: '', size: '88.0 KB', present: true, match: false },
    { label: '模式守卫', file: 'esf_gamemode.amxx', version: '', size: '—', present: false, match: false }
  ];
  const rows = plugins.map(function (pl) {
    const status = !pl.present ? '缺失' : (pl.match ? '匹配' : '版本');
    return rowItem({
      lead: '<i class="dot" style="background:' + (!pl.present ? '#555d6e' : (pl.match ? 'var(--ok)' : 'var(--warn)')) + '"></i>',
      title: '<b>' + pl.label + '</b>' + tag(status, status === '匹配' ? 'is-ok' : (status === '版本' ? 'is-amber' : 'is-bad')),
      sub: pl.file + ' · ' + (pl.present ? (pl.version || '版本未识别') : '未安装') + ' · ' + pl.size,
      tail: ''
    });
  }).join('');
  /* 运行配置：PluginsPage.jsx 只展示这 4 项，读不到时显示「默认」 */
  const cvars = [['platform_enforce', '1'], ['ranked_auto_team', '1'], ['ranked_lock', '1'], ['platform_allow_guest', '0']];
  /* 心跳比对基准是服务端 env.amxx.expected（0.53 / 0.53 / 0.53 / 1.0.0），与本地插件的 expected 是两套 */
  const beats = [
    { label: '身份 / 心跳', build: '0.53', state: '正常', age: '12 秒前', tone: 'ok' },
    { label: '排位 / 约战锁服', build: '0.53', state: '正常', age: '12 秒前', tone: 'ok' },
    { label: '排位 / 约战流程', build: '0.52', state: '版本不一致', age: '12 秒前', tone: 'warn' },
    { label: '模式守卫', build: '1.0.0', state: '正常', age: '12 秒前', tone: 'ok' }
  ].map(function (b) {
    return rowItem({
      lead: '<i class="dot" style="background:' + (b.tone === 'ok' ? 'var(--ok)' : 'var(--warn)') + '"></i>',
      title: '<b>' + b.label + '</b>' + tag(b.state, b.tone === 'ok' ? 'is-ok' : 'is-amber'),
      sub: '插件 ' + b.build + ' · ' + b.age,
      tail: ''
    });
  }).join('');

  return pageHead({
    compact: true,
    kicker: 'SERVER PLUGINS · 只读观测，不修改服务器',
    title: '插件中心',
    desc: '本地 AMXX 文件、运行配置与平台心跳集中在这里。面板只读观测，不会修改服务器；线上身份校验开关仍由各服 amxx.cfg 控制。',
    actions: btn(icon('refresh', 14) + '刷新', '', '') + btn(icon('folder', 14) + '目录', '', '')
  }) +
  '<div class="stat-row">' + stat('3 / 4', '本地插件 · 2 个版本匹配') +
    statText('在线', '当前服务器 · [ESF-FCX]单挑房[1]') + stat('2 / 4', '心跳 · 1 台需关注') + '</div>' +
  '<div class="grid-2">' +
    section({
      title: '本地插件', note: '…\esf\addons\amxmodx\plugins',
      body: rowItem({
        title: '<b>平台身份校验</b>' + tag('写入本地 amxx.cfg'),
        sub: '开启 · 必须有平台凭证；关闭 · 游客可直接进入',
        tail: '<span data-tour="plugin-switch">' + switchHtml(true, '平台身份校验') + '</span>'
      }) +
      '<div class="sub" style="margin:6px 0 10px;font-size:var(--fs-micro);color:var(--ink-3)"><code>…\esf\addons\amxmodx\configs\amxx.cfg</code></div>' +
      rows +
      '<div class="field-label" style="margin-top:14px">运行配置</div>' +
      '<div class="chips">' + cvars.map(function (c) {
        return '<span class="chip">' + c[0] + ' = ' + c[1] + '</span>';
      }).join('') + '</div>'
    }) +
    '<div>' +
      section({
        title: '平台心跳', note: '2026/12/5 08:30:12',
        body: '<div class="row" style="border-bottom:0;padding-top:0"><div class="main">' +
          '<div class="title"><b>[ESF-FCX]单挑房[1]</b>' + tag('正常', 'is-ok') + '</div>' +
          '<div class="sub">在线 · ape_foreshadow · 4/12</div></div></div>' +
          beats +
          '<div class="sub" style="margin-top:10px;font-size:var(--fs-sm);color:var(--ink-3)">全部服务器：3/4 在线 · 1 台需关注 · 1 台离线</div>'
      }) +
      section({
        title: '诊断', note: 'AMXX 日志最后 10 行',
        body: '<div class="notice">点“最近日志”查看插件加载、身份校验和心跳写入记录。</div>' +
          '<div class="stack" style="margin-top:12px">' + btn(icon('folder', 14) + '日志目录', 'btn--quiet', '') +
          btn(icon('clock', 14) + '最近日志', '', '') + '</div>'
      }) +
    '</div>' +
  '</div>';
};
