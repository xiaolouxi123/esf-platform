/* 浮层：一套 Sheet / Drawer / Pop 原语（现状是 8 套弹窗实现、5 种遮罩、4 种关闭按钮）
   文案与结构来源：Lobby.jsx（地图库 / 更新弹窗）、SettingsDrawer.jsx、DialogHost.jsx、
   AssetLibrary.jsx + AssetDetailExtras.jsx、ReleasesModal.jsx、RankedPage.jsx（HistoryModal）、MemberSidebar.jsx */
const OVERLAYS = {};

function headEl(kicker, title, desc) {
  return '<div>' + (kicker ? '<div class="kicker">' + kicker + '</div>' : '') + '<h2>' + title + '</h2>' +
    (desc ? '<p>' + desc + '</p>' : '') + '</div>';
}

function sheetEl(size, head, body, foot, closeLabel) {
  return '<div class="sheet ' + (size || '') + '" role="dialog" aria-modal="true">' +
    '<div class="sheet-head">' + head +
    '<button type="button" class="sheet-close" data-close aria-label="' + (closeLabel || '关闭') + '">' +
    icon('close', 16) + '</button></div>' +
    (body ? '<div class="sheet-body">' + body + '</div>' : '') +
    (foot ? '<div class="sheet-foot">' + foot + '</div>' : '') + '</div>';
}

/* 版本记录条目：releases.json 的 items 内嵌换行，必须原样保留 */
function points(items) {
  return '<ul class="points">' + items.map(function (t) { return '<li>' + t + '</li>'; }).join('') + '</ul>';
}

/* ---- 地图库：左抽屉，从左轨右侧开始（Lobby.jsx:1126-1250） ---- */
const MAP_ICON = { '对战': 'swords', '生存': 'leaf', '剧情': 'book', '其他': 'spark' };
const MAP_SELECTED = 'esf_cell_games_v4';

OVERLAYS.map = function () {
  const selMeta = MAPS.filter(function (m) { return m[0] === MAP_SELECTED; })[0];
  const rows = MAPS.map(function (m) {
    const cur = m[0] === MAP_SELECTED;
    return '<div class="row map-row' + (cur ? ' is-on' : '') + '" data-map="' + m[0] + '">' +
      '<span class="lead">' + icon(MAP_ICON[m[2]] || 'spark', 16) + '</span>' +
      '<div class="main"><div class="title"><b>' + m[1] + '</b></div>' +
      '<div class="sub">' + m[0] + '</div></div>' +
      '<div class="tail">' + (cur ? tag('已选', 'is-amber') : '') + iconBtn('star', '收藏地图', false) + '</div></div>';
  }).join('');
  return {
    dim: true,
    el: '<div class="drawer is-left" role="dialog" aria-label="地图库">' +
      '<div class="drawer-head"><div class="drawer-title"><h2>地图库</h2>' +
      '<span class="count num">' + MAPS.length + '</span></div>' +
      '<button type="button" class="sheet-close" data-close aria-label="关闭地图库">' + icon('close', 16) + '</button></div>' +
      '<div class="drawer-nav">' + searchHtml('搜索地图 / 代号') + chipsHtml(MAP_CATEGORIES, 0) + '</div>' +
      '<div class="drawer-body">' + rows + '</div>' +
      '<div class="drawer-foot is-stack">' +
        '<div class="map-cta"><div class="map-cta-info"><small>已选地图</small><b>' +
        (selMeta ? selMeta[1] : '未选择') + '</b></div>' +
        btn(icon('play', 13) + '本地开图', 'btn--primary', 'data-close') + '</div>' +
        '<div class="side-foot"><button type="button" class="side-foot-btn">' + icon('folder', 14) +
        '<span class="side-foot-name">游戏目录</span><code>hl.exe</code><em>更换</em></button>' +
        '<span class="side-count">已显示 ' + MAPS.length + ' / ' + MAPS.length + ' 张</span></div>' +
      '</div></div>'
  };
};

