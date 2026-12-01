// Replay player: plays a recorded bot run (frames + decision log) in a canvas.
// Used by the replay-<game>.html pages. Loads the run JSON, preloads frames,
// then offers play/pause, a scrub slider and speed control, with the bot's
// decision log synced beside the video.
window.GGReplay = (function () {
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

    fetch(cfg.json).then(function (r) { return r.json(); }).then(function (run) {
      var frames = new Array(run.frames.length);
      var loaded = 0;
      run.frames.forEach(function (src, i) {
        var img = new Image();
        img.onload = function () { loaded++; playBtn.textContent = 'Play (' + Math.round(100 * loaded / frames.length) + '%)'; if (loaded === frames.length) ready(); };
        img.onerror = function () { loaded++; if (loaded === frames.length) ready(); };
        img.src = src;
        frames[i] = img;
      });

      var logRows = run.log.map(function (e) {
        var d = document.createElement('div');
        d.className = 'rp-logrow';
        d.textContent = e.t.toFixed(1) + 's  score ' + e.score + '  ' + (run.hp_label || 'health') + ' ' + e.hp + '  ' + e.action;
        logEl.appendChild(d);
        return d;
      });

      var cur = 0, playing = false, acc = 0, last = 0, speed = 1;

      function draw(i) {
        if (frames[i] && frames[i].complete) ctx.drawImage(frames[i], 0, 0, canvas.width, canvas.height);
        var e = run.log[i];
        if (e) {
          readout.textContent = 'score ' + e.score + '  |  ' + (run.hp_label || 'health') + ' ' + e.hp + '  |  ' + e.action;
          timeEl.textContent = e.t.toFixed(1) + 's / ' + run.log[run.log.length - 1].t.toFixed(1) + 's';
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
        draw(0);
      }

      function tick(ts) {
        if (playing) {
          if (!last) last = ts;
          acc += (ts - last) * speed;
          last = ts;
          var stepMs = 1000 / run.fps;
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
      requestAnimationFrame(tick);

      playBtn.addEventListener('click', function () {
        if (cur >= frames.length - 1) cur = 0;
        playing = !playing;
        playBtn.textContent = playing ? 'Pause' : 'Play';
      });
      slider.addEventListener('input', function () { cur = +slider.value; draw(cur); });
      speedSel.addEventListener('change', function () { speed = +speedSel.value; });
    }).catch(function (e) {
      playBtn.textContent = 'Failed to load run';
    });
  }
  return { mount: mount };
})();
