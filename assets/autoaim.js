/* v9: picks the ship it can hit soonest instead of the nearest one, and holds fire
   when the shot is past the bullet's reach, so fewer shots are wasted.
   v8: no latch on the game's run-over flag, so a second run in the same tab still aims.
   v7: the bullet speed is measured from the bullets themselves.
   v6 timed each laser between consecutive ticks, which reads high: a tick where the
   game did not update moves nothing, and skipping those samples leaves only the
   moving ticks, so the mean came out well above the true speed. v7 times a laser
   from the first tick it was seen over at least 80 ms, which counts the quiet
   ticks in the denominator.
   v5 read the physics body velocity of the player's lasers, but this game moves
   bullets by hand each update and their bodies carry no velocity, so that read
   always came back empty and the aim silently fell back to a hard-coded 880 px/s.
   The page really runs them at 15 px per update, which at the frame rate it
   actually achieves is nearer 750 px/s, so every lead was about 14 percent short.
   v6 times a laser's own displacement between two ticks, which is right on any
   build and at any frame rate.

   v5: aims where the enemy will be, not where it is.
   Changes from v3:
   - bullet speed is measured from the player's own live lasers and falls back to
     880 px/s scaled by the canvas width (880 at the game's 1920 px view), so it is
     right at every render size instead of a hard-coded number;
   - velocity is tracked per enemy sprite with a short history and smoothed, so
     switching to a different nearest enemy no longer drops the lead to zero;
   - the lead time is solved iteratively from the muzzle (where the bullet actually
     leaves the ship) instead of once from the ship's centre;
   - a jump bigger than 120 px between samples is treated as a teleport and ignored;
   - re-aims at 30 Hz instead of ~17 Hz.
   Auto-aim for Asteroid Capitalist (play page).
   A setting the player toggles: it aims and fires at the nearest enemy ship
   automatically, so the human only steers (WASD / arrow keys / touch stick).
   Works entirely through the game's normal input path: it reads enemy
   positions from the running Phaser scene and dispatches synthetic
   pointermove / pointerdown events on the game canvas, the same events a
   real mouse would make. No game code is modified. */