/* ---- 设置：右抽屉，8 个分区 chip（SettingsDrawer.jsx） ---- */
OVERLAYS.settings = function () {
  const nav = chipsHtml(['游戏目录', '平台连接', '音效', '画面与渲染', '启动兼容', '账号安全', '账号', '关于'], 2);
  /* RENDER_MODES（SettingsDrawer.jsx:12-16）：自动档带「推荐」角标 */
  const renderModes = [
    ['自动', '跟随游戏内视频设置', '推荐'],
    ['OpenGL', '默认，兼容性最好', ''],
    ['Direct3D', '黑屏/花屏时试它', '']
  ].map(function (m, i) {
    return '<div class="row' + (i === 0 ? ' is-on' : '') + '"><div class="main">' +
      '<div class="title"><b>' + m[0] + '</b>' + (m[2] ? tag(m[2], 'is-amber') : '') + '</div>' +
      '<div class="sub">' + m[1] + '</div></div></div>';
  }).join('');
  const emojis = ['🐉', '🔥', '⚡', '🛡️', '🐒', '🥋', '💫', '👑'].map(function (e, i) {
    return '<span class="chip' + (i === 0 ? ' is-on' : '') + '" style="width:36px;padding:0;justify-content:center">' + e + '</span>';
  }).join('');
  const body =
    section({
      title: '音效',
      body: rowItem({
        title: '<b>界面音效</b>',
        sub: '界面点击、切页、匹配与结算的提示音；关闭后完全静音。',
        tail: switchHtml(true, '界面音效')
      })
    }) +
    section({
      title: '画面与渲染',
      body: '<div class="form-row"><label class="field-label">渲染模式</label>' + renderModes + '</div>' +
        '<div class="form-row"><label class="field-label">分辨率</label>' + selectHtml('跟随游戏内设置') + '</div>' +
        rowItem({ title: '<b>减少动态效果</b>', sub: '关闭舞台漂移与过渡动画', tail: switchHtml(false, '减少动态效果') }) +
        rowItem({ title: '<b>窗口化运行</b>', sub: '窗口化 + 低分辨率是最稳的排障组合', tail: switchHtml(false, '窗口化运行') }) +
        '<div class="form-row"><label class="field-label">本次启动参数</label>' +
        '<div class="field" style="display:flex;align-items:center;color:var(--ink-3)">跟随游戏内设置（不传参数）</div></div>'
    }) +
    section({
      title: '账号',
      body: '<div class="form-row"><label class="field-label">头像</label><div class="chips">' + emojis + '</div></div>' +
        '<div class="form-grid"><div>' + field({ label: '账号', value: 'tester' }) + '</div>' +
        '<div>' + field({ label: '游戏昵称', value: '测试玩家' }) + '</div></div>' +
        '<div class="form-row"><label class="field-label">两步验证（2FA）</label>' +
        '<p class="hint">已开启。登录时除了密码，还需要输入验证器 App 里的 6 位动态码。</p>' +
        field({ label: '当前密码（用于关闭）', type: 'password' }) +
        '<div class="stack" style="margin-top:10px">' + btn('关闭两步验证', 'btn--quiet', '') + '</div></div>'
    }) +
    section({
      title: '关于',
      body: kvList([['启动器', 'v' + APP_VERSION], ['最新版本', 'v' + APP_LATEST],
        ['Electron', '45.1.0'], ['数据目录', '<span class="kv-path">…\\AppData\\Roaming\\esf-launcher</span>']]) +
        '<div class="stack" style="margin-top:12px">' +
        btn(icon('refresh', 14) + '检查更新', '', '') +
        btn(icon('external', 14) + '打开数据目录', 'btn--quiet', '') + '</div>'
    });
  return {
    dim: true,
    el: '<div class="drawer" role="dialog" aria-label="平台设置">' +
      '<div class="drawer-head"><div><div class="kicker">平台设置</div><h2>设置</h2></div>' +
      '<button type="button" class="sheet-close" data-close aria-label="关闭">' + icon('close', 16) + '</button></div>' +
      '<div class="drawer-nav">' + nav + '</div>' +
      '<div class="drawer-body">' + body + '</div>' +
      '<div class="drawer-foot"><span class="note">设置保存在本机，换机需重新配置</span>' +
      btn('取消', 'btn--quiet', 'data-close') + btn('保存', 'btn--primary', 'data-close') + '</div></div>'
  };
};

