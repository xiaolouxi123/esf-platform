'use strict';

/* Local demo data only. No network calls, account reads or writes. */
const TIERS = [
  { key: 'villager', name: '村民', min: 0, color: '#A87945', aura: '青铜微光', desc: '微光初现，气若游丝。这是修行的起点。', badge: 'assets/01-villager.png' },
  { key: 'boxer', name: '拳王', min: 250, color: '#D59A45', aura: '金铜气旋', desc: '金铜气旋绕身，拳意初成。每一拳都更稳、更快、更有力。', badge: 'assets/02-martial-apprentice.png' },
  { key: 'warrior', name: '武者', min: 500, color: '#E65D28', aura: '赤焰气场', desc: '赤焰流转，锋芒初成。每一次出拳都带着热度。', badge: 'assets/03-warrior.png' },
  { key: 'turtle_disciple', name: '龟仙弟子', min: 750, color: '#36A9FF', aura: '蓝色气功', desc: '蓝色气功如潮涌动。从此刻起，才算真正踏上修行路。', badge: 'assets/05-turtle-disciple.png' },
  { key: 'turtle_successor', name: '龟仙传人', min: 1000, color: '#FF6333', aura: '烈焰强化', desc: '烈焰与气功交融，战斗直觉愈发敏锐。', badge: 'assets/06-turtle-successor.png' },
  { key: 'super_saiyan', name: '超级赛亚人', min: 1250, color: '#FFD54A', aura: '超赛金焰', desc: '金色气焰冲上云霄。极致的专注，化作超赛金焰。', badge: 'assets/07-super-saiyan.png' },
  { key: 'divine_realm', name: '神之境', min: 1500, color: '#B66CFF', aura: '紫色神气', desc: '紫气凝而不散，身心入定。神之境，只在一念之间。', badge: 'assets/08-divine-realm.png' },
  { key: 'kaioshin', name: '界王神', min: 1750, color: '#B9DFFF', aura: '苍白神辉', desc: '苍白神辉如天光垂落。沉静，却令人心生敬畏。', badge: 'assets/09-kaioshin.png' },
  { key: 'destroyer_god', name: '破坏神', min: 2000, color: '#F0C56B', aura: '破坏级光环', desc: '紫黑与金辉交织，抵达天梯之巅。2000 分起，五颗星常亮；新的境界，没有终点。', badge: 'assets/10-destroyer.png' }
];

const BASE_SCORE = 870;
const BASE_WINS = 2;
const BASE_LOSSES = 7;
const PLAYERS = [
  { name: '悟空', score: 1125, winrate: 72 },
  { name: 'yun', score: 1050, winrate: 66 },
  { name: '克林', score: 970, winrate: 54 },
  { name: '测试玩家', score: 870, winrate: 22, you: true },
  { name: '悟饭', score: 720, winrate: 49 },
  { name: '比克', score: 680, winrate: 44 },
  { name: '天津饭', score: 610, winrate: 38 },
  { name: '饺子', score: 545, winrate: 30 }
];
const BASE_HISTORY = [
  { win: true, mode: '1v1', opp: '悟空', when: '今天 03:42', duration: '4:32', before: 845, after: 870, delta: 25 },
  { win: false, mode: '1v1', opp: 'yun', when: '今天 03:10', duration: '5:18', before: 865, after: 845, delta: -20 },
  { win: true, mode: '1v1', opp: '克林', when: '昨天 23:15', duration: '4:51', before: 840, after: 865, delta: 25 },
  { win: false, mode: '1v1', opp: '悟饭', when: '昨天 22:47', duration: '6:02', before: 860, after: 840, delta: -20 },
  { win: false, mode: '1v1', opp: '比克', when: '昨天 21:31', duration: '5:04', before: 880, after: 860, delta: -20 }
];

