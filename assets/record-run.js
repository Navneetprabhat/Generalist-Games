// GGRecord: records the player's own run on a play page into the gg-replay/1
// format (frames + a log of the player's actions), downloadable as one JSON
// that loads on any replay page ("Load replay file").
//
// v12: a run that ends without the game writing a result (killing the boss does
// that: the game only sets window.__asteroid_result when the player loses all
// lives) is now closed by the recorder itself, from the score on screen, with
// result_source: 'recorder'. The exported fps is the rate actually achieved
// rather than the nominal capture interval.
// v11: the action log no longer stops at 2400 entries. Two causes: a held key
// fires keydown repeatedly and every repeat was logged (a 5 minute run used the
// whole budget on arrow-key repeats), and the log then silently stopped, so the
// end of every long run had no actions in it. Now only real key presses are
// logged and the ceiling is high enough that a full run fits; if it is ever hit
// the export says so (log_truncated) instead of quietly dropping the tail.
// v14: frames are kept at the full 10 fps for the whole run (the 2,400-frame
// thinning started at four minutes and the jitter guard dropped a third of the
// ticks, so long runs arrived at ~5-7 fps). v10: frame capture runs on a 100ms interval instead of a rAF chain - the
// rAF chain silently died when the iframe navigated after the hook was set,
// leaving runs with zero frames. v9: input only starts a recording when a run is actually live (started hook
// or state), so keys/clicks on the end screen never wipe the finished run.
// v8: a finished run is kept for download even after the next run starts,
// so game over -> new game never loses the replay. v7: a game can pass
// started(w) to say when a run actually begins (e.g. the
// player ship exists in Asteroid), so recording no longer starts on page load
// over the menu. v2: frames carry their real capture time ({t, img}) so playback matches how
// long the run actually took even when the tab throttles rAF; capture rate is
// ~10fps for smoother playback.
(function () {
  window.GGRecord = {
    mount: function (cfg) {
      var frame = document.getElementById(cfg.iframeId || 'gameframe');
      function W() { return frame.contentWindow; }
      var S = fresh();
      var completed = null; // last finished run, kept for download while a new run records
      var MAX_LOG = 20000;  // a full run logs well under 2000 now that key repeats are dropped
      function fresh() {
        return { t0: 0, started: false, done: false, result: null, frames: [], log: [], lastStatus: 0, armToken: null, iv: 0.1, truncated: false, sawAlive: false };
      }

      // --- UI: a Download replay button in the bar head ---
      var head = document.getElementById('barhead');
      var btn = document.createElement('a');
      btn.className = 'btn';
      btn.style.cssText = 'font-size:13px;color:var(--accent);border:1px solid var(--edge);border-radius:6px;padding:2px 10px;cursor:pointer;text-decoration:none';
      btn.textContent = 'Download replay';
      btn.addEventListener('click', function (e) { e.stopPropagation(); });
      var status = document.createElement('span');
      status.style.cssText = 'font-size:12px;color:var(--dim)';
      if (head) {
        head.insertBefore(status, head.querySelector('.toggle'));
        head.insertBefore(btn, status);
      }

      function filename() {
        return (cfg.game || 'game').toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-human-run.json';
      }
      btn.addEventListener('click', function () {
        // mid-run with a finished run on file: give the finished run
        var src = (S.started && !S.done && completed) ? completed : S;
        var run = {
          format: 'gg-replay/1',
          game: cfg.game,
          title: cfg.title || (cfg.game + ' - a human run'),
          recorded: new Date().toISOString().slice(0, 10),
          fps: (function () {
            var f = src.frames;
            if (!f || f.length < 2) return Math.round((1 / (src.iv || 0.1)) * 10) / 10;
            var span = f[f.length - 1].t - f[0].t;
            return span > 0 ? Math.round((f.length - 1) / span * 10) / 10 : Math.round((1 / (src.iv || 0.1)) * 10) / 10;
          })(),
          hp_label: cfg.hpLabel,
          result: src.result,
          log_truncated: !!src.truncated,
          log: src.log,
          frames: src.frames.map(function (f) { return { t: f.t, img: f.img }; })
        };
        var blob = new Blob([JSON.stringify(run)], { type: 'application/json' });
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename();
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
      });

      // --- frame capture (WebGL canvas) on a plain interval ---
      function capLoop() {
        var w = W();
        if (!w) return;
        try {
          if (!S.started || S.done) return;
          // Long runs used to halve the buffer at 2,400 frames (four minutes) and
          // double the interval, which is why a long run arrived with far fewer
          // frames than its clock: a 337 s run came out at about 5 fps with its
          // first four minutes thinned. Keep the full 10 fps instead; only a run
          // past 15 minutes falls back to thinning, which no real run reaches.
          if (S.frames.length >= 9000) {
            S.frames = S.frames.filter(function (_, i) { return i % 2 === 0; });
            S.iv = (S.iv || 0.09) * 2;
          }
          var now = (Date.now() - S.t0) / 1000;
          // Gate on the unrounded time: the frame time is stored to 0.1 s for the
          // export, and comparing a rounded time against a sub-second gap threw
          // away every second capture, so the rate came out near 5 fps.
          if (S.frames.length && now - (S.frames[S.frames.length - 1].tRaw || 0) < 0.085) return;
          var c = w.document.querySelector('canvas');
          if (!c || !c.width) return;
          // the scratch canvas must live in the iframe's document: WebGL frames
          // read back blank when drawn into a canvas owned by another document
          var shot = w.document.createElement('canvas');
          var s = Math.min(1, 480 / c.width);
          shot.width = Math.round(c.width * s); shot.height = Math.round(c.height * s);
          var ctx = shot.getContext('2d');
          ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, shot.width, shot.height);
          ctx.drawImage(c, 0, 0, shot.width, shot.height);
          S.frames.push({ t: Math.round(now * 10) / 10, tRaw: now, img: shot.toDataURL('image/jpeg', 0.5) });
        } catch (e) {}
      }

      function snap() {
        try { return cfg.state ? cfg.state(W()) : null; } catch (e) { return null; }
      }
      function log(action) {
        if (!S.started || S.done) return;
        if (S.log.length >= MAX_LOG) {
          if (!S.truncated) { S.truncated = true; S.log.push({ t: Math.round((Date.now() - S.t0) / 100) / 10, action: 'log full (' + MAX_LOG + ' entries)' }); }
          return;
        }
        var st = snap() || {};
        var e = { t: Math.round((Date.now() - S.t0) / 100) / 10, action: action };
        if (st.score != null) e.score = st.score;
        if (st.hp != null && st.hp >= 0) e.hp = st.hp;
        S.log.push(e);
      }

      // --- input logging ---
      function attachInput() {
        var w = W();
        var doc;
        try { doc = w.document; } catch (e) { return false; }
        if (!doc || doc.__ggrec) return !!doc.__ggrec;
        doc.__ggrec = true;
        doc.addEventListener('pointerdown', function (ev) {
          if ((!S.started || S.done) && startCheck(w)) startNow();
          var c = doc.querySelector('canvas');
          var r = c ? c.getBoundingClientRect() : { left: 0, top: 0 };
          var pt = { x: Math.round(ev.clientX - r.left), y: Math.round(ev.clientY - r.top) };
          if (cfg.worldOf) {
            try { var wp = cfg.worldOf(w, ev.clientX, ev.clientY); if (wp) pt = wp; } catch (e) {}
          }
          log((ev.button === 2 ? 'right-click' : 'left-click') + ' (' + pt.x + ', ' + pt.y + ')');
        }, true);
        var held = {};
        doc.addEventListener('keydown', function (ev) {
          if ((!S.started || S.done) && startCheck(w)) startNow();
          var id = ev.code || ev.key || '';
          // a held key repeats keydown; log the press once, not thirty times a second
          if (ev.repeat || (id && held[id])) return;
          if (id) held[id] = true;
          var k = ev.key || ev.code || '';
          if (k && k.length <= 12) log('key ' + k);
        }, true);
        doc.addEventListener('keyup', function (ev) {
          var id = ev.code || ev.key || '';
          if (id) delete held[id];
        }, true);
        // a key held while the window loses focus never sends keyup: forget it,
        // or that key would be treated as held for the rest of the run
        try { w.addEventListener('blur', function () { held = {}; }); } catch (e) {}
        return true;
      }

      function startCheck(w) {
        try {
          // never start a run while the page says the game is not in one (after a
          // win the menu is up: the ship object can still be lying around)
          if (cfg.ended) { var over = false; try { over = !!cfg.ended(w); } catch (e) { over = false; } if (over) return false; }
          if (cfg.started) return !!cfg.started(w);
          return cfg.state ? !!cfg.state(w) : false;
        } catch (e) { return false; }
      }

      function startNow() {
        if (S.done) S = fresh();
        if (S.started) return;
        S.started = true; S.t0 = Date.now();
        // arm against the result token already on the game (a previous run's):
        // only a DIFFERENT result ends this run
        try { S.armToken = cfg.result ? (cfg.result(W()) ? JSON.stringify(cfg.result(W())) : null) : null; } catch (e) { S.armToken = null; }
      }

      // --- lifecycle poll: detect run start (via state) and run end ---
      setInterval(function () {
        var w = W();
        if (!w) return;
        attachInput();
        try {
          if ((!S.started || S.done) && startCheck(w)) startNow();
          if (S.started && !S.done && cfg.result) {
            var r = cfg.result(w);
            var tok = r ? JSON.stringify(r) : null;
            if (r && tok !== S.armToken) {
              S.done = true; S.result = r; log('run over');
              completed = { result: S.result, frames: S.frames, log: S.log };
            }
          }
          // the game can end a run without writing a result (a win does). When the
          // page says the run is over, close it here from the score instead of
          // recording the menu forever.
          if (S.started && !S.done && !S.result && cfg.ended) {
            var over = false;
            try { over = !!cfg.ended(w); } catch (e) { over = false; }
            // only believe "over" once the hook has said the run was on: at the
            // instant a run starts the scene it needs may not exist yet
            if (!over) S.sawAlive = true;
            if (over && S.sawAlive) {
              var st = snap() || {};
              var lastScore = st.score;
              if (lastScore == null) {
                for (var li = S.log.length - 1; li >= 0; li--) { if (S.log[li].score != null) { lastScore = S.log[li].score; break; } }
              }
              S.done = true;
              S.result = {
                score: lastScore,
                duration_s: Math.round((Date.now() - S.t0) / 100) / 10,
                result_source: 'recorder'
              };
              log('run over (no game result: run ended without all lives lost)');
              completed = { result: S.result, frames: S.frames, log: S.log };
            }
          }
          // periodic status line so the log shows quiet stretches too
          if (S.started && !S.done && Date.now() - S.lastStatus > 5000) {
            S.lastStatus = Date.now();
            log('status');
          }
          if (status) {
            status.textContent = S.done
              ? 'run recorded (' + S.frames.length + ' frames)'
              : (S.started
                  ? 'recording... ' + S.frames.length + ' frames' + (completed ? ' (download gives the finished run)' : '')
                  : (completed ? 'run recorded (' + completed.frames.length + ' frames)' : 'plays are recorded'));
          }
        } catch (e) {}
      }, 500);

      window.GGRecord._peek = function () { return S; };
      window.GGRecord._peekCompleted = function () { return completed; };

      // capture ~10fps; interval survives iframe reloads that kill rAF chains
      setInterval(capLoop, 100);
    }
  };
})();