/* ---- 排位结算：主角是评分变化，不是按钮 ---- */
OVERLAYS.result = function (o) {
  const win = !o || o.win !== false;
  const band = '<div class="result-band' + (win ? '' : ' is-loss') + '">' +
    '<div class="kicker" style="text-align:center">排位结算 · 今天 06:26</div>' +
    '<h2 style="text-align:center;margin:6px 0 0;font-size:var(--fs-xl)">' + (win ? '这场赢了' : '这场输了') + '</h2>' +
    '<div class="score"><b class="' + (win ? 'is-win' : 'is-lose') + ' num">' + (win ? '+25' : '-20') + '</b></div>' +
    '<div style="text-align:center;font-size:var(--fs-sm);color:var(--ink-2)">你的评分 ' +
      (win ? '1355 → 1380' : '1380 → 1360') + ' · 距 超级赛亚人 还差 ' + (win ? '120' : '140') + ' 分</div>' +
    '<div class="chips" style="justify-content:center;margin-top:14px">' +
      tag('2v2 排位') + tag('地图 ape_foreshadow') + tag('[ESF-FCX]单挑房[1]') + tag('用时 14 分钟') + '</div></div>';
  const tier = '<div style="display:flex;align-items:center;gap:12px;margin-bottom:14px">' +
    '<span class="tier-badge">鹤仙</span>' +
    '<div><div style="font-size:var(--fs-md);font-weight:600">鹤仙传人</div>' +
    '<div class="sub" style="font-size:var(--fs-sm);color:var(--ink-3)">' + (win ? '3/5 星 · 1380 分' : '3/5 星 · 1360 分') + '</div></div>' +
    '<span class="spacer"></span>' + starsHtml(3, 5) + '</div>';
  const teams = '<div class="teams">' +
    '<div class="team' + (win ? ' is-win' : '') + '"><div class="team-head"><span>A 队</span><span>' + (win ? '胜利' : '败') + '</span></div>' +
      '<div class="team-row">' + avatar('🐉', 'is-sm') + '测试玩家<span class="kd num">' + (win ? '1355 → 1380' : '1380 → 1360') + '</span></div>' +
      '<div class="team-row">' + avatar('🥋', 'is-sm') + 'yun<span class="kd num">' + (win ? '1480 → 1455' : '1480 → 1460') + '</span></div></div>' +
    '<div class="team' + (win ? '' : ' is-win') + '"><div class="team-head"><span>B 队</span><span>' + (win ? '败' : '胜利') + '</span></div>' +
      '<div class="team-row">' + avatar('🐒', 'is-sm') + '悟空<span class="kd num">' + (win ? '1640 → 1620' : '1620 → 1640') + '</span></div>' +
      '<div class="team-row">' + avatar('', 'is-sm') + '克林<span class="kd num">' + (win ? '980 → 960' : '960 → 980') + '</span></div></div></div>';
  const recent = '<div class="field-label" style="margin-top:16px">近 5 场 · 3 胜 2 负</div>' +
    '<div class="pills">' + HISTORY.map(function (h) {
      return '<span class="pill ' + (h.win ? 'is-win' : 'is-lose') + '">' + (h.win ? '胜' : '负') + '</span>';
    }).join('') + '</div>';
  return {
    dim: true,
    el: '<div class="sheet is-result" role="dialog" aria-modal="true" aria-label="排位结算">' + band +
      '<div class="sheet-body">' + tier + teams + recent + '</div>' +
      '<div class="sheet-foot"><span class="note">排位结果已回写平台，返回大厅后可继续匹配。</span>' +
      btn('返回排位大厅', 'btn--quiet', 'data-close') + btn('再来一场', 'btn--primary', 'data-close') + '</div></div>'
  };
};

