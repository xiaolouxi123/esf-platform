/* 页面级小部件：页头、区块、行、开关、字段、资源卡、要点列表 */
function pageHead(o) {
  return '<div class="page-head' + (o.compact ? ' is-compact' : '') + '">' +
    '<div><div class="kicker">' + o.kicker + '</div><h1>' + o.title + '</h1>' +
    (o.desc ? '<p>' + o.desc + '</p>' : '') + '</div>' +
    (o.actions ? '<div class="actions">' + o.actions + '</div>' : '') + '</div>';
}

function section(o) {
  const head = o.head === false ? '' :
    '<div class="section-head"><h2>' + o.title + '</h2>' +
    (o.note ? '<span>' + o.note + '</span>' : '') +
    (o.more ? '<button type="button" class="more"' + (o.moreAttr ? ' ' + o.moreAttr : '') + '>' + o.more + '</button>' : '') +
    '</div>';
  return '<section class="section">' + head + o.body + '</section>';
}

function rowItem(o) {
  return '<div class="row' + (o.cls ? ' ' + o.cls : '') + '"' + (o.attr ? ' ' + o.attr : '') + '>' +
    (o.lead ? '<span class="lead">' + o.lead + '</span>' : '') +
    '<div class="main"><div class="title">' + (o.title || '') + '</div>' +
    (o.sub ? '<div class="sub">' + o.sub + '</div>' : '') + '</div>' +
    (o.tail ? '<div class="tail">' + o.tail + '</div>' : '') + '</div>';
}

function switchHtml(on, label) {
  return '<span class="switch' + (on ? ' is-on' : '') + '" role="switch" aria-checked="' + (on ? 'true' : 'false') +
    '" aria-label="' + (label || '') + '"><i></i></span>';
}

function checkHtml(on, label) {
  return '<span class="check' + (on ? ' is-on' : '') + '"><i>' + (on ? icon('check', 12) : '') + '</i>' + label + '</span>';
}

function field(o) {
  return (o.label ? '<label class="field-label">' + o.label + '</label>' : '') +
    '<input class="field" type="' + (o.type || 'text') + '"' +
    (o.value ? ' value="' + o.value + '"' : '') +
    (o.ph ? ' placeholder="' + o.ph + '"' : '') + '>';
}

function assetCard(a, active) {
  return '<div class="asset' + (active ? ' is-active' : '') + '" data-asset="' + a.cover + '" role="button" tabindex="0" data-overlay="asset"' +
    (active ? ' data-tour="asset-first"' : '') + '>' +
    '<div class="asset-cover" style="background:linear-gradient(140deg, hsl(' + a.hue + ' 55% 24%), #10141d 72%)">' +
    a.cover + '</div>' +
    '<div class="asset-body"><b>' + a.name + '</b><span>' + a.kind + ' · v' + a.v + ' · ' + a.size +
    ' · ' + a.dl + ' 次下载</span></div></div>';
}

/* 文字型统计：值不是数字时用小一号，避免「等待中」被当成大数字 */
function statText(text, label) {
  return '<div class="stat"><b class="is-text">' + text + '</b><span>' + label + '</span></div>';
}

function bullets(items) {
  return '<div class="bullets">' + items.map(function (t) {
    return '<span><i></i>' + t + '</span>';
  }).join('') + '</div>';
}

/* 键值表、搜索框、分段、图标按钮、星级、聊天气泡 */
function kvList(pairs) {
  return '<dl class="kv">' + pairs.map(function (x) {
    return '<dt>' + x[0] + '</dt><dd>' + x[1] + '</dd>';
  }).join('') + '</dl>';
}

function searchHtml(ph) {
  return '<span class="search">' + icon('search', 14) + ph + '</span>';
}

function segHtml(items, onIndex) {
  return '<span class="seg">' + items.map(function (t, i) {
    return '<button type="button" class="' + (i === onIndex ? 'is-on' : '') + '">' + t + '</button>';
  }).join('') + '</span>';
}

function chipsHtml(items, onIndex) {
  return '<span class="chips">' + items.map(function (t, i) {
    return '<button type="button" class="chip' + (i === onIndex ? ' is-on' : '') + '">' + t + '</button>';
  }).join('') + '</span>';
}

function iconBtn(name, label, on, attrs) {
  return '<button type="button" class="icon-btn' + (on ? ' is-on' : '') + '" aria-label="' + label +
    '" title="' + label + '"' + (attrs ? ' ' + attrs : '') + '>' +
    icon(on && name === 'star' ? 'starFill' : name, 15) + '</button>';
}

function starsHtml(n, max) {
  let out = '<span class="stars" aria-label="' + n + '/' + max + ' 星">';
  for (let i = 0; i < max; i += 1) out += icon(i < n ? 'starFill' : 'star', 14);
  return out + '</span>';
}

/* 消息行：非自己的消息常驻「举报」（现状是 hover 才出现） */
function chatMsg(m) {
  return '<div class="msg' + (m.mine ? ' is-mine' : '') + '">' + avatar(m.a, 'is-sm') +
    '<div><div class="msg-meta">' + m.who + (m.title ? ' · ' + m.title : '') + ' · ' + m.when +
    (m.mine ? '' : '<button type="button" class="link msg-report" data-act="report" title="举报这条消息">举报</button>') +
    '</div><div class="bubble">' + m.body + '</div>' +
    (m.receipt ? '<div class="receipt">' + m.receipt + '</div>' : '') + '</div></div>';
}
