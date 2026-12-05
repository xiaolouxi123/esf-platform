/* 设计对照查看器：左侧页面清单，中间骨架稿/设计稿，下方该页对应的现有组件与 02 的改动点。
   数据来自 map.js（由 design/2026-12-redesign/viewer/build-map.cjs 生成），不联网、不依赖后端。 */
(function () {
  'use strict';

  var MAP = window.__DESIGN_MAP || { sets: {}, shots: [] };
  var SET_ORDER = ['wire', 'design', 'full', 'tour', 'narrow'];
  var setKeys = SET_ORDER.filter(function (k) { return MAP.sets && MAP.sets[k]; });
  var state = { set: setKeys[0] || 'wire', index: 0, zoom: false };

  var el = function (id) { return document.getElementById(id); };
  var setsEl = el('sets');
  var listEl = el('list');
  var shotEl = el('shot');
  var wrapEl = el('shot-wrap');
  var titleEl = el('shot-title');
  var fileEl = el('shot-file');
  var panelEl = el('panel');

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function fileOf(shot, setKey) {
    if (!shot) return null;
    if (shot.kind === 'ia') return MAP.ia || null;
    return (shot.files && shot.files[setKey]) || null;
  }

  function renderSets() {
    setsEl.innerHTML = '';
    setKeys.forEach(function (k) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = (MAP.sets[k].label || k) + (MAP.sets[k].size ? ' · ' + MAP.sets[k].size : '');
      if (k === state.set) b.className = 'is-on';
      b.addEventListener('click', function () { state.set = k; render(); });
      setsEl.appendChild(b);
    });
  }

  function renderList() {
    listEl.innerHTML = '';
    MAP.shots.forEach(function (shot, i) {
      var b = document.createElement('button');
      b.type = 'button';
      var has = !!fileOf(shot, state.set);
      b.className = (i === state.index ? 'is-on' : '') + (has ? '' : ' is-off');
      b.innerHTML = esc(shot.title) + '<small>' + esc(shot.key) + (has ? '' : ' · 本套无此页') + '</small>';
      b.addEventListener('click', function () { state.index = i; state.zoom = false; render(); });
      listEl.appendChild(b);
    });
  }

  function renderPanel(shot) {
    if (!shot || shot.kind === 'ia') { panelEl.innerHTML = ''; return; }
    var html = '';
    var comps = shot.components || [];
    html += '<h3>现有组件（改这里）</h3>';
    if (!comps.length) {
      html += '<p class="empty">未找到对应组件</p>';
    } else {
      html += '<ul>' + comps.map(function (c) {
        return '<li><code>' + esc(c.file) + (c.line ? ':' + esc(c.line) : '') + '</code>' +
          (c.note ? ' <span class="note">' + esc(c.note) + '</span>' : '') + '</li>';
      }).join('') + '</ul>';
    }
    var deltas = shot.deltas || [];
    if (deltas.length) {
      html += '<h3>02 写明的改动点</h3><ul>' + deltas.map(function (d) {
        return '<li>' + esc(d) + '</li>';
      }).join('') + '</ul>';
    }
    var caveats = shot.caveats || [];
    if (caveats.length) {
      html += '<h3>注意（骨架照实保留 / 建议项）</h3><ul>' + caveats.map(function (d) {
        return '<li>' + esc(d) + '</li>';
      }).join('') + '</ul>';
    }
    panelEl.innerHTML = html;
  }

  function render() {
    var shot = MAP.shots[state.index];
    renderSets();
    renderList();
    var file = fileOf(shot, state.set);
    titleEl.textContent = shot ? shot.title : '';
    var base = shot && shot.kind === 'ia' ? '' : (MAP.sets[state.set] ? MAP.sets[state.set].dir + '/' : '');
    fileEl.textContent = file ? base + file : '本套没有这一页';
    if (file) {
      shotEl.src = base + file;
      shotEl.style.display = '';
    } else {
      shotEl.removeAttribute('src');
      shotEl.style.display = 'none';
    }
    wrapEl.classList.toggle('is-zoom', state.zoom);
    renderPanel(shot);
    var active = listEl.querySelector('button.is-on');
    if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest' });
  }

  function step(delta) {
    var n = MAP.shots.length;
    if (!n) return;
    state.index = (state.index + delta + n) % n;
    state.zoom = false;
    render();
  }

  function setSet(key) {
    if (setKeys.indexOf(key) < 0) return;
    state.set = key;
    render();
  }

  el('btn-prev').addEventListener('click', function () { step(-1); });
  el('btn-next').addEventListener('click', function () { step(1); });
  el('btn-zoom').addEventListener('click', function () { state.zoom = !state.zoom; render(); });
  el('btn-ia').addEventListener('click', function () {
    var i = MAP.shots.findIndex(function (s) { return s.kind === 'ia'; });
    if (i >= 0) { state.index = i; state.zoom = false; render(); }
  });
  el('btn-close').addEventListener('click', function () { window.close(); });
  shotEl.addEventListener('click', function () { state.zoom = !state.zoom; render(); });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowRight') { step(1); e.preventDefault(); }
    else if (e.key === 'ArrowLeft') { step(-1); e.preventDefault(); }
    else if (e.key === 'w' || e.key === 'W') setSet('wire');
    else if (e.key === 'd' || e.key === 'D') setSet('design');
    else if (e.key === 'i' || e.key === 'I') el('btn-ia').click();
  });

  render();
})();