/* ---- 约战战绩：比分当主角（ChallengeResultModal.jsx） ---- */
OVERLAYS.challengeResult = function () {
  const band = '<div class="result-band">' +
    '<div class="kicker" style="text-align:center">MATCH RESULT · 约战战绩</div>' +
    '<h2 style="text-align:center;margin:6px 0 0;font-size:var(--fs-xl)">A 队获胜</h2>' +
    '<div class="score"><b class="is-win num">2</b><span>:</span><b class="is-lose num">1</b></div>' +
    '<div style="text-align:center;font-size:var(--fs-sm);color:var(--ink-2)">A 队 2 : 1 B 队 · 赛制：三局两胜 · 先到 2 胜</div>' +
    '<div class="rounds">' +
      '<div class="round">第 1 局<b class="num">5 : 3</b></div>' +
      '<div class="round">第 2 局<b class="num">3 : 5</b></div>' +
      '<div class="round">第 3 局<b class="num">5 : 2</b></div></div>' +
    '<div class="chips" style="justify-content:center;margin-top:14px">' +
      tag('2v2 约战') + tag('地图 esf_cell_games_v4') + tag('[ESF-EVM]单挑房[2]') + tag('用时 14 分钟') + tag('房间 #7') +
    '</div></div>';
  const teams = '<div class="teams">' +
    '<div class="team is-win"><div class="team-head"><span>A 队</span><span>胜利</span></div>' +
      '<div class="team-row">' + avatar('🐉', 'is-sm') + '测试玩家' + combatChip('S') + '<span class="kd num">12 / 5</span></div>' +
      '<div class="team-row">' + avatar('🥋', 'is-sm') + 'yun' + combatChip('A') + '<span class="kd num">9 / 7</span></div></div>' +
    '<div class="team"><div class="team-head"><span>B 队</span><span>败</span></div>' +
      '<div class="team-row">' + avatar('🐒', 'is-sm') + '悟空' + combatChip('X') + '<span class="kd num">8 / 9</span></div>' +
      '<div class="team-row">' + avatar('', 'is-sm') + '克林' + combatChip('C') + '<span class="kd num">5 / 11</span></div></div></div>';
  return {
    dim: true,
    el: '<div class="sheet is-result" role="dialog" aria-modal="true" aria-label="约战战绩">' + band +
      '<div class="sheet-body">' + teams + '</div>' +
      '<div class="sheet-foot"><span class="note">战绩已回写平台 · 本场不计排位分</span>' +
      btn('知道了', 'btn--quiet', 'data-close') + btn('查看约战大厅', '', 'data-close') + btn('再来一局', 'btn--primary', 'data-close') +
      '</div></div>'
  };
};

/* ---- 确认弹窗：DialogHost.jsx 的真实结构（图标 + 标题 + 说明 + 取消/确认；无关闭 X、无脚注） ---- */
function dialogEl(o) {
  const danger = o.danger !== false; /* DialogHost 的 tone 默认就是 danger */
  return {
    dim: true,
    el: '<div class="sheet is-sm is-dialog" role="dialog" aria-modal="true">' +
      '<div class="sheet-head"><div class="dialog-head"><span class="dialog-icon is-' + (danger ? 'danger' : 'safe') + '">' +
      icon(danger ? 'alert' : 'shield', 15) + '</span><b>' + (o.title || '确认操作') + '</b></div></div>' +
      (o.desc ? '<div class="sheet-body"><p class="dialog-message">' + o.desc + '</p></div>' : '') +
      '<div class="sheet-foot">' + btn('取消', 'btn--quiet', 'data-close') +
      btn(o.ok || '确认', danger ? 'btn--danger' : 'btn--primary', 'data-close') + '</div></div>'
  };
}

