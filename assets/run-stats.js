// Shared run-stats panel for the play pages.
// Each page calls GGStats.mount with a storage key, per-game columns, and a
// watch() that detects a finished run and calls emit(run).
// History lives in its own tab so the summary stays short.
// Runs recorded before a metric existed render as "-" for that column.
window.GGStats = (function () {
  function fmtTime(s) {
    if (s === undefined || s === null || isNaN(s)) return '-';
    s = Math.round(s);
    var m = Math.floor(s / 60), r = s % 60;
    return m + ':' + ('0' + r).slice(-2);
  }

  function cell(v) {
    return (v === undefined || v === null || v !== v) ? '-' : v;
  }

  function injectStyles() {
    if (document.getElementById('ggstats-style')) return;
    var st = document.createElement('style');
    st.id = 'ggstats-style';
    st.textContent =
      '.ggtabs { display:flex; gap:6px; margin:6px 0 10px; }' +
      '.ggtabs button { background:none; border:1px solid var(--edge); color:var(--dim); font:inherit; font-size:13px; padding:4px 12px; border-radius:6px; cursor:pointer; }' +
      '.ggtabs button.on { color:var(--accent); border-color:var(--accent); }' +
      '.ggpane { overflow-x:auto; }' +
      '.ggpane table th, .ggpane table td { white-space:nowrap; }';
    document.head.appendChild(st);
  }

  function mount(cfg) {
    injectStyles();
    var body = document.getElementById('barbody');
    body.innerHTML =
      '<p id="noresult">' + cfg.emptyText + '</p>' +
      '<div class="ggtabs" id="ggtabs" style="display:none">' +
      '  <button class="on" data-tab="last" type="button">Last run</button>' +
      '  <button data-tab="history" type="button">History</button>' +
      '</div>' +
      '<div class="ggpane" id="ggpane-last"></div>' +
      '<div class="ggpane" id="ggpane-history" style="display:none"></div>';

    var tabs = document.getElementById('ggtabs');
    tabs.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      tabs.querySelectorAll('button').forEach(function (x) { x.classList.toggle('on', x === b); });
      document.getElementById('ggpane-last').style.display = b.dataset.tab === 'last' ? '' : 'none';
      document.getElementById('ggpane-history').style.display = b.dataset.tab === 'history' ? '' : 'none';
    });

    function load() {
      try { return JSON.parse(localStorage.getItem(cfg.key) || '[]'); }
      catch (e) { return []; }
    }

    function table(cols, rows, withIndex) {
      var h = '<table><tr>' + (withIndex ? '<th>#</th>' : '<th></th>');
      cols.forEach(function (c) { h += '<th>' + c.label + '</th>'; });
      if (withIndex) h += '<th>When</th>';
      h += '</tr>';
      rows.forEach(function (r, i) {
        h += '<tr>' + (withIndex ? '<td>' + (r._i + 1) + '</td>' : '<td></td>');
        cols.forEach(function (c) { h += '<td>' + cell(c.value(r)) + '</td>'; });
        if (withIndex) h += '<td>' + new Date(r.when).toLocaleString() + '</td>';
        h += '</tr>';
      });
      return h + '</table>';
    }

    function render() {
      var runs = load();
      var noresult = document.getElementById('noresult');
      if (!runs.length) { noresult.style.display = ''; tabs.style.display = 'none'; return; }
      noresult.style.display = 'none';
      tabs.style.display = '';
      var cur = runs[runs.length - 1];
      document.getElementById('ggpane-last').innerHTML = table(cfg.columns, [cur], false);
      var hist = [];
      for (var i = runs.length - 1; i >= 0; i--) { runs[i]._i = i; hist.push(runs[i]); }
      document.getElementById('ggpane-history').innerHTML = table(cfg.columns, hist, true);
    }

    function emit(r) {
      r.when = Date.now();
      var runs = load();
      runs.push(r);
      if (runs.length > 50) runs = runs.slice(-50);
      try { localStorage.setItem(cfg.key, JSON.stringify(runs)); } catch (e) {}
      render();
      document.getElementById('bar').classList.add('open');
    }

    var frame = document.getElementById('gameframe');
    setInterval(function () {
      try {
        var w = frame.contentWindow;
        if (!w) return;
        cfg.watch(w, emit);
      } catch (e) { /* cross-frame hiccup; retry next tick */ }
    }, cfg.pollMs || 2000);

    render();
  }

  return { mount: mount, fmtTime: fmtTime };
})();
