// Replay player: plays a recorded run (frames + decision log) in a canvas.
// Used by the replay-<game>.html pages. Loads a run JSON, preloads frames,
// then offers play/pause, a scrub slider and speed control, with the bot's
// decision log synced beside the video.
//
// Any loaded run can be downloaded again as a single JSON file ("Download
// replay"), and a previously downloaded file can be loaded back ("Load replay
// file"). The file format is documented in replays/FORMAT.md: it is the same
// self-contained format the recordings are stored in, so a recorded game -
// bot or human - is itself a small dataset.
window.GGReplay = (function () {
  var FORMAT = 'gg-replay/1';

  function mount(cfg) {
    // cfg: { json, title, note }
    var root = document.getElementById('replay');
    root.innerHTML =
      '<div class="rp-stage"><canvas id="rp-canvas" width="512" height="512"></canvas></div>' +
      '<div class="rp-controls">' +
      '  <button id="rp-play" type="button" disabled>Loading...</button>' +
      '  <input id="rp-slider" type="range" min="0" max="0" value="0" step="1" disabled>' +
      '  <select id="rp-speed"><option value="0.5">0.5x</option><option value="1" selected>1x</option><option value="2">2x</option><option value="4">4x</option></select>' +
      '  <span id="rp-time"></span>' +
      '</div>' +
      '<div class="rp-controls">' +
      '  <button id="rp-download" type="button" disabled>Download replay</button>' +
      '  <button id="rp-loadbtn" type="button">Load replay file</button>' +
      '  <input id="rp-file" type="file" accept=".json,application/json" style="display:none">' +
      '  <span id="rp-filelabel" style="color:var(--dim);font-size:13px"></span>' +
      '</div>' +
      '<div class="rp-readout" id="rp-readout"></div>' +
      '<div class="rp-log" id="rp-log"></div>';

    var canvas = document.getElementById('rp-canvas');
    var ctx = canvas.getContext('2d');
    var playBtn = document.getElementById('rp-play');
    var slider = document.getElementById('rp-slider');
    var speedSel = document.getElementById('rp-speed');
    var timeEl = document.getElementById('rp-time');
    var readout = document.getElementById('rp-readout');
    var logEl = document.getElementById('rp-log');
    var downloadBtn = document.getElementById('rp-download');
    var loadBtn = document.getElementById('rp-loadbtn');
    var fileInput = document.getElementById('rp-file');
    var fileLabel = document.getElementById('rp-filelabel');

    var cur = 0, playing = false, acc = 0, last = 0, speed = 1;
    var frames = [], logRows = [], currentRun = null, currentName = '';
    var tickStarted = false;

    function resetState() {
      playing = false; acc = 0; last = 0; cur = 0;
      playBtn.textContent = 'Play';
      logEl.innerHTML = '';
      logRows = [];
      readout.textContent = '';
      timeEl.textContent = '';
    }

    function validate(run) {
      return run && typeof run === 'object' &&
        Array.isArray(run.frames) && run.frames.length > 0 &&
        Array.isArray(run.log) && run.log.length > 0 &&
        typeof run.fps === 'number' && run.fps > 0;
    }

    function loadRun(run, name) {
      if (!validate(run)) {
        fileLabel.textContent = 'That file is not a replay (needs frames, log and fps). See replays/FORMAT.md.';
        return;
      }
      resetState();
      currentRun = run;
      currentName = name || ((run.game || 'replay').toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-run.json');
      playBtn.disabled = true;
      slider.disabled = true;
      downloadBtn.disabled = true;
      playBtn.textContent = 'Loading...';

      frames = new Array(run.frames.length);
      var loaded = 0;
      run.frames.forEach(function (src, i) {
        var img = new Image();
        img.onload = function () { loaded++; playBtn.textContent = 'Play (' + Math.round(100 * loaded / frames.length) + '%)'; if (loaded === frames.length) ready(); };
        img.onerror = function () { loaded++; if (loaded === frames.length) ready(); };
        img.src = src;
        frames[i] = img;
      });

      logRows = run.log.map(function (e) {
        var d = document.createElement('div');
        d.className = 'rp-logrow';
        d.textContent = e.t.toFixed(1) + 's  score ' + e.score + '  ' + (run.hp_label || 'health') + ' ' + e.hp + '  ' + e.action;
        logEl.appendChild(d);
        return d;
      });

      if (!tickStarted) { tickStarted = true; requestAnimationFrame(tick); }
    }

    function draw(i) {
      if (frames[i] && frames[i].complete && frames[i].naturalWidth) ctx.drawImage(frames[i], 0, 0, canvas.width, canvas.height);
      var e = currentRun && currentRun.log[i];
      if (e) {
        readout.textContent = 'score ' + e.score + '  |  ' + (currentRun.hp_label || 'health') + ' ' + e.hp + '  |  ' + e.action;
        timeEl.textContent = e.t.toFixed(1) + 's / ' + currentRun.log[currentRun.log.length - 1].t.toFixed(1) + 's';
        logRows.forEach(function (d, j) { d.classList.toggle('on', j === i); });
        var row = logRows[i];
        if (row) logEl.scrollTop = row.offsetTop - logEl.clientHeight / 2;
      }
      slider.value = i;
    }

    function ready() {
      if (frames[0] && frames[0].naturalWidth) { canvas.width = frames[0].naturalWidth; canvas.height = frames[0].naturalHeight; }
      slider.max = frames.length - 1;
      slider.disabled = false;
      playBtn.disabled = false;
      playBtn.textContent = 'Play';
      downloadBtn.disabled = false;
      draw(0);
    }

    function tick(ts) {
      if (playing) {
        if (!last) last = ts;
        acc += (ts - last) * speed;
        last = ts;
        var stepMs = 1000 / currentRun.fps;
        while (acc >= stepMs) {
          acc -= stepMs;
          cur++;
          if (cur >= frames.length) { cur = frames.length - 1; playing = false; playBtn.textContent = 'Replay'; }
          draw(cur);
          if (!playing) break;
        }
      } else {
        last = 0;
      }
      requestAnimationFrame(tick);
    }

    playBtn.addEventListener('click', function () {
      if (!currentRun) return;
      if (cur >= frames.length - 1) cur = 0;
      playing = !playing;
      playBtn.textContent = playing ? 'Pause' : 'Play';
    });
    slider.addEventListener('input', function () { cur = +slider.value; draw(cur); });
    speedSel.addEventListener('change', function () { speed = +speedSel.value; });

    downloadBtn.addEventListener('click', function () {
      if (!currentRun) return;
      var out = Object.assign({ format: FORMAT }, currentRun);
      var blob = new Blob([JSON.stringify(out)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = currentName || 'replay.json';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    });

    loadBtn.addEventListener('click', function () { fileInput.click(); });
    fileInput.addEventListener('change', function () {
      var f = fileInput.files && fileInput.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var run = JSON.parse(reader.result);
          fileLabel.textContent = f.name;
          loadRun(run, f.name);
        } catch (e) {
          fileLabel.textContent = 'Could not parse ' + f.name + ' as JSON.';
        }
      };
      reader.readAsText(f);
      fileInput.value = '';
    });

    fetch(cfg.json).then(function (r) { return r.json(); }).then(function (run) {
      loadRun(run);
    }).catch(function (e) {
      playBtn.textContent = 'Failed to load run';
    });
  }
  return { mount: mount };
})();