OVERLAYS.confirm = function (o) {
  return dialogEl(o || {});
};

/* 建议补充项：现状 closeRoom 没有任何二次确认（ChallengePage.jsx:450 直接调接口 + toast「房间已关闭」）。
   文案只写可验证事实，不描述未实现的行为；设计文档里已标注为建议。 */
OVERLAYS.confirmClose = function () {
  return dialogEl({
    title: '关闭房间？',
    desc: '房间会被关闭，房间号失效，此操作不能撤销。',
    ok: '确认关闭',
    danger: true
  });
};

/* ---- 上传资源：Sheet + 已选文件区（AssetLibrary.jsx 的真实字段与顺序） ---- */
OVERLAYS.upload = function () {
  const body =
    '<div class="form-row"><label class="field-label">上传方式</label>' + segHtml(['文件', '文件夹', 'ZIP'], 0) + '</div>' +
    '<div class="form-grid"><div><label class="field-label">类型</label>' + selectHtml('地图') + '</div>' +
      '<div>' + field({ label: '名称', ph: '例如：猿影森林' }) + '</div></div>' +
    '<div class="form-grid"><div>' + field({ label: '版本', ph: '1.0.0' }) + '</div>' +
      '<div><label class="field-label">兼容整合包</label>' + selectHtml('通用') + '</div></div>' +
    '<div class="form-row">' + field({ label: '落地路径', ph: 'maps/ape_forestshadow.bsp（可留空）' }) + '</div>' +
    '<div class="form-row"><label class="field-label">已选文件<span class="picked-count num">0/8</span></label>' +
      '<div class="dropzone"><b>把文件拖到这里，或点下方「选择文件」</b>' +
      '<div class="picked-actions">' + btn(icon('folder', 14) + '选择文件', 'is-sm', '') + '</div></div></div>' +
    '<div class="form-row">' + field({ label: '说明（可选）', ph: '地图人数、模式与注意事项' }) + '</div>' +
    '<div class="form-row">' + field({ label: '标签', ph: '悟空, 超赛, 模型' }) +
      '<div class="hint">逗号分隔，最多 6 个</div></div>' +
    '<div class="form-row"><label class="field-label">封面（可选，支持 GIF / 动态 WebP）</label>' +
      '<div class="cover-picker"><span class="cover-empty">' + icon('image', 16) + '还没有封面</span>' +
      btn(icon('image', 14) + '选择封面', 'is-sm', '') + '</div></div>';
  return {
    dim: true,
    el: sheetEl('', headEl('', '上传资源', '作者提交后由管理员审核，通过后才会出现在资源库。'), body,
      '<span class="note"></span>' + btn('取消', 'btn--quiet', 'data-close') +
      btn(icon('folder', 15) + '选择文件并提交', 'btn--primary', 'data-close'), '关闭上传')
  };
};

/* ---- 版本记录：左列表 + 右详情（ReleasesModal.jsx；真实只有关闭 X，没有页脚） ---- */
OVERLAYS.releases = function () {
  const total = RELEASES.length;
  const oldest = RELEASES[total - 1].v;
  const latest = RELEASES[0].v;
  const list = RELEASES.map(function (r, i) {
    return '<div class="row release-item' + (i === 0 ? ' is-on' : '') + '">' +
      '<div class="main"><div class="title"><b class="num">v' + r.v + '</b>' +
      (r.v === APP_VERSION ? tag('当前', 'is-amber') : '') + '</div>' +
      '<div class="sub">' + r.date + '</div></div></div>';
  }).join('');
  const cur = RELEASES[0];
  const detail = '<div class="release-detail-head"><h3 class="num">v' + cur.v + '</h3><span>' + cur.date + '</span>' +
    (cur.v === APP_VERSION ? tag('当前版本', 'is-amber') : '') + '</div>' +
    (cur.summary ? '<p class="release-summary">' + cur.summary + '</p>' : '') +
    points(cur.items) +
    '<p class="release-note">版本记录随安装包一起发布；更早的改动只保留摘要。</p>';
  return {
    dim: true,
    el: '<div class="sheet is-lg" role="dialog" aria-modal="true" aria-label="版本记录">' +
      '<div class="sheet-head">' + headEl('CHANGELOG · 版本记录', '版本记录',
        '从 v' + oldest + ' 到 v' + latest + '，共 ' + total + ' 个版本，只保留每次更新真正改了什么。') +
      '<button type="button" class="sheet-close" data-close aria-label="关闭版本记录">' + icon('close', 16) + '</button></div>' +
      '<div class="sheet-body"><div class="release-grid">' +
        '<div class="release-side">' + searchHtml('搜索版本号或关键词') +
        '<div class="release-list">' + list + '</div></div>' +
        '<div class="release-detail">' + detail + '</div></div></div></div>'
  };
};

