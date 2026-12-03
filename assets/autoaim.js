/* Auto-aim for Asteroid Capitalist (play page).
   A setting the player toggles: it aims and fires at the nearest enemy ship
   automatically, so the human only steers (WASD / arrow keys / touch stick).
   Works entirely through the game's normal input path: it reads enemy
   positions from the running Phaser scene and dispatches synthetic
   pointermove / pointerdown events on the game canvas, the same events a
   real mouse would make. No game code is modified. */
(function () {
  var STORAGE_KEY = 'gga_asteroid_autoaim';
  var TICK_MS = 60;
  var timer = null;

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

  function nearestEnemy(w) {
    var A = w.__asteroid;
    if (!A || !A.app || !A.store || !A.store.player) return null;
    var scene = null;
    try {
      scene = A.app.scene.scenes.find(function (s) { return s.scene && s.scene.key === 'game_world'; });
    } catch (e) { return null; }
    if (!scene || !scene.children) return null;
    var p = A.store.player.getPosition();
    if (!p || (p.x === -500 && p.y === -500)) return null; // parked: menu, dead, or run over
    var best = null, bestD = Infinity;
    scene.children.list.forEach(function (k) {
      if (!k || !k.active || !k.visible || !k.texture || k.texture.key !== 'ship') return;
      var dx = k.x - p.x, dy = k.y - p.y;
      var d = dx * dx + dy * dy;
      if (d > 25 && d < bestD) { bestD = d; best = k; } // d>25 skips the player's own sprite
    });
    return best;
  }

  function tick() {
    var w = frameWindow();
    if (!w) return;
    if (w.__asteroid_result) { release(w); return; } // run over: stop holding fire
    var target = nearestEnemy(w);
    if (!target) { release(w); return; }
    var canvas = w.document.querySelector('canvas');
    if (!canvas) return;
    // World coordinates map 1:1 onto the canvas's internal pixels; scale to client coords.
    var r = canvas.getBoundingClientRect();
    var cx = r.left + target.x * (r.width / canvas.width);
    var cy = r.top + target.y * (r.height / canvas.height);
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
      if (w) release(w);
    }
    try { localStorage.setItem(STORAGE_KEY, on ? '1' : '0'); } catch (e) {}
  }

  window.GGAim = {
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
