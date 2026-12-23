/* Auto-dodge for Asteroid Capitalist (play page).
   A setting the player toggles, next to auto-aim: it steers the ship away from
   incoming fire, meteors and enemy ships, so the human only has to aim and fire.

   Behaviour asked for:
   - a checkbox, on by default when it was left on (saved in localStorage);
   - while on, it dodges on its own;
   - the moment the human presses a key it lets go, because they are steering;
   - if the human has not pressed a key for 2 seconds, it takes over again.

   It works through the game's normal input path: it reads ship, bullet and
   meteor positions from the running Phaser scene and dispatches synthetic
   keydown / keyup events with the arrow-key codes the game already listens for.
   No game code is modified.

   v9: takes a shield or double-rate-of-fire pickup when nothing is closing in and
   the pickup is within 420 px (the comparison build).
   v8: powerup chasing is pulled. With it on, two runs in a row fired at 0.9 shots a
   second instead of 4.5, and the ship took no kills; without it, two runs in a row
   fired at 4.4-4.6. Not worth the trade until the cause is understood.
   v6: watches the boss's red fire as well as the blue fire, and keeps its distance
   from the boss itself (a 100 px collider). The powerup-seeking version was pulled:
   it changed where the ship sits and kills per run fell by an order of magnitude.

   v4: enemy fire now gets a committed, square-on step out of its line, held for
   380 ms, instead of a fresh soft nudge every 60 ms. It also no longer latches on
   the game's "run over" flag, which stays set for the rest of the page load and
   used to leave the dodge inert on every run after the first. */