/* ---- 历史战绩（RankedPage.jsx 的 HistoryModal：3 项摘要 + 行列表，没有页脚） ---- */
OVERLAYS.history = function () {
  const wins = HISTORY.filter(function (h) { return h.win; }).length;
  const losses = HISTORY.length - wins;
  const rows = HISTORY.map(function (h) {
    return '<div class="row history-row" role="button" tabindex="0">' +
      '<span class="lead"><span class="pill ' + (h.win ? 'is-win' : 'is-lose') + '">' + (h.win ? '胜' : '负') + '</span></span>' +
      '<div class="main"><div class="title"><b>' + h.mode + ' 排位</b>' + tag(h.map) + (h.afk ? tag('AFK', 'is-bad') : '') + '</div>' +
      '<div class="sub">对手 <b>' + h.vs + '</b> · ' + h.dur + ' · ' + h.when + '</div></div>' +
      '<div class="tail"><span class="metric"><b class="num" style="color:' + (h.win ? 'var(--ok)' : 'var(--bad)') + '">' +
      h.delta + '</b><small>' + h.range + '</small></span>' + icon('chevronRight', 13) + '</div></div>';
  }).join('');
  const summary = '<div class="history-summary">' +
    '<span>近 ' + HISTORY.length + ' 场 <b>' + wins + ' 胜 ' + losses + ' 负</b></span>' +
    '<span>胜率 <b class="num">' + Math.round((wins / HISTORY.length) * 100) + '%</b></span>' +
    '<span>段位 <b style="color:' + TIER_COLOR[5] + '">鹤仙传人</b></span></div>';
  return {
    dim: true,
    el: sheetEl('', headEl('RANKED · HISTORY', '历史战绩', '最近 ' + HISTORY.length + ' 场 · 点任意一场查看结算'),
      summary + '<div class="history-list">' + rows + '</div>', '', '关闭历史战绩')
  };
};

/* ---- 成员卡：带锚点 pop，动作常驻（MemberSidebar.jsx:900-1080） ---- */
OVERLAYS.member = function () {
  return {
    dim: false,
    anchor: '[data-member="yun"]',
    el: '<div class="pop" role="dialog" aria-label="成员资料">' +
      '<button type="button" class="pop-close" data-close aria-label="关闭成员资料">' + icon('close', 13) + '</button>' +
      '<div style="display:flex;align-items:center;gap:10px">' + avatar('🥋', 'is-lg') +
        '<div><div style="font-size:var(--fs-md);font-weight:600;color:#FF5F6D">yun</div>' +
        '<div style="font-size:var(--fs-micro);color:var(--ink-3)">@yun</div></div>' +
        '<span class="spacer"></span>' + tag('在线', 'is-ok') + '</div>' +
      '<div class="chips" style="margin-top:10px">' + tag('管理员') + combatChip('A', '段位 ') + '</div>' +
      '<div class="sub" style="margin-top:10px;font-size:var(--fs-sm);color:var(--ink-2)">约战游戏中 · 2v2 · esf_cell_games_v4</div>' +
      '<div class="pop-stats"><div class="pop-stat"><b class="num">128</b><span>进场次数</span></div>' +
        '<div class="pop-stat"><b class="num">46 小时 12 分</b><span>累计时长</span></div></div>' +
      kvList([['最近登录', '刚刚'], ['加入时间', '2024/3/1'], ['所在位置', 'esf_cell_games_v4'], ['排位状态', '未在排位']]) +
      '<div class="notice is-ok" style="margin-top:10px">' + icon('server', 12) +
      '<b>[ESF-EVM]单挑房[2]</b>比赛中，可观战</div>' +
      '<div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">' +
        btn(icon('chat', 12) + '发私聊', 'is-sm btn--primary', 'data-nav="dm"') +
        btn(icon('eye', 12) + '观战', 'is-sm', '') + btn(icon('play', 12) + '加入', 'is-sm', '') +
        btn(icon('copy', 12) + '复制昵称', 'is-sm btn--quiet', '') +
        btn(icon('shield', 12) + '管理成员', 'is-sm btn--quiet', '') + '</div></div>'
  };
};