function baseHistory() { return BASE_HISTORY.map(function (h) { return Object.assign({}, h); }); }
function byId(id) { return document.getElementById(id); }
function fmt(n) { return Number(n).toLocaleString('en-US'); }
function tierIndexFor(score) {
  let idx = 0;
  for (let i = 0; i < TIERS.length; i++) { if (score >= TIERS[i].min) idx = i; else break; }
  return idx;
}
function ladderFor(score) {
  const idx = tierIndexFor(score);
  const t = TIERS[idx];
  const next = TIERS[idx + 1] || null;
  const progress = Math.max(0, score - t.min);
  let full = 5;
  let partial = 0;
  if (next) {
    full = Math.min(5, Math.floor(progress / 50));
    partial = full >= 5 ? 0 : (progress - full * 50) / 50;
  }
  return { idx: idx, t: t, next: next, top: !next, progress: progress, diff: next ? Math.max(0, next.min - score) : 0, full: full, partial: partial };
}
function starFills(l) {
  const arr = [];
  for (let i = 0; i < 5; i++) {
    if (l.top || i < l.full) arr.push(100);
    else if (i === l.full && l.partial > 0) arr.push(Math.round(l.partial * 100));
    else arr.push(0);
  }
  return arr;
}
function starsAria(l) {
  if (l.top) return '最高段位，五颗星常亮';
  let text = l.full + ' 颗整星';
  if (l.partial > 0) text += '，第 ' + (l.full + 1) + ' 颗星点亮 ' + Math.round(l.partial * 100) + '%';
  return text;
}
function starsSpans(fills) {
  return fills.map(function (f) { return '<span class="star" style="--fill:' + f + '%" aria-hidden="true">★</span>'; }).join('');
}
function stateWinRate() {
  const total = state.wins + state.losses;
  return total ? Math.round(state.wins / total * 100) : 0;
}
function rankedPlayers() {
  return PLAYERS.map(function (p) {
    return { name: p.name, score: p.you ? state.score : p.score, winrate: p.you ? stateWinRate() : p.winrate, you: !!p.you };
  }).sort(function (a, b) { return b.score - a.score; });
}
function yourRank() { return rankedPlayers().findIndex(function (p) { return p.you; }) + 1; }

const state = {
  score: BASE_SCORE, mode: '1v1', wins: BASE_WINS, losses: BASE_LOSSES, history: baseHistory(),
  info: null, codexIndex: null, prevFocus: null, rankupReturnFocus: null, rankupTimers: [], toastTimer: 0
};

function renderMeta() {
  const l = ladderFor(state.score);
  const card = byId('currentCard');
  card.style.setProperty('--tier-color', l.t.color);
  card.setAttribute('aria-label', '当前段位 ' + l.t.name + '，' + fmt(state.score) + ' 分。点击查看九段奖章图鉴');
  byId('currentBadgeImg').src = l.t.badge;
  byId('currentBadgeImg').alt = l.t.name + ' 段位徽章';
  byId('currentBadgeEcho').src = l.t.badge;
  byId('currentName').textContent = l.t.name;
  byId('currentScore').textContent = fmt(state.score);
  byId('currentStars').innerHTML = starsSpans(starFills(l));
  byId('currentStars').setAttribute('role', 'img');
  byId('currentStars').setAttribute('aria-label', starsAria(l));
  byId('currentMeterFill').style.width = (l.top ? 100 : Math.min(100, l.progress / 250 * 100)).toFixed(1) + '%';
  byId('currentProgress').textContent = l.top ? '已达最高段位 · 2000 分后积分继续记录' : '段内进度 ' + l.progress + ' / 250 · 距 ' + l.next.name + ' 还差 ' + fmt(l.diff) + ' 分';
  byId('heroMeta').innerHTML = '<span class="meta-pill">1v1 / 2v2</span><span class="meta-pill">平台第 ' + yourRank() + ' 名</span>';
  document.querySelector('.hero').style.setProperty('--tier-color', l.t.color);
}