(function () {
  var STORAGE_KEY = 'gga_asteroid_autododge';
  var TICK_MS = 60;          // how often the steering is re-decided
  var HUMAN_IDLE_MS = 2000;  // a key press buys the human this long alone
  var LOOKAHEAD = 1.6;       // s of collision prediction for meteors and ships
  var BULLET_LOOK = 1.0;     // s for enemy fire: at ~750 px/s that is about 750 px of warning
  var HIT_RADIUS = 90;       // px: how close a threat's path must come to count
  var BULLET_RADIUS = 130;   // px: act early on fire, so the step has time to pay off
  var SIDESTEP_HOLD_MS = 380;// commit to a step instead of re-deciding every tick
  var WALL = 200;            // px: do not step into a wall
  var KEEP_AWAY = 340;       // px: back off from enemy ships well before they reach us
  var EDGE = 260;            // px from the wall where we steer back in
  var KEY = { up: 38, down: 40, left: 37, right: 39 };

  var timer = null;
  var on = false;
  var humanUntil = 0;
  var injecting = false;
  var held = {};             // direction -> true while we hold that key
  var shipHist = null;
  var threats = {};          // sprite -> {x, y, vx, vy, t}
  var commit = { x: 0, y: 0, until: 0 }; // the step we are holding, and until when

  function frameWindow() {
    var f = document.getElementById('gameframe');
    try { return f ? f.contentWindow : null; } catch (e) { return null; }
  }

  function scene(w) {
    var A = w.__asteroid;
    if (!A || !A.app) return null;
    try { return A.app.scene.getScene('game_world') || A.app.scene.getScene('game_game') || null; } catch (e) { return null; }
  }

  function player(w) {
    var A = w.__asteroid;
    if (!A || !A.store || !A.store.player) return null;
    var p = A.store.player.getPosition();
    if (!p || (p.x === -500 && p.y === -500)) return null; // menu, dead, or run over
    return p;
  }

  // --- input: the same keydown/keyup the game listens for -------------------
  function sendKey(w, type, code) {
    var doc = w.document;
    var name = code === KEY.up ? 'ArrowUp' : code === KEY.down ? 'ArrowDown' : code === KEY.left ? 'ArrowLeft' : 'ArrowRight';
    var ev;
    try { ev = new w.KeyboardEvent(type, { key: name, code: name, bubbles: true, cancelable: true }); }
    catch (e) { return; }
    // the game keys its map by keyCode, and a synthetic event carries 0 unless we set it
    try { Object.defineProperty(ev, 'keyCode', { get: function () { return code; } }); } catch (e) {}
    try { Object.defineProperty(ev, 'which', { get: function () { return code; } }); } catch (e) {}
    injecting = true;
    try { doc.dispatchEvent(ev); } finally { injecting = false; }
  }

  function setDir(w, dir, want) {
    if (!!held[dir] === !!want) return;
    if (want) { held[dir] = true; sendKey(w, 'keydown', KEY[dir]); }
    else { held[dir] = false; sendKey(w, 'keyup', KEY[dir]); }
  }

  function releaseAll(w) {
    ['up', 'down', 'left', 'right'].forEach(function (d) { if (held[d]) setDir(w, d, false); });
  }

  // --- threat picture -------------------------------------------------------
  function threatList(w, sc, p, shipVel) {
    var list = [];
    if (!sc || !sc.children) return list;
    var now = (w.performance || performance).now();
    var shipSprite = null;
    try { shipSprite = w.__asteroid.store.player.getSprite ? w.__asteroid.store.player.getSprite() : null; } catch (e) {}
    sc.children.list.forEach(function (c) {
      if (!c || !c.active || !c.texture) return;
      var k = c.texture.key;
      // enemy fire is blue_laser (the player's own shots are 'laser' and are not a threat)
      if (k !== 'blue_laser' && k !== 'red_laser' && k !== 'ship' && k !== 'meteor') return;
      if (shipSprite && c === shipSprite) return;
      if (k === 'ship' && Math.abs(c.x - p.x) < 1 && Math.abs(c.y - p.y) < 1) return;
      var vx = 0, vy = 0;
      if (c.body && c.body.velocity) { vx = c.body.velocity.x; vy = c.body.velocity.y; }
      else {
        var prev = threats[c];
        if (prev) {
          var dt = (now - prev.t) / 1000;
          if (dt > 0.008 && dt < 0.5) { vx = (c.x - prev.x) / dt; vy = (c.y - prev.y) / dt; }
        }
      }
      threats[c] = { x: c.x, y: c.y, vx: vx, vy: vy, t: now };
      list.push({ kind: k, x: c.x, y: c.y, vx: vx, vy: vy, frame: (c.frame && c.frame.name) || '' });
    });
    return list;
  }

  // how dangerous is this threat to a ship sitting at p and moving at shipVel
  function danger(t, p, shipVel, radius, look) {
    var rx = t.x - p.x, ry = t.y - p.y;
    var vx = t.vx - shipVel.x, vy = t.vy - shipVel.y;
    var vv = vx * vx + vy * vy;
    var tc = 0;
    if (vv > 1) tc = -(rx * vx + ry * vy) / vv;
    if (tc < 0) tc = 0;
    if (tc > look) return null;
    var cx = rx + vx * tc, cy = ry + vy * tc;
    var dmin = Math.sqrt(cx * cx + cy * cy);
    if (dmin > radius) return null;
    return { t: tc, d: dmin, radius: radius, weight: (1 - dmin / radius) * (1 - tc / look) };
  }

  // --- the decision ---------------------------------------------------------
  function steer(w) {
    var sc = scene(w);
    var p = player(w);
    if (!sc || !p) { releaseAll(w); shipHist = null; threats = {}; return; }
    var now = (w.performance || performance).now();

    // the ship's own velocity, so a threat's approach is judged in its frame
    var shipVel = { x: 0, y: 0 };
    if (shipHist) {
      var dt = (now - shipHist.t) / 1000;
      if (dt > 0.008) shipVel = { x: (p.x - shipHist.x) / dt, y: (p.y - shipHist.y) / dt };
    }
    shipHist = { x: p.x, y: p.y, t: now };

    var list = threatList(w, sc, p, shipVel);
    var ax = 0, ay = 0;
    var worst = null, worstW = 0;
    list.forEach(function (t) {
      var isBoss = t.kind === 'ship' && t.frame.indexOf('005') >= 0;
      var isFire = t.kind === 'blue_laser' || t.kind === 'red_laser';
      var radius = isBoss ? 190 : t.kind === 'meteor' ? HIT_RADIUS + 30 : t.kind === 'ship' ? HIT_RADIUS + 10 : BULLET_RADIUS;
      var look = isFire ? BULLET_LOOK : LOOKAHEAD;
      var d = danger(t, p, shipVel, radius, look);
      if (d && d.weight > worstW) { worstW = d.weight; worst = t; }
      if (d) {
        // a soft push off the line, for when the committed step below is blocked
        var vlen0 = Math.sqrt(t.vx * t.vx + t.vy * t.vy) || 1;
        ax += d.weight * (-(t.vy / vlen0));
        ay += d.weight * (t.vx / vlen0);
      }

      // enemy ships chase: keep distance even when they are not on a collision course
      if (t.kind === 'ship') {
        var dist = Math.sqrt((p.x - t.x) * (p.x - t.x) + (p.y - t.y) * (p.y - t.y)) || 1;
        var keep = isBoss ? 520 : KEEP_AWAY;
        if (dist < keep) {
          var w2 = (1 - dist / keep) * (isBoss ? 2.0 : 1.4);
          ax += w2 * ((p.x - t.x) / dist);
          ay += w2 * ((p.y - t.y) / dist);
        }
      }
    });

    // Enemy fire is what kills: commit to a hard step square off its line and hold it
    // for a few ticks instead of re-deciding every 60 ms. Fire arrives nearly flat, so
    // the step is mostly vertical.
    var nowMs = Date.now();
    if (worst) {
      var vlen = Math.sqrt(worst.vx * worst.vx + worst.vy * worst.vy) || 1;
      var ux = worst.vx / vlen, uy = worst.vy / vlen;
      var ex = 0, ey = 0;
      if (Math.abs(ux) >= Math.abs(uy)) { ey = (p.y - worst.y) >= 0 ? 1 : -1; }
      else { ex = (p.x - worst.x) >= 0 ? 1 : -1; }
      if (ex > 0 && p.x > 1920 - WALL) ex = -1;
      if (ex < 0 && p.x < WALL) ex = 1;
      if (ey > 0 && p.y > 1080 - WALL) ey = -1;
      if (ey < 0 && p.y < WALL) ey = 1;
      if (commit.x !== ex || commit.y !== ey || nowMs > commit.until) {
        commit = { x: ex, y: ey, until: nowMs + SIDESTEP_HOLD_MS };
      } else {
        commit.until = nowMs + SIDESTEP_HOLD_MS; // same bullet still coming: keep stepping
      }
    }

    // Powerups: take a shield or a double-rate-of-fire when nothing is closing in
    // and the pickup is close. Timid on purpose: chasing from anywhere parked the
    // ship away from the targets and cost kills.
    if (worstW < 0.25 && !(nowMs < commit.until)) {
      var bestPick = null, bestPickD = Infinity;
      if (sc && sc.children) {
        sc.children.list.forEach(function (c) {
          if (!c || !c.active || !c.texture) return;
          var k = c.texture.key;
          if (k !== 'powerup_shield_icon' && k !== 'powerup_doublerof') return;
          var d2 = (c.x - p.x) * (c.x - p.x) + (c.y - p.y) * (c.y - p.y);
          if (d2 < bestPickD) { bestPickD = d2; bestPick = c; }
        });
      }
      if (bestPick && bestPickD < 420 * 420) {
        var dpx = bestPick.x - p.x, dpy = bestPick.y - p.y;
        var dlen = Math.sqrt(dpx * dpx + dpy * dpy) || 1;
        ax += 1.1 * (dpx / dlen);
        ay += 1.1 * (dpy / dlen);
      }
    }

    // keep off the walls and roughly in the middle of the field
    if (p.x < EDGE) ax += (EDGE - p.x) / EDGE * 1.2;
    if (p.x > 1920 - EDGE) ax -= (p.x - (1920 - EDGE)) / EDGE * 1.2;
    if (p.y < EDGE) ay += (EDGE - p.y) / EDGE * 1.2;
    if (p.y > 1080 - EDGE) ay -= (p.y - (1080 - EDGE)) / EDGE * 1.2;

    var mag = Math.sqrt(ax * ax + ay * ay);
    var thr = 0.28 * mag; // only press a direction that meaningfully helps
    if (nowMs < commit.until) {
      // hold the step; the other axis still answers ships and walls
      if (commit.x) { setDir(w, 'left', commit.x < 0); setDir(w, 'right', commit.x > 0); }
      if (commit.y) { setDir(w, 'up', commit.y < 0); setDir(w, 'down', commit.y > 0); }
      if (!commit.x) { setDir(w, 'left', ax < -thr); setDir(w, 'right', ax > thr); }
      if (!commit.y) { setDir(w, 'up', ay < -thr); setDir(w, 'down', ay > thr); }
      return;
    }
    if (mag < 0.12) { releaseAll(w); return; } // nothing to run from
    setDir(w, 'left', ax < -thr);
    setDir(w, 'right', ax > thr);
    setDir(w, 'up', ay < -thr);
    setDir(w, 'down', ay > thr);
  }

  function tick() {
    var w = frameWindow();
    if (!w) return;
    if (!on) return;
    watchKeys(); // the iframe document is replaced when the game reloads: keep listening on the live one
    if (Date.now() < humanUntil) { releaseAll(w); return; } // the human is driving
    if (!player(w)) { releaseAll(w); return; }
    steer(w);
  }

  function humanPressed(code) {
    humanUntil = Date.now() + HUMAN_IDLE_MS;
    var w = frameWindow();
    if (!w) return;
    // let go of every direction except one the human is now pressing themselves:
    // sending them a keyup for a key they hold would fight their steering
    ['up', 'down', 'left', 'right'].forEach(function (d) {
      if (!held[d]) return;
      if (KEY[d] === code) held[d] = false; // theirs now; their own keyup will clear it
      else setDir(w, d, false);
    });
  }

  function watchKeys() {
    var w = frameWindow();
    if (!w || !w.document) return;
    try {
      if (w.document.__ggdodge) return;
      w.document.__ggdodge = true;
      w.document.addEventListener('keydown', function (ev) {
        if (injecting) return;         // our own steering, not the human
        humanPressed(ev.keyCode);
      }, true);
      w.document.addEventListener('pointerdown', function () {
        // clicking is firing, not steering: leave the dodge on
      }, true);
    } catch (e) {}
  }

  function setOn(v) {
    on = !!v;
    var w = frameWindow();
    if (on) {
      watchKeys();
      if (!timer) timer = setInterval(tick, TICK_MS);
    } else {
      if (timer) { clearInterval(timer); timer = null; }
      if (w) releaseAll(w);
    }
    try { localStorage.setItem(STORAGE_KEY, on ? '1' : '0'); } catch (e) {}
  }

  window.GGDodge = {
    isOn: function () { return on; },
    setOn: setOn,
    _peek: function () { return { on: on, humanUntil: humanUntil, held: held, commit: commit }; },
    mount: function () {
      var head = document.getElementById('barhead');
      if (!head || document.getElementById('adodge')) return;
      var label = document.createElement('label');
      label.id = 'adodge';
      label.title = 'Steers the ship away from bullets, meteors and enemy ships. Stops the moment you press a key, and takes over again after 2 quiet seconds.';
      label.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:13px;color:var(--accent,#5ad0e6);cursor:pointer;';
      var box = document.createElement('input');
      box.type = 'checkbox';
      box.style.cursor = 'pointer';
      label.appendChild(box);
      label.appendChild(document.createTextNode('auto-dodge: I steer clear of bullets, you aim and fire'));
      label.addEventListener('click', function (e) { e.stopPropagation(); });
      var aim = document.getElementById('aaim');
      var toggle = head.querySelector('.toggle');
      head.insertBefore(label, aim ? aim.nextSibling : (toggle || null));
      var saved = '0';
      try { saved = localStorage.getItem(STORAGE_KEY) || '0'; } catch (e) {}
      box.checked = saved === '1';
      setOn(box.checked);
      box.addEventListener('change', function () { setOn(box.checked); });
    }
  };
})();