/* ---- 龙珠雷达：左轨底部入口的 pop（RadarBadge.jsx 的 7 个节点） ---- */
OVERLAYS.radar = function () {
  const ok = RADAR.filter(function (r) { return r[1]; }).length;
  const rows = RADAR.map(function (r) {
    return '<div style="display:flex;align-items:center;gap:8px;padding:5px 0;font-size:var(--fs-sm)">' +
      '<i class="dot" style="background:' + (r[1] ? 'var(--ok)' : 'var(--warn)') + '"></i>' +
      '<span>' + r[0] + '</span><span class="spacer"></span>' +
      '<span style="color:' + (r[1] ? 'var(--ok)' : 'var(--warn)') + '">' + (r[1] ? '正常' : '异常') + '</span></div>';
  }).join('');
  return {
    dim: false,
    anchor: '[data-rail="radar"]',
    side: 'left',
    el: '<div class="pop is-left" role="dialog" aria-label="龙珠雷达">' +
      '<div style="display:flex;align-items:baseline;gap:8px"><b style="font-size:var(--fs-md)">龙珠雷达</b>' +
      '<span class="spacer"></span><span class="num" style="font-size:var(--fs-sm);color:var(--ink-3)">' + ok + '/7 正常</span></div>' +
      '<div style="margin-top:10px">' + rows + '</div></div>'
  };
};

