// Replay player: plays a recorded run (frames + decision log) in a canvas.
// Used by the replay-<game>.html pages. Loads a run JSON, preloads frames,
// then offers play/pause, a scrub slider and speed control, with the bot's
// decision log synced beside the video.
//
// Any loaded run can be downloaded again as a single JSON file ("Download
// replay"), and a previously downloaded file can be loaded back ("Load replay
// file"). The file format is documented in replays/FORMAT.md.
//
// v2: playback follows each frame's recorded time (frames may be {t, img}
// objects), so the clock matches how long the run actually took; the log
// highlights the entry active at the current frame time and only autoscrolls
// while the viewer is at the bottom.
(function () {
  window.GGReplay = {
    mount: function (cfg) {
      var canvas, ctx, playBtn, slider, speedSel, timeEl, readout, logEl, downloadBtn, loadBtn, fileInput, fileLabel;

      var cur = 0, playing = false, acc = 0, last = 0, speed = 1;
      var frames = [], ftimes = [], logRows = [], currentRun = null, currentName = '';
      var tickStarted = false, stickBottom = true;

      function frameSrc(f) { return typeof f === 'string' ? f : f.img; }
      function frameTime(i) {
        var f = currentRun.frames[i];
        return (f && typeof f === 'object' && typeof f.t === 'number') ? f.t : i / currentRun.fps;
      }
      function duration() { return frameTime(currentRun.frames.length - 1); }

      function build() {
        document.getElementById('replay').innerHTML =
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

        canvas = document.getElementById('rp-canvas');
        ctx = canvas.getContext('2d');
        playBtn = document.getElementById('rp-play');
        slider = document.getElementById('rp-slider');
        speedSel = document.getElementById('rp-speed');
        timeEl = document.getElementById('rp-time');
        readout = document.getElementById('rp-readout');
        logEl = document.getElementById('rp-log');
        downloadBtn = document.getElementById('rp-download');
        loadBtn = document.getElementById('rp-loadbtn');
        fileInput = document.getElementById('rp-file');
        fileLabel = document.getElementById('rp-filelabel');

        logEl.addEventListener('scroll', function () {
          stickBottom = logEl.scrollTop + logEl.clientHeight >= logEl.scrollHeight - 60;
        });

        playBtn.addEventListener('click', function () {
          if (!currentRun) return;
          if (cur >= frames.length - 1) cur = 0;
          playing = !playing;
          playBtn.textContent = playing ? 'Pause' : (cur >= frames.length - 1 ? 'Replay' : 'Play');
        });
        slider.addEventListener('input', function () {
          if (!currentRun) return;
          playing = false;
          playBtn.textContent = 'Play';
          cur = +slider.value;
          acc = frameTime(cur) * 1000;
          draw(cur);
        });
        speedSel.addEventListener('change', function () { speed = +speedSel.value; });
        downloadBtn.addEventListener('click', function () {
          if (!currentRun) return;
          var out = Object.assign({ format: 'gg-replay/1' }, currentRun);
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

      function resetState() {
        playing = false; acc = 0; last = 0; cur = 0; stickBottom = true;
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

      function logLine(e) {
        var parts = [e.t.toFixed(1) + 's'];
        if (e.score != null) parts.push('score ' + e.score);
        if (e.hp != null) parts.push((currentRun.hp_label || 'health') + ' ' + e.hp);
        parts.push(e.action);
        return parts.join('  ');
      }

      function loadRun(run, name) {
        if (!validate(run)) {
          fileLabel.textContent = 'That file is not a replay (needs frames, log and fps). See replays/FORMAT.md.';
          return;
        }
        resetState();
        currentRun = run;
        currentName = name || ((run.game || 'replay').toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-run.json');
        var rt = document.getElementById('rp-result');
        if (rt && typeof cfg.renderResult === 'function') {
          try { rt.innerHTML = cfg.renderResult(run); } catch (e) { rt.innerHTML = ''; }
        }
        playBtn.disabled = true;
        slider.disabled = true;
        downloadBtn.disabled = true;
        playBtn.textContent = 'Loading...';

        frames = new Array(run.frames.length);
        ftimes = new Array(run.frames.length);
        var loaded = 0;
        run.frames.forEach(function (f, i) {
          ftimes[i] = frameTime(i);
          var img = new Image();
          img.onload = function () { loaded++; playBtn.textContent = 'Play (' + Math.round(100 * loaded / frames.length) + '%)'; if (loaded === frames.length) ready(); };
          img.onerror = function () { loaded++; if (loaded === frames.length) ready(); };
          img.src = frameSrc(f);
          frames[i] = img;
        });

        logRows = run.log.map(function (e) {
          var d = document.createElement('div');
          d.className = 'rp-logrow';
          d.textContent = logLine(e);
          logEl.appendChild(d);
          return d;
        });

        if (!tickStarted) { tickStarted = true; requestAnimationFrame(tick); }
      }

      // index of the last log entry at or before time t
      function logIndexAt(t) {
        var lo = 0, hi = currentRun.log.length - 1, ans = -1;
        while (lo <= hi) {
          var mid = (lo + hi) >> 1;
          if (currentRun.log[mid].t <= t) { ans = mid; lo = mid + 1; } else { hi = mid - 1; }
        }
        return ans;
      }

      var lastLogIdx = -2;
      function draw(i) {
        if (frames[i] && frames[i].complete && frames[i].naturalWidth) ctx.drawImage(frames[i], 0, 0, canvas.width, canvas.height);
        var t = ftimes[i];
        var li = logIndexAt(t);
        var e = li >= 0 ? currentRun.log[li] : null;
        var parts = [];
        if (e && e.score != null) parts.push('score ' + e.score);
        if (e && e.hp != null) parts.push((currentRun.hp_label || 'health') + ' ' + e.hp);
        if (e) parts.push(e.action);
        readout.textContent = parts.join('  |  ');
        timeEl.textContent = t.toFixed(1) + 's / ' + duration().toFixed(1) + 's';
        if (li !== lastLogIdx) {
          logRows.forEach(function (d, j) { d.classList.toggle('on', j === li); });
          if (stickBottom && li >= 0 && logRows[li]) logRows[li].scrollIntoView({ block: 'nearest' });
          lastLogIdx = li;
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
        if (playing && currentRun) {
          if (!last) last = ts;
          acc += (ts - last) * speed;
          last = ts;
          var dur = duration();
          if (acc / 1000 >= dur) {
            cur = frames.length - 1;
            acc = dur * 1000;
            playing = false;
            playBtn.textContent = 'Replay';
            draw(cur);
          } else {
            while (cur < frames.length - 1 && ftimes[cur + 1] * 1000 <= acc) cur++;
            while (cur > 0 && ftimes[cur] * 1000 > acc) cur--;
            draw(cur);
          }
        } else {
          last = 0;
        }
        requestAnimationFrame(tick);
      }

      build();
    }
  };
})();
