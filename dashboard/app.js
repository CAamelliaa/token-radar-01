// Token Radar dashboard: renders the board from window.RADAR (data.js beside the page).
// No network, no fetch: the page reads only the dataset the entry wrote. State lives in the
// location hash, so a board, a detail view or a filtered view is one link: #detail=<slug>,
// #cat=<category>&chain=<chain>&watch=1&sort=tvl&q=<text>.
(function () {
  'use strict';
  var D = window.RADAR;
  var rowsEl = document.getElementById('rows');
  if (!D || !Array.isArray(D.rows)) {
    rowsEl.innerHTML = '<tr><td colspan="8">No radar data was loaded. The page reads data.js beside it.</td></tr>';
    return;
  }

  var rows = D.rows;
  var live = D.live || [];

  /* ---------- formatting ---------- */

  function money(n) {
    if (n === null || n === undefined) return '—';
    var abs = Math.abs(n);
    if (abs >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (abs >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }
  function moneyFull(n) {
    if (n === null || n === undefined) return '—';
    return '$' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function pct(n) {
    if (n === null || n === undefined) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function ageStr(days) {
    if (days === null || days === undefined) return '—';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return days + 'd';
  }
  function chainsStr(chains) {
    if (!chains || chains.length === 0) return '—';
    if (chains.length === 1) return chains[0];
    return chains[0] + ' +' + (chains.length - 1);
  }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ---------- state: hash in, controls out ---------- */

  var state = { q: '', cat: '', chain: '', watch: false, sort: 'rank', dir: 'asc', detail: '' };
  function readHash() {
    var h = location.hash.replace(/^#/, '');
    state = { q: '', cat: '', chain: '', watch: false, sort: 'rank', dir: 'asc', detail: '' };
    if (!h) return;
    h.split('&').forEach(function (pair) {
      var kv = pair.split('=');
      var k = decodeURIComponent(kv[0] || '');
      var v = decodeURIComponent(kv[1] || '');
      if (k === 'q') state.q = v;
      else if (k === 'cat') state.cat = v;
      else if (k === 'chain') state.chain = v;
      else if (k === 'watch') state.watch = v === '1';
      else if (k === 'sort') state.sort = v;
      else if (k === 'dir') state.dir = v === 'desc' ? 'desc' : 'asc';
      else if (k === 'detail') state.detail = v;
    });
  }
  function writeHash() {
    var parts = [];
    if (state.q) parts.push('q=' + encodeURIComponent(state.q));
    if (state.cat) parts.push('cat=' + encodeURIComponent(state.cat));
    if (state.chain) parts.push('chain=' + encodeURIComponent(state.chain));
    if (state.watch) parts.push('watch=1');
    if (state.sort !== 'rank' || state.dir !== 'asc') { parts.push('sort=' + state.sort); parts.push('dir=' + state.dir); }
    if (state.detail) parts.push('detail=' + encodeURIComponent(state.detail));
    var next = parts.length ? '#' + parts.join('&') : '#';
    if (location.hash !== next) history.replaceState(null, '', next);
  }

  /* ---------- static sections ---------- */

  function renderStats() {
    var el = document.getElementById('stats');
    el.innerHTML =
      stat(D.board_size, 'ranked') +
      stat(D.watchlist_size, 'watchlist') +
      stat(D.early_size, 'below the floor') +
      stat(D.live_size, 'live comparables') +
      '<div><dt>Snapshot</dt><dd>' + esc(D.as_of) + ' <small>· floor ' + money(D.floor_usd) + '</small></dd></div>';
    function stat(n, label) {
      return '<div><dt>' + esc(label) + '</dt><dd>' + n + '</dd></div>';
    }
  }
  function renderModel() {
    document.getElementById('model-text').innerHTML =
      'Implied value = <code>TVL × category multiple × growth × maturity</code>. The category multiple is ' +
      'the median <code>market cap / TVL</code> of the live-token protocols in the same category ' +
      '(at least 3 comparables), otherwise the all-category median of <code>' + D.global_multiple + '</code>. ' +
      'Growth clamps the 7-day TVL change to −50…+100% at half weight; maturity rises from 0.70 to 1.00 ' +
      'over a protocol\u2019s first three years with no token. Every figure comes from the snapshot itself — ' +
      'no name is ever special-cased.';
    document.getElementById('model-fine').textContent =
      'Model ' + D.model_version + ' · category multiples are medians, so one outlier cannot set a price · ' +
      'multiples are clamped to 0.05–1.25 · unknown age counts as 365 days.';
    document.getElementById('source-line').textContent =
      'Source: ' + D.source + ' · snapshot date ' + D.as_of + ' · floor ' + moneyFull(D.floor_usd) + '.';
  }

  /* ---------- filters and sorting ---------- */

  var SORTS = {
    rank: function (a, b) { return a.rank - b.rank; },
    name: function (a, b) { return a.name.localeCompare(b.name); },
    cat: function (a, b) { return (a.category || '').localeCompare(b.category || ''); },
    chain: function (a, b) { return (a.chains[0] || '').localeCompare(b.chains[0] || ''); },
    tvl: function (a, b) { return a.tvl_usd - b.tvl_usd; },
    change: function (a, b) { return (a.change_7d || 0) - (b.change_7d || 0); },
    age: function (a, b) { return (a.age_days === null ? -1 : a.age_days) - (b.age_days === null ? -1 : b.age_days); },
    implied: function (a, b) { return a.implied_value_usd - b.implied_value_usd; },
  };
  var ASC_DEFAULT = { rank: true, name: true, cat: true, chain: true };

  function filtered() {
    var q = state.q.trim().toLowerCase();
    var out = rows.filter(function (r) {
      if (state.watch && !r.watchlist) return false;
      if (state.cat && r.category !== state.cat) return false;
      if (state.chain && r.chains.indexOf(state.chain) === -1) return false;
      if (q) {
        var hay = (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    var cmp = SORTS[state.sort] || SORTS.rank;
    var dir = state.dir === 'desc' ? -1 : 1;
    out.sort(function (a, b) { return cmp(a, b) * dir; });
    return out;
  }

  function renderBoard() {
    var list = filtered();
    document.getElementById('row-count').textContent =
      list.length + ' of ' + rows.length + ' protocols' + (state.watch ? ' · watchlist only' : '');
    document.getElementById('empty').hidden = list.length !== 0;
    var html = list.map(function (r) {
      var chg = r.change_7d === null ? '—' : '<span class="' + (r.change_7d >= 0 ? 'up' : 'down') + '">' + pct(r.change_7d) + '</span>';
      return '<tr data-slug="' + esc(r.slug) + '" tabindex="0" aria-selected="' + (state.detail === r.slug) + '">' +
        '<td class="num">' + r.rank + '</td>' +
        '<td class="name"><b>' + esc(r.name) + '</b><span>' + esc(r.slug) + '</span>' +
        (r.watchlist ? ' <span class="pill watch">watchlist</span>' : '') + '</td>' +
        '<td><span class="tag">' + esc(r.category || '—') + '</span></td>' +
        '<td><span class="tag">' + esc(chainsStr(r.chains)) + '</span></td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + chg + '</td>' +
        '<td class="num">' + ageStr(r.age_days) + '</td>' +
        '<td class="num implied">' + money(r.implied_value_usd) + '<span class="sub">×' + r.category_multiple.toFixed(3) + '</span></td>' +
        '</tr>';
    }).join('');
    rowsEl.innerHTML = html;
    document.querySelectorAll('#board th[data-sort]').forEach(function (th) {
      var key = th.getAttribute('data-sort');
      th.classList.toggle('sorted', state.sort === key);
      th.classList.toggle('desc', state.sort === key && state.dir === 'desc');
    });
  }

  function renderLive() {
    document.getElementById('live-rows').innerHTML = live.map(function (p) {
      var ratio = p.mcap_usd !== null && p.tvl_usd > 0 ? (p.mcap_usd / p.tvl_usd).toFixed(3) : '—';
      return '<tr>' +
        '<td class="name"><b>' + esc(p.name) + '</b><span>' + esc(p.slug) + '</span></td>' +
        '<td><span class="tag">' + esc(p.category || '—') + '</span></td>' +
        '<td><span class="tag">' + esc(chainsStr(p.chains)) + '</span></td>' +
        '<td class="num">' + money(p.tvl_usd) + '</td>' +
        '<td class="num">' + money(p.mcap_usd) + '</td>' +
        '<td class="num">' + ratio + '</td></tr>';
    }).join('');
  }

  /* ---------- detail view ---------- */

  function splitStep(step) {
    var costAt = step.indexOf(' Cost: ');
    var timeAt = step.indexOf(' Time: ');
    if (costAt === -1 || timeAt === -1 || timeAt < costAt) return { text: step, cost: '', time: '' };
    return {
      text: step.slice(0, costAt),
      cost: step.slice(costAt + 7, timeAt).replace(/\.$/, ''),
      time: step.slice(timeAt + 7).replace(/\.$/, ''),
    };
  }

  function renderDetail() {
    var box = document.getElementById('detail');
    var r = rows.find(function (x) { return x.slug === state.detail; });
    if (!r) { box.hidden = true; box.innerHTML = ''; return; }
    var multNote = r.category_comps > 0
      ? 'Median market-cap / TVL of ' + r.category_comps + ' live-token ' + esc(r.category || '') + ' protocols.'
      : 'Fewer than 3 live-token ' + esc(r.category || '') + ' protocols, so the all-category median of ' + D.global_multiple + ' is used.';
    var steps = (r.farm_steps || []).map(function (s) {
      var p = splitStep(s);
      return '<li><p>' + esc(p.text) + '</p><div class="meta">' +
        (p.cost ? '<span class="chip cost">Cost: ' + esc(p.cost) + '</span>' : '') +
        (p.time ? '<span class="chip">Time: ' + esc(p.time) + '</span>' : '') + '</div></li>';
    }).join('');
    box.innerHTML =
      '<button type="button" class="back" id="back">← Back to the board</button>' +
      '<h2 id="detail-title">' + esc(r.name) + ' <span class="pill">Rank ' + r.rank + '</span>' +
      (r.watchlist ? ' <span class="pill watch">watchlist</span>' : '') + '</h2>' +
      '<p>' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.join(', ') || 'no chain listed') +
      ' · first tracked ' + esc(r.listed_at || 'unknown') + ' · records no token.</p>' +
      '<dl class="facts">' +
      fact('TVL', moneyFull(r.tvl_usd)) +
      fact('Implied value', moneyFull(r.implied_value_usd), 'rank ' + r.rank + ' of ' + rows.length) +
      fact('7-day change', pct(r.change_7d)) +
      fact('Age', ageStr(r.age_days), r.age_days === null ? 'listed date unknown' : r.age_days + ' days') +
      fact('Category multiple', '×' + r.category_multiple.toFixed(4), r.category_comps > 0 ? r.category_comps + ' live comparables' : 'all-category median') +
      fact('Growth × maturity', '×' + r.growth_multiplier.toFixed(4) + ' × ' + r.maturity_multiplier.toFixed(4)) +
      '</dl>' +
      '<p class="math">' + moneyFull(r.tvl_usd) + ' TVL × <b>' + r.category_multiple.toFixed(4) + '</b> multiple × ' +
      '<b>' + r.growth_multiplier.toFixed(4) + '</b> growth × <b>' + r.maturity_multiplier.toFixed(4) + '</b> maturity = ' +
      '<b>' + moneyFull(r.implied_value_usd) + '</b></p>' +
      '<p class="fine">' + multNote + ' Growth clamps the 7-day TVL change (' + pct(r.change_7d) + ') to −50…+100% at half weight; ' +
      'maturity rises with age up to three years.</p>' +
      '<h3>Farm plan — ' + (r.farm_steps || []).length + ' steps</h3>' +
      '<ol class="steps">' + steps + '</ol>';
    box.hidden = false;
    document.getElementById('back').addEventListener('click', function () {
      state.detail = ''; writeHash(); renderAll(); document.getElementById('board-title').scrollIntoView();
    });
    function fact(label, value, sub) {
      return '<div><dt>' + esc(label) + '</dt><dd>' + esc(value) + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</dd></div>';
    }
  }

  /* ---------- controls ---------- */

  function fillSelects() {
    var cats = {};
    var chains = {};
    rows.forEach(function (r) {
      if (r.category) cats[r.category] = (cats[r.category] || 0) + 1;
      r.chains.forEach(function (c) { chains[c] = (chains[c] || 0) + 1; });
    });
    fill('cat', Object.keys(cats).sort(), cats);
    fill('chain', Object.keys(chains).sort(), chains);
    function fill(id, keys, counts) {
      var sel = document.getElementById(id);
      keys.forEach(function (k) {
        var o = document.createElement('option');
        o.value = k; o.textContent = k + ' (' + counts[k] + ')';
        sel.appendChild(o);
      });
    }
  }
  function syncControls() {
    document.getElementById('q').value = state.q;
    document.getElementById('cat').value = state.cat;
    document.getElementById('chain').value = state.chain;
    document.getElementById('watch').checked = state.watch;
    document.getElementById('sort').value = state.sort;
  }
  function bindControls() {
    document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; writeHash(); renderBoard(); });
    document.getElementById('cat').addEventListener('change', function (e) { state.cat = e.target.value; writeHash(); renderBoard(); });
    document.getElementById('chain').addEventListener('change', function (e) { state.chain = e.target.value; writeHash(); renderBoard(); });
    document.getElementById('watch').addEventListener('change', function (e) { state.watch = e.target.checked; writeHash(); renderBoard(); });
    document.getElementById('sort').addEventListener('change', function (e) {
      state.sort = e.target.value;
      state.dir = ASC_DEFAULT[state.sort] ? 'asc' : 'desc';
      writeHash(); renderBoard();
    });
    document.querySelectorAll('#board th[data-sort] button').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.parentElement.getAttribute('data-sort');
        if (state.sort === key) { state.dir = state.dir === 'asc' ? 'desc' : 'asc'; }
        else { state.sort = key; state.dir = ASC_DEFAULT[key] ? 'asc' : 'desc'; }
        syncControls(); writeHash(); renderBoard();
      });
    });
    rowsEl.addEventListener('click', function (e) {
      var tr = e.target.closest('tr[data-slug]');
      if (tr) openDetail(tr.getAttribute('data-slug'));
    });
    rowsEl.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var tr = e.target.closest('tr[data-slug]');
      if (tr) { e.preventDefault(); openDetail(tr.getAttribute('data-slug')); }
    });
  }
  function openDetail(slug) {
    state.detail = slug;
    writeHash(); renderAll();
    document.getElementById('detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ---------- boot ---------- */

  function renderAll() { renderBoard(); renderDetail(); }
  readHash();
  renderStats();
  renderModel();
  fillSelects();
  syncControls();
  bindControls();
  renderBoard();
  renderLive();
  renderDetail();
  if (state.detail) {
    var box = document.getElementById('detail');
    if (box && !box.hidden) box.scrollIntoView();
  }
  window.addEventListener('hashchange', function () { readHash(); syncControls(); renderAll(); });
})();