/* ---- 资源详情：Sheet（AssetLibrary 详情面板 + AssetDetailExtras 的文件页签） ---- */
OVERLAYS.asset = function () {
  const a = ASSETS[1];
  const files = [
    ['models/player/goku/goku.mdl', '1.2 MB'],
    ['models/player/goku/gokuT.mdl', '0.4 MB'],
    ['models/player/goku/goku.bmp', '1.5 MB'],
    ['models/player/goku/goku_a.bmp', '1.1 MB'],
    ['models/player/goku/hand_goku.bmp', '0.5 MB'],
    ['models/player/goku/goku_ref.mdl', '0.3 MB']
  ];
  const body =
    '<div class="asset-cover" style="height:150px;border-radius:var(--r-md);background:linear-gradient(140deg, hsl(' +
      a.hue + ' 55% 24%), #10141d 72%)">' + a.cover + '</div>' +
    '<div class="notice is-warn" style="margin:12px 0">' + icon('spark', 12) +
      '<span>本地是 v' + a.local + '，可更新到 v' + a.v + '</span></div>' +
    '<div class="sub" style="font-size:var(--fs-sm);color:var(--ink-2);margin-bottom:12px">作者还没有写说明，安装前可以先看看落地路径和文件大小。</div>' +
    '<div class="asset-rating-line">' + starsHtml(5, 5) +
      '<span class="num" style="font-size:var(--fs-sm)">' + a.rate.toFixed(1) + ' · ' + a.rateN + ' 人</span>' +
      '<span class="spacer"></span>' +
      '<button type="button" class="link" data-act="report">' + icon('alert', 11) + '举报</button></div>' +
    '<div class="chips" style="margin:10px 0">' +
      a.tags.map(function (t) { return '<span class="chip">#' + t + '</span>'; }).join('') + '</div>' +
    kvList([['落地路径', '<code>' + a.path + '</code>'], ['作者', a.by],
      ['文件 / 下载', a.files + ' 个 · ' + a.size + ' · ' + a.dl + ' 次'], ['兼容', a.pack], ['更新', a.updated]]) +
    '<p class="hint" style="margin:12px 0">整包会逐文件校验 sha256 后写入模组目录；原文件备份到 .esf-backup，失败自动回滚。</p>' +
    '<div class="asset-manage">' + btn('卸载这个资源', 'is-sm btn--quiet', '') +
      btn('发布新版本', 'is-sm btn--quiet', '') + btn('编辑说明', 'is-sm btn--quiet', '') +
      btn('下架', 'is-sm btn--quiet', '') + btn('删除资源', 'is-sm btn--danger', '') + '</div>' +
    '<div class="asset-tabs" role="tablist" aria-label="资源详情分区">' +
      '<button type="button" class="asset-tab is-on">文件 ' + a.files + '</button>' +
      '<button type="button" class="asset-tab">版本 1</button>' +
      '<button type="button" class="asset-tab">评论 ' + a.comments + '</button></div>' +
    '<div class="asset-file-list">' + files.map(function (f) {
      return '<div class="asset-file-row"><code>' + f[0] + '</code><span class="num">' + f[1] + '</span></div>';
    }).join('') + '<p class="hint">安装时逐文件校验 sha256，失败会自动回滚。</p></div>';
  return {
    dim: true,
    el: sheetEl('', headEl('资源详情', a.name, a.kind + ' · v' + a.v + ' · ' + a.size), body,
      '<span class="note"></span>' + btn(icon('refresh', 12) + '恢复安装前的原文件', 'btn--quiet', 'data-close') +
      btn('更新到 v' + a.v, 'btn--primary', 'data-close'))
  };
};

/* ---- 自动更新失败：审计里按钮行溢出的那个弹窗（Lobby.jsx:1499-1580）
   拍到的是 manualOnly 状态：管理员权限提示 + 手动下载完整包 + 稍后（重试自动更新只在非 manualOnly 时出现）。
   现状把提示段和按钮放在同一个 flex 行里，所以按钮被挤出弹窗；这里把提示段放回正文，按钮独占一行。 ---- */
OVERLAYS.update = function () {
  const body =
    '<div class="update-notes">' + RELEASES[0].items[0] + '</div>' +
    '<div class="version-lines"><span>当前版本 <b class="num">v' + APP_VERSION + '</b></span>' +
      '<span>最新版本 <b class="num">v' + APP_LATEST + '</b></span></div>' +
    '<p class="update-hint">当前安装在 Program Files，自动覆盖需要管理员权限。下载安装包后双击安装并允许管理员权限即可，' +
      '装到用户目录（如 D:\\Games\\ESF）以后就会恢复后台自动更新。</p>';
  return {
    dim: true,
    el: '<div class="sheet" role="dialog" aria-modal="true" aria-label="更新说明">' +
      '<div class="sheet-head">' + headEl(icon('spark', 12) + 'VERSION UPDATE', '自动更新没有完成',
        '可以重试自动更新，或手动下载完整安装包覆盖安装。') +
      '<button type="button" class="sheet-close" data-close aria-label="关闭更新说明">' + icon('close', 16) + '</button></div>' +
      '<div class="sheet-body">' + body + '</div>' +
      '<div class="sheet-foot is-col"><div class="update-actions">' +
        btn(icon('download', 15) + '手动下载完整包', 'btn--primary', 'data-close') +
        btn('稍后', 'btn--quiet', 'data-close') + '</div>' +
      '<div class="update-foot">手动下载只有在自动更新失败时才会提示</div></div></div>'
  };
};