function sparkMarkup() {
  let html = '';
  for (let i = 0; i < 18; i++) {
    const angle = (i * 20 + 10) * Math.PI / 180;
    const radius = 32 + (i * 7) % 11;
    const x = 50 + Math.cos(angle) * radius;
    const y = 50 + Math.sin(angle) * radius * 0.92;
    const dx = Math.cos(angle) * (4 + (i % 3) * 2);
    const dy = -24 - (i % 5) * 4;
    const dur = (2.4 + (i % 5) * 0.3).toFixed(2);
    const delay = (-(i * 0.43)).toFixed(2);
    const size = (2 + (i % 3) * 0.7).toFixed(1);
    html += '<i style="--sx:' + x.toFixed(1) + '%;--sy:' + y.toFixed(1) + '%;--sdx:' + dx.toFixed(1) + 'px;--sdy:' + dy + 'px;--sd:' + dur + 's;--sdelay:' + delay + 's;--ss:' + size + 'px"></i>';
  }
  return html;
}

function renderStats() {
  const l = ladderFor(state.score);
  const five = state.history.slice(0, 5);
  const w = five.filter(function (h) { return h.win; }).length;
  const lost = five.length - w;
  const net = five.reduce(function (sum, h) { return sum + h.delta; }, 0);
  byId('statScore').textContent = fmt(state.score);
  byId('statScoreSub').textContent = l.top ? '已达最高段位' : '当前排位积分';
  byId('statWl').textContent = state.wins + ' : ' + state.losses;
  byId('statWlSub').textContent = '近 5 场 ' + w + ' 胜 ' + lost + ' 负';
  byId('statWinrate').textContent = stateWinRate();
  byId('sumLast5').textContent = w + ' 胜 ' + lost + ' 负';
  const netEl = byId('sumNet');
  netEl.textContent = (net > 0 ? '+' : '') + net;
  netEl.classList.toggle('is-pos', net > 0);
  netEl.classList.toggle('is-neg', net < 0);
  const tierEl = byId('sumTier');
  tierEl.textContent = l.t.name + ' · ' + fmt(state.score) + ' 分';
  tierEl.style.color = l.t.color;
}

function historyRowHtml(h) {
  const kind = h.win ? 'win' : 'loss';
  const result = h.win ? '胜' : '负';
  const delta = (h.delta > 0 ? '+' : '') + h.delta;
  return '<li class="history-item">'
    + '<span class="h-result ' + kind + '">' + result + '</span>'
    + '<div class="h-main"><div class="h-line"><b>' + h.mode + ' 排位</b><span class="h-tag">' + (h.mode === '2v2' ? '双人' : '单排') + '</span><span class="h-opp">对手 ' + h.opp + '</span></div>'
    + '<div class="h-sub"><span>' + h.when + '</span><span>对局 ' + h.duration + '</span></div></div>'
    + '<div class="h-score"><b class="h-delta ' + kind + '">' + delta + '</b><span class="h-before">' + fmt(h.before) + ' → ' + fmt(h.after) + '</span></div>'
    + '</li>';
}
function renderHistory() { byId('historyList').innerHTML = state.history.slice(0, 5).map(historyRowHtml).join(''); }