(function () {
  var STORAGE_KEY = 'gga_asteroid_autoaim';
  var TICK_MS = 33;
  var BASE_SPEED = 880;      // px/s measured from the player's lasers at the 1920 px view
  var BASE_WIDTH = 1920;
  var MAX_LEAD = 1.5;        // s
  var MAX_JUMP = 120;        // px between samples before we call it a teleport
  var MAX_RANGE = 1100;      // px: a shot past this cannot reach before the bullet dies
  var SMOOTH = 0.85;         // weight of the newest sample in the velocity estimate
  var timer = null;
  var hist = new Map();      // sprite -> {x, y, t, vx, vy}
  var measuredSpeed = 0;
  var speedSamples = 0;
  var laserHist = new Map();   // laser sprite -> {x, y, t}

  function frameWindow() {
    var f = document.getElementById('gameframe');
    try { return f ? f.contentWindow : null; } catch (e) { return null; }
  }

  function fireEvent(w, canvas, type, cx, cy, buttons) {
    var opts = {
      bubbles: true, cancelable: true, view: w,
      clientX: cx, clientY: cy,
      pointerId: 1, button: 0, buttons: buttons
    };
    var ev;
    try { ev = new w.PointerEvent(type, opts); }
    catch (e) { ev = new w.MouseEvent(type, opts); }
    canvas.dispatchEvent(ev);
  }

  function release(w) {
    var A = w.__asteroid;
    var pp = A && A.store && A.store.mouse && A.store.mouse.phaserPointer;
    if (pp && pp.isDown) {
      var canvas = w.document.querySelector('canvas');
      if (canvas) {
        fireEvent(w, canvas, 'pointerup', pp.position.x, pp.position.y, 0);
        fireEvent(w, canvas, 'mouseup', pp.position.x, pp.position.y, 0);
      }
    }
  }

  function scene(w) {
    var A = w.__asteroid;
    if (!A || !A.app) return null;
    try {
      return A.app.scene.getScene('game_world') || A.app.scene.getScene('game_game') || null;
    } catch (e) { return null; }
  }

  // Bullet speed: time a live laser's own displacement between ticks. This game
  // moves bullets by hand (15 px per update), so there is no body velocity to read.
  function measureSpeed(sc, now) {
    if (!sc || !sc.children) return;
    var seen = [];
    sc.children.list.forEach(function (c) {
      if (!c || !c.active || !c.texture || c.texture.key !== 'laser') return;
      seen.push(c);
      var first = laserHist.get(c);
      if (!first) { laserHist.set(c, { x: c.x, y: c.y, t: now }); return; }
      var dt = (now - first.t) / 1000;
      if (dt < 0.08 || dt > 0.6) return;
      var d = Math.sqrt((c.x - first.x) * (c.x - first.x) + (c.y - first.y) * (c.y - first.y));
      if (d < 5) return;
      var s = d / dt;
      if (s > 100 && s < 3000) {
        measuredSpeed = measuredSpeed ? measuredSpeed * 0.8 + s * 0.2 : s;
        speedSamples++;
      }
    });
    if (laserHist.size > seen.length) {
      laserHist.forEach(function (v, k) {
        var live = false;
        for (var i = 0; i < seen.length; i++) { if (seen[i] === k) { live = true; break; } }
        if (!live) laserHist.delete(k);
      });
    }
  }

  function bulletSpeed(w, canvas, sc) {
    if (measuredSpeed) return measuredSpeed;
    return BASE_SPEED * (canvas.width / BASE_WIDTH);
  }

  // Pick the ship we can actually hit soonest, not merely the closest one: a fast
  // target crossing at close range takes a long lead and usually misses, while a
  // slower one a bit further out is a cheap hit. Shots past the bullet's reach are
  // not fired at all, so the shot count is not padded with impossible ones.
  function bestTarget(w, sc, now, speed) {
    var A = w.__asteroid;
    if (!A || !A.store || !A.store.player) return null;
    if (!sc || !sc.children) return null;
    var p = A.store.player.getPosition();
    if (!p || (p.x === -500 && p.y === -500)) return null; // parked: menu, dead, or run over
    var best = null, bestT = Infinity;
    sc.children.list.forEach(function (k) {
      if (!k || !k.active || !k.visible || !k.texture || k.texture.key !== 'ship') return;
      var dx = k.x - p.x, dy = k.y - p.y;
      var d = Math.sqrt(dx * dx + dy * dy);
      if (d <= 25) return;                     // the player's own sprite
      if (d > MAX_RANGE) return;
      var v = track(k, now);
      var t = 0;
      for (var i = 0; i < 3; i++) {
        var ax = k.x + v.vx * t, ay = k.y + v.vy * t;
        var dd = Math.sqrt((ax - p.x) * (ax - p.x) + (ay - p.y) * (ay - p.y));
        t = Math.min(dd / speed, MAX_LEAD);
      }
      if (t < bestT) { bestT = t; best = k; }
    });
    return best ? { ship: best, player: p, t: bestT } : null;
  }

  // Velocity for this sprite, from its own history; smoothed, teleports ignored.
  function track(target, now) {
    var prev = hist.get(target);
    if (!prev) {
      hist.set(target, { x: target.x, y: target.y, t: now, vx: 0, vy: 0 });
      return { vx: 0, vy: 0 };
    }
    var dt = (now - prev.t) / 1000;
    var dx = target.x - prev.x, dy = target.y - prev.y;
    if (dt < 0.008 || dt > 0.4) {
      hist.set(target, { x: target.x, y: target.y, t: now, vx: prev.vx, vy: prev.vy });
      return { vx: prev.vx, vy: prev.vy };
    }
    var step = Math.sqrt(dx * dx + dy * dy);
    if (step > MAX_JUMP) { // teleport or respawn: keep the old estimate, reset the anchor
      hist.set(target, { x: target.x, y: target.y, t: now, vx: prev.vx, vy: prev.vy });
      return { vx: prev.vx, vy: prev.vy };
    }
    var vx = SMOOTH * (dx / dt) + (1 - SMOOTH) * prev.vx;
    var vy = SMOOTH * (dy / dt) + (1 - SMOOTH) * prev.vy;
    hist.set(target, { x: target.x, y: target.y, t: now, vx: vx, vy: vy });
    return { vx: vx, vy: vy };
  }

  function tick() {
    var w = frameWindow();
    if (!w) return;
    // A finished run leaves __asteroid_result set for the rest of the page load, so it
    // cannot be a latch: stop only while the ship is actually out of play, or the aimer
    // is dead for every run after the first in the same tab.
    var A0 = w.__asteroid;
    var pl0 = A0 && A0.store && A0.store.player;
    var pos0 = pl0 ? pl0.getPosition() : null;
    if (!pos0 || (pos0.x === -500 && pos0.y === -500)) { release(w); hist.clear(); return; }
    var sc = scene(w);
    var canvas = w.document.querySelector('canvas');
    if (!canvas) return;
    var now = (w.performance || performance).now();
    measureSpeed(sc, now);
    var speed = bulletSpeed(w, canvas, sc);
    var hit = bestTarget(w, sc, now, speed);
    if (!hit) { release(w); hist.clear(); return; }
    var target = hit.ship;
    var v = track(target, now);

    // Shoot from the muzzle, not the hull centre.
    var sx = hit.player.x, sy = hit.player.y;
    var ship = w.__asteroid.store.player;
    var angle = (ship && ship.getRotation) ? ship.getRotation() : 0;
    var nose = 26; // px ahead of the hull centre, roughly where the laser spawns
    sx += Math.cos(angle) * nose;
    sy += Math.sin(angle) * nose;

    // Lead time depends on the distance to the aim point, so solve it twice.
    var t = 0;
    for (var i = 0; i < 3; i++) {
      var ax = target.x + v.vx * t, ay = target.y + v.vy * t;
      var d = Math.sqrt((ax - sx) * (ax - sx) + (ay - sy) * (ay - sy));
      t = Math.min(d / speed, MAX_LEAD);
    }
    var aimX = target.x + v.vx * t, aimY = target.y + v.vy * t;

    // World coordinates map 1:1 onto the canvas's internal pixels; scale to client coords.
    var r = canvas.getBoundingClientRect();
    var cx = r.left + aimX * (r.width / canvas.width);
    var cy = r.top + aimY * (r.height / canvas.height);
    fireEvent(w, canvas, 'pointermove', cx, cy, 1);
    fireEvent(w, canvas, 'mousemove', cx, cy, 1);
    var A = w.__asteroid;
    var pp = A && A.store && A.store.mouse && A.store.mouse.phaserPointer;
    if (!pp || !pp.isDown) {
      fireEvent(w, canvas, 'pointerdown', cx, cy, 1);
      fireEvent(w, canvas, 'mousedown', cx, cy, 1);
    }
  }

  function setOn(on) {
    var w = frameWindow();
    if (on && !timer) {
      timer = setInterval(tick, TICK_MS);
    } else if (!on && timer) {
      clearInterval(timer);
      timer = null;
      hist.clear();
      if (w) release(w);
    }
    try { localStorage.setItem(STORAGE_KEY, on ? '1' : '0'); } catch (e) {}
  }

  window.GGAim = {
    _speed: function () { return { measured: Math.round(measuredSpeed), samples: speedSamples }; },
    mount: function () {
      var head = document.getElementById('barhead');
      if (!head || document.getElementById('aaim')) return;
      var label = document.createElement('label');
      label.id = 'aaim';
      label.title = 'Aims and shoots the nearest enemy for you; you just steer.';
      label.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:13px;color:var(--accent,#5ad0e6);cursor:pointer;';
      var box = document.createElement('input');
      box.type = 'checkbox';
      box.style.cursor = 'pointer';
      label.appendChild(box);
      label.appendChild(document.createTextNode('auto-aim: I shoot the nearest enemy, you steer'));
      label.addEventListener('click', function (e) { e.stopPropagation(); });
      var toggle = head.querySelector('.toggle');
      head.insertBefore(label, toggle || null);
      var saved = '0';
      try { saved = localStorage.getItem(STORAGE_KEY) || '0'; } catch (e) {}
      box.checked = saved === '1';
      setOn(box.checked);
      box.addEventListener('change', function () { setOn(box.checked); });
    }
  };
})();
