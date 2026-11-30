/* GGHarness - a small local harness for playing the games on this site programmatically.
 *
 * Usage:
 *   const agent = await GGHarness.attach(document.getElementById('gameframe'), 'cavebots');
 *   const obs = await agent.obs();              // { image, state, t }
 *   agent.tapKey('ArrowLeft');                  // or agent.key('KeyA', true/false)
 *   agent.mouseMove(x, y); agent.click(x, y);   // game-canvas coordinates
 *   const run = await agent.run(policy, opts);  // loop obs -> policy -> actions until game over
 *
 * A policy is: async (obs, tools) => void. It gets the observation and the same
 * action helpers, and decides what to do each step.
 *
 * Everything stays local: frames and results are kept in memory, and a finished
 * recording can be exported as JSON (GGHarness.download) for the Analyze page.
 */
(function () {
  'use strict';

  var RESULT_VARS = {
    cavebots: '__cavebots_result',
    off_line: '__offline_result',
    asteroid_capitalist: '__asteroid_result'
  };

  function findCanvas(win) {
    var c = win.document.querySelector('canvas');
    return c || null;
  }

  function readState(win, game) {
    try {
      if (game === 'blarglike' && win.global) {
        var g = win.global;
        return { battery: +g._59, battery_max: +g._69, nutrients: +g._79, floor: +g._a9, score: +g.__8, highscore: +g._H6 };
      }
      if (game === 'off_line' && typeof win.score !== 'undefined') {
        return { score: win.score, highscore: win.highscore };
      }
      if (game === 'asteroid_capitalist' && win.store) {
        return { score: win.store.score };
      }
    } catch (e) { /* cross-origin or not booted yet */ }
    return null;
  }

  function attach(frame, game) {
    var recording = [];
    var startedAt = Date.now();

    function win() { return frame.contentWindow; }

    function obs() {
      return new Promise(function (resolve) {
        var w = win();
        var canvas = findCanvas(w);
        var image = null;
        if (canvas) {
          var shot = document.createElement('canvas');
          var scale = Math.min(1, 640 / canvas.width);
          shot.width = Math.round(canvas.width * scale);
          shot.height = Math.round(canvas.height * scale);
          try {
            shot.getContext('2d').drawImage(canvas, 0, 0, shot.width, shot.height);
            image = shot.toDataURL('image/jpeg', 0.6);
          } catch (e) { image = null; }
        }
        resolve({ t: Date.now() - startedAt, image: image, state: readState(w, game) });
      });
    }

    function dispatchKey(code, type) {
      var w = win();
      var canvas = findCanvas(w);
      var target = canvas || w.document.body || w.document.documentElement;
      var keyName = code;
      var map = { ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown', Space: ' ' };
      if (map[code]) keyName = map[code];
      else if (/^Key[A-Z]$/.test(code)) keyName = code.slice(3).toLowerCase();
      var ev = new w.KeyboardEvent(type, { code: code, key: keyName, bubbles: true, cancelable: true });
      (target === canvas && !canvas.tabIndex ? w : target).dispatchEvent(ev);
      w.dispatchEvent(new w.KeyboardEvent(type, { code: code, key: keyName, bubbles: true, cancelable: true }));
    }

    function key(code, down) { dispatchKey(code, down ? 'keydown' : 'keyup'); }

    function tapKey(code, ms) {
      key(code, true);
      setTimeout(function () { key(code, false); }, ms || 80);
    }

    function canvasPoint(x, y) {
      var canvas = findCanvas(win());
      var r = canvas.getBoundingClientRect();
      return { clientX: r.left + x * (r.width / canvas.width), clientY: r.top + y * (r.height / canvas.height) };
    }

    function mouseMove(x, y) {
      var w = win(); var canvas = findCanvas(w); if (!canvas) return;
      var p = canvasPoint(x, y);
      canvas.dispatchEvent(new w.MouseEvent('mousemove', { clientX: p.clientX, clientY: p.clientY, bubbles: true }));
    }

    function click(x, y) {
      var w = win(); var canvas = findCanvas(w); if (!canvas) return;
      var p = canvasPoint(x, y);
      ['mousedown', 'mouseup', 'click'].forEach(function (type) {
        canvas.dispatchEvent(new w.MouseEvent(type, { clientX: p.clientX, clientY: p.clientY, bubbles: true, button: 0 }));
      });
    }

    function result() {
      var w = win();
      var varName = RESULT_VARS[game];
      if (varName && w[varName]) {
        try { return JSON.parse(w[varName]); } catch (e) { return null; }
      }
      if (game === 'blarglike' && w.global && +w.global._59 === 0 && +w.global.__8 >= 0) {
        return { score: +w.global.__8, floor: +w.global._a9, note: 'run ended (battery spent)' };
      }
      return null;
    }

    function run(policy, opts) {
      opts = opts || {};
      var fps = opts.fps || 5;
      var maxSeconds = opts.maxSeconds || 600;
      recording = [];
      startedAt = Date.now();
      var tools = { key: key, tapKey: tapKey, mouseMove: mouseMove, click: click };
      return new Promise(function (resolve) {
        var timer = setInterval(async function () {
          var res = result();
          var elapsed = (Date.now() - startedAt) / 1000;
          if (res || elapsed > maxSeconds) {
            clearInterval(timer);
            resolve({ result: res, frames: recording.length, duration_s: elapsed });
            return;
          }
          var o = await obs();
          if (opts.record !== false && o.image) recording.push(o);
          try { await policy(o, tools); } catch (e) { console.error('policy error', e); }
        }, 1000 / fps);
      });
    }

    function exportRecording(meta) {
      return JSON.stringify({ game: game, started: new Date(startedAt).toISOString(), meta: meta || {}, frames: recording });
    }

    return { obs: obs, key: key, tapKey: tapKey, mouseMove: mouseMove, click: click, result: result, run: run, exportRecording: exportRecording, game: game };
  }

  function download(text, filename) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = filename || 'gga-run.json';
    a.click();
  }

  window.GGHarness = { attach: attach, download: download };
})();