function boardRowHtml(p, i) {
  const t = ladderFor(p.score).t;
  return '<li class="board-row' + (p.you ? ' is-you' : '') + '" style="--tier-color:' + t.color + '">'
    + '<span class="board-rank">' + (i + 1) + '</span>'
    + '<span class="board-player"><img src="' + t.badge + '" alt="" draggable="false" /><span class="bname">' + p.name + (p.you ? '<span class="you-tag">你</span>' : '') + '</span></span>'
    + '<span class="b-tier">' + t.name + '</span><span class="b-score">' + fmt(p.score) + '</span><span class="b-winrate">' + p.winrate + '%</span>'
    + '</li>';
}
function renderBoard() {
  const sorted = rankedPlayers();
  byId('boardList').innerHTML = sorted.slice(0, 4).map(boardRowHtml).join('');
  const pos = sorted.findIndex(function (p) { return p.you; }) + 1;
  byId('boardMe').innerHTML = '<b>你的位置</b>第 ' + pos + ' 名 · ' + fmt(state.score) + ' 分';
}
function renderMode() {
  Array.prototype.slice.call(document.querySelectorAll('.mode-btn')).forEach(function (b) {
    const on = b.dataset.mode === state.mode;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}
function renderAll() { renderMeta(); renderStats(); renderHistory(); renderBoard(); renderMode(); }

function syncScrollLock() {
  document.body.style.overflow = (!byId('infoBackdrop').hidden || !byId('rankupBackdrop').hidden) ? 'hidden' : '';
}
function dismissToast() { clearTimeout(state.toastTimer); byId('toast').hidden = true; }
function showToast(text) {
  const el = byId('toast');
  dismissToast();
  el.textContent = text; el.hidden = false;
  state.toastTimer = setTimeout(function () { el.hidden = true; }, 2400);
}

function codexSheetHTML(selected) {
  const current = ladderFor(state.score);
  const idx = Math.max(0, Math.min(TIERS.length - 1, typeof selected === 'number' ? selected : current.idx));
  const t = TIERS[idx];
  const isCurrent = idx === current.idx;
  const isPrev = idx < current.idx;
  let fills, aria, topLine, rightLabel, barPct, note;
  if (isCurrent) {
    fills = starFills(current); aria = starsAria(current);
    topLine = current.top ? '最高段位 · 2000 分+' : '段内进度 ' + current.progress + ' / 250';
    rightLabel = current.top ? '五颗星常亮' : current.full + ' / 5 星';
    barPct = current.top ? 100 : Math.min(100, current.progress / 250 * 100);
    note = current.top ? '已达最高段位。2000 分后积分继续记录，五颗星保持常亮。' : '再得 ' + fmt(current.diff) + ' 分，晋升「' + current.next.name + '」。';
  } else if (isPrev) {
    fills = [100, 100, 100, 100, 100]; aria = '五颗星，已越过';
    topLine = '已达到此段位门槛'; rightLabel = '已越过'; barPct = 100;
    note = '该段位门槛为 ' + fmt(t.min) + ' 分。当前积分 ' + fmt(state.score) + ' 分，位于第 ' + (current.idx + 1) + ' 段「' + current.t.name + '」。';
  } else {
    fills = [0, 0, 0, 0, 0]; aria = '五颗星，尚未点亮';
    topLine = '尚未到达'; rightLabel = '还差 ' + fmt(t.min - state.score) + ' 分'; barPct = 0;
    note = idx === TIERS.length - 1 ? '达到 2000 分（最高段位）后进入「破坏神」。五颗星常亮，积分继续记录。' : '达到 ' + fmt(t.min) + ' 分后进入「' + t.name + '」。';
  }
  const status = isCurrent ? '当前段位' : (isPrev ? '已越过' : '尚未到达');
  const statusCls = isCurrent ? 'is-current' : (isPrev ? 'is-prev' : 'is-next');
  const nodes = TIERS.map(function (x, i) {
    const cur = i === current.idx;
    const range = i === TIERS.length - 1 ? fmt(x.min) + ' 分+' : fmt(x.min) + ' 分';
    return '<button type="button" class="codex-node' + (i === idx ? ' is-selected' : '') + (cur ? ' is-current' : '') + '" data-codex-tier="' + i + '" style="--tier-color:' + x.color + '" aria-pressed="' + (i === idx ? 'true' : 'false') + '" aria-label="第 ' + (i + 1) + ' 段，' + x.name + '，' + range + '起' + (cur ? '，当前段位' : '') + '">'
      + '<span class="codex-node-art"><img src="' + x.badge + '" alt="" draggable="false" /></span>'
      + '<span class="codex-node-name">' + x.name + '</span>'
      + '<span class="codex-node-min">' + range + '</span>'
      + (cur ? '<span class="codex-node-now">当前</span>' : '')
      + '</button>';
  }).join('');
  const prev = TIERS[idx - 1] || null;
  const next = TIERS[idx + 1] || null;
  const path = '<div class="codex-path" aria-label="相邻奖章">'
    + '<span class="codex-path-label">奖章顺序</span>'
    + (prev ? '<span class="codex-path-item"><img src="' + prev.badge + '" alt="" draggable="false" /><small>上一枚</small><b>' + prev.name + '</b></span>' : '<span class="codex-path-item is-edge"><small>上一枚</small><b>天梯起点</b></span>')
    + '<span class="codex-path-arrow" aria-hidden="true">→</span>'
    + '<span class="codex-path-item is-here"><img src="' + t.badge + '" alt="" draggable="false" /><small>本枚</small><b>' + t.name + '</b></span>'
    + '<span class="codex-path-arrow" aria-hidden="true">→</span>'
    + (next ? '<span class="codex-path-item"><img src="' + next.badge + '" alt="" draggable="false" /><small>下一枚</small><b>' + next.name + '</b></span>' : '<span class="codex-path-item is-edge"><small>下一枚</small><b>天梯之巅</b></span>')
    + '</div>';
  return '<button type="button" class="modal-close" data-close aria-label="关闭九段奖章图鉴">×</button>'
    + '<div class="codex-head"><div><p class="sheet-kicker">MEDAL CODEX · 赛季排行奖章</p><h2 id="infoTitle">九段天梯奖章</h2>'
    + '<p class="codex-intro">每 50 分点亮一颗星，每 250 分晋升一枚奖章。点击任意奖章，查看它的气焰与晋升条件。</p></div>'
    + '<span class="codex-count">当前 · 第 ' + (current.idx + 1) + ' / ' + TIERS.length + ' 段</span></div>'
    + '<ol class="codex-gallery" aria-label="九段天梯奖章">' + nodes + '</ol>'
    + '<section class="codex-detail" style="--tier-color:' + t.color + '" aria-live="polite">'
    + '<div class="codex-art medal-live" aria-hidden="true">'
    + '<span class="aura-rays"></span><span class="aura-halo"></span><span class="aura-wisp aura-wisp--a"></span><span class="aura-wisp aura-wisp--b"></span>'
    + '<img class="aura-echo" src="' + t.badge + '" alt="" draggable="false" /><img class="aura-core" src="' + t.badge + '" alt="" draggable="false" />'
    + '<span class="aura-orbit aura-orbit--a"></span><span class="aura-orbit aura-orbit--b"></span>'
    + '<span class="aura-sparks">' + sparkMarkup() + '</span></div>'
    + '<div class="codex-copy"><div class="codex-tags"><span class="detail-order">第 ' + String(idx + 1).padStart(2, '0') + ' / ' + String(TIERS.length).padStart(2, '0') + ' 段</span><span class="codex-status ' + statusCls + '">' + status + '</span></div>'
    + '<h3 id="codexName">' + t.name + '</h3>'
    + '<p class="detail-lead">' + t.aura + '<span>·</span>' + (idx === TIERS.length - 1 ? fmt(t.min) + ' 分+' : fmt(t.min) + ' 分起') + '</p>'
    + '<p class="detail-desc">' + t.desc + '</p>'
    + '<div class="detail-progress"><div class="detail-progress-top"><span>' + topLine + '</span><strong>' + rightLabel + '</strong></div>'
    + '<div class="detail-bar" role="presentation"><i style="width:' + barPct.toFixed(1) + '%"></i></div><p>' + note + '</p></div>'
    + '<span class="stars stars--lg" role="img" aria-label="' + aria + '">' + starsSpans(fills) + '</span></div>'
    + path + '</section>'
    + '<div class="codex-foot"><p class="detail-note">阶段规则：每 50 分点亮一颗星，每 250 分晋升一枚奖章；破坏神为最高段位，2000 分起且五颗星常亮。此页为视觉样机，不读取也不修改正式排位数据。</p>'
    + '<div class="sheet-actions"><button type="button" class="btn-quiet" data-close>收起图鉴</button></div></div>';
}

function historySheetHTML() {
  const rows = state.history.map(function (h) {
    const kind = h.win ? 'win' : 'loss';
    const delta = (h.delta > 0 ? '+' : '') + h.delta;
    return '<tr><td class="' + kind + '">' + (h.win ? '胜' : '负') + '</td><td>' + h.mode + ' 排位</td><td>' + h.opp + '</td><td>' + h.duration + '</td><td>' + h.when + '</td><td class="' + kind + '">' + delta + '</td><td class="bold">' + fmt(h.before) + ' → ' + fmt(h.after) + '</td></tr>';
  }).join('');
  return '<button type="button" class="modal-close" data-close aria-label="关闭历史战绩">×</button>'
    + '<p class="sheet-kicker">SEASON 01 · 排位记录</p><h2 id="infoTitle">历史战绩</h2>'
    + '<p class="sheet-intro">记录最近每一场的积分变化。样机中模拟胜负会同步写入本地示例列表。</p>'
    + '<table class="record-table"><thead><tr><th>结果</th><th>模式</th><th>对手</th><th>时长</th><th>时间</th><th>积分变化</th><th>分数</th></tr></thead><tbody>' + rows + '</tbody></table>'
    + '<p class="sheet-footnote">规则：胜利 +25 / 失败 −20 / 平局 0，最低 0 分。</p>'
    + '<div class="sheet-actions"><button type="button" class="btn-primary" data-close>关闭</button></div>';
}

function boardSheetHTML() {
  const sorted = rankedPlayers();
  const rows = sorted.map(boardRowHtml).join('');
  const pos = sorted.findIndex(function (p) { return p.you; }) + 1;
  return '<button type="button" class="modal-close" data-close aria-label="关闭排行榜">×</button>'
    + '<p class="sheet-kicker">LEADERBOARD · 赛季排行</p><h2 id="infoTitle">天梯排行榜</h2>'
    + '<p class="sheet-intro">TOP 8 示例榜单，段位徽章与段位名随积分实时对应。当前你的位置：第 ' + pos + ' 名 · ' + fmt(state.score) + ' 分。</p>'
    + '<div class="board-head" aria-hidden="true"><span>#</span><span>玩家</span><span>段位</span><span>积分</span><span>胜率</span></div>'
    + '<ol class="board-list board-list--full">' + rows + '</ol>'
    + '<p class="sheet-footnote">榜单与玩家名称均为样机示例，不代表正式服排名。</p>'
    + '<div class="sheet-actions"><button type="button" class="btn-primary" data-close>关闭</button></div>';
}

function openInfo(kind, opts) {
  opts = opts || {};
  dismissToast();
  state.prevFocus = document.activeElement;
  state.info = kind;
  let html = '';
  if (kind === 'codex') {
    state.codexIndex = typeof opts.tier === 'number' ? opts.tier : ladderFor(state.score).idx;
    html = codexSheetHTML(state.codexIndex);
  } else if (kind === 'history') html = historySheetHTML();
  else html = boardSheetHTML();
  byId('infoSheet').classList.toggle('sheet--codex', kind === 'codex');
  byId('infoSheet').innerHTML = html;
  byId('infoBackdrop').hidden = false;
  syncScrollLock();
  setTimeout(function () { const btn = byId('infoSheet').querySelector('.modal-close'); if (btn) btn.focus(); }, 0);
}
function selectCodexTier(idx) {
  if (state.info !== 'codex') return;
  const next = Math.max(0, Math.min(TIERS.length - 1, idx));
  state.codexIndex = next;
  byId('infoSheet').innerHTML = codexSheetHTML(next);
  byId('infoSheet').scrollTop = 0;
  const picked = byId('infoSheet').querySelector('.codex-node[data-codex-tier="' + next + '"]');
  if (picked) picked.focus();
}
function closeInfo() {
  if (byId('infoBackdrop').hidden) return;
  byId('infoBackdrop').hidden = true;
  byId('infoSheet').classList.remove('sheet--codex');
  byId('infoSheet').innerHTML = '';
  state.info = null;
  state.codexIndex = null;
  syncScrollLock();
  if (state.prevFocus && typeof state.prevFocus.focus === 'function') state.prevFocus.focus();
}

function clearRankupTimers() { state.rankupTimers.forEach(clearTimeout); state.rankupTimers = []; }
function settleRankup() {
  if (byId('rankupBackdrop').hidden) return;
  clearRankupTimers();
  byId('rankupBackdrop').classList.add('is-settled');
  Array.prototype.slice.call(byId('rankupSteps').children).forEach(function (li) { li.classList.add('is-on'); });
}
function openRankup(fromIndex, newScore) {
  if (state.info) closeInfo();
  dismissToast();
  clearRankupTimers();
  const from = TIERS[fromIndex];
  const to = ladderFor(newScore);
  state.rankupReturnFocus = document.activeElement;
  const backdrop = byId('rankupBackdrop');
  backdrop.style.setProperty('--tier-color', to.t.color);
  backdrop.classList.remove('is-settled');
  byId('rankupSub').textContent = '从「' + from.name + '」晋升至「' + to.t.name + '」';
  byId('rankupOld').src = from.badge; byId('rankupOld').alt = from.name + ' 徽章';
  byId('rankupNew').src = to.t.badge; byId('rankupNew').alt = to.t.name + ' 徽章';
  byId('rankupScore').textContent = fmt(newScore);
  byId('rankupNote').textContent = to.top ? '已达最高段位。五颗星保持常亮，新的修行仍会继续。' : '当前 ' + to.t.name + ' · 段内进度 ' + to.progress + ' / 250 · 距 ' + to.next.name + ' 还差 ' + fmt(to.diff) + ' 分';
  Array.prototype.slice.call(byId('rankupSteps').children).forEach(function (li) { li.classList.remove('is-on'); });
  byId('infoBackdrop').hidden = true;
  backdrop.hidden = false;
  syncScrollLock();
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) { settleRankup(); return; }
  [220, 680, 1180, 1700].forEach(function (ms, idx) {
    state.rankupTimers.push(setTimeout(function () { if (!backdrop.hidden) byId('rankupSteps').children[idx].classList.add('is-on'); }, ms));
  });
  state.rankupTimers.push(setTimeout(function () { if (!backdrop.hidden) settleRankup(); }, 2600));
  state.rankupTimers.push(setTimeout(function () { if (!backdrop.hidden) byId('rankupConfirm').focus(); }, 80));
}
function closeRankup() {
  clearRankupTimers();
  const backdrop = byId('rankupBackdrop');
  if (backdrop.hidden) return;
  backdrop.hidden = true;
  backdrop.classList.remove('is-settled');
  syncScrollLock();
  if (state.rankupReturnFocus && typeof state.rankupReturnFocus.focus === 'function') state.rankupReturnFocus.focus();
}

function applyResult(win, demo) {
  const before = state.score;
  const nominal = win ? 25 : -20;
  const after = Math.max(0, before + nominal);
  const delta = after - before;
  state.score = after;
  if (win) state.wins += 1; else state.losses += 1;
  state.history.unshift({
    win: win, mode: state.mode, opp: win ? (state.mode === '2v2' ? '悟空 / yun' : '克林') : (state.mode === '2v2' ? '悟饭 / 比克' : 'yun'),
    when: demo ? '演示' : '刚刚', duration: win ? '4:' + (32 + (state.history.length % 20)) : '5:' + (10 + (state.history.length % 20)),
    before: before, after: after, delta: delta
  });
  return delta;
}
function resetDemoSilent() { state.score = BASE_SCORE; state.mode = '1v1'; state.wins = BASE_WINS; state.losses = BASE_LOSSES; state.history = baseHistory(); }
function resetDemo() {
  clearRankupTimers(); byId('rankupBackdrop').hidden = true; byId('rankupBackdrop').classList.remove('is-settled');
  byId('infoBackdrop').hidden = true; byId('infoSheet').classList.remove('sheet--codex'); byId('infoSheet').innerHTML = ''; state.info = null; state.codexIndex = null;
  resetDemoSilent(); renderAll(); syncScrollLock(); showToast('已重置为 870 分示例');
}
function simulate(win) {
  const beforeIdx = ladderFor(state.score).idx;
  const delta = applyResult(win, false);
  renderAll();
  const after = ladderFor(state.score);
  if (after.idx > beforeIdx) { openRankup(beforeIdx, state.score); return; }
  if (delta === 0) showToast('已达最低积分 0 · 本次不计分');
  else showToast((win ? '模拟胜利 +' : '模拟失败 ') + delta + ' · 当前 ' + fmt(state.score) + ' 分');
}
function promoteDemo() {
  if (state.info) closeInfo();
  if (ladderFor(state.score).top) {
    resetDemoSilent(); renderAll();
    showToast('已是最高段位 · 已重置为 870 分，再点「晋级演示」即可查看晋升');
    return;
  }
  const startIdx = ladderFor(state.score).idx;
  let guard = 0;
  while (guard < 30 && ladderFor(state.score).idx === startIdx) { applyResult(true, true); guard += 1; }
  renderAll();
  if (ladderFor(state.score).idx > startIdx) openRankup(startIdx, state.score);
}

document.addEventListener('click', function (ev) {
  const actionBtn = ev.target.closest('[data-action]');
  if (actionBtn) {
    const action = actionBtn.dataset.action;
    if (action === 'win') simulate(true);
    else if (action === 'lose') simulate(false);
    else if (action === 'promote') promoteDemo();
    else if (action === 'reset') resetDemo();
    return;
  }
  if (ev.target.closest('#currentCard')) { openInfo('codex', { tier: ladderFor(state.score).idx }); return; }
  if (ev.target.closest('#historyBtn')) { openInfo('history'); return; }
  if (ev.target.closest('#boardBtn')) { openInfo('board'); return; }
  const modeBtn = ev.target.closest('.mode-btn');
  if (modeBtn) {
    if (state.mode !== modeBtn.dataset.mode) { state.mode = modeBtn.dataset.mode; renderMode(); showToast('已切换至 ' + state.mode + ' 模式 · 样机仅演示视觉状态'); }
    return;
  }
  if (ev.target.closest('#matchBtn')) { showToast('视觉样机：已触发「开始匹配」按钮，不会连接真实服务'); return; }
  if (ev.target.closest('#rankupSkip')) { settleRankup(); return; }
  if (ev.target.closest('#rankupConfirm') || ev.target.closest('#rankupClose')) { closeRankup(); return; }
});
byId('infoSheet').addEventListener('click', function (ev) {
  const picked = ev.target.closest('[data-codex-tier]');
  if (picked) { selectCodexTier(Number(picked.dataset.codexTier)); return; }
  if (ev.target.closest('[data-close]')) closeInfo();
});
byId('infoBackdrop').addEventListener('click', function (ev) { if (ev.target === byId('infoBackdrop')) closeInfo(); });
byId('rankupBackdrop').addEventListener('click', function (ev) {
  if (ev.target !== byId('rankupBackdrop')) return;
  if (byId('rankupBackdrop').classList.contains('is-settled')) closeRankup(); else settleRankup();
});
document.addEventListener('keydown', function (ev) {
  if (state.info === 'codex' && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) {
    ev.preventDefault();
    const at = state.codexIndex == null ? ladderFor(state.score).idx : state.codexIndex;
    selectCodexTier(at + (ev.key === 'ArrowRight' ? 1 : -1));
    return;
  }
  if (ev.key !== 'Escape') return;
  if (!byId('infoBackdrop').hidden) { closeInfo(); return; }
  if (!byId('rankupBackdrop').hidden) {
    if (byId('rankupBackdrop').classList.contains('is-settled')) closeRankup(); else settleRankup();
  }
});

byId('heroSparks').innerHTML = sparkMarkup();
renderAll();
