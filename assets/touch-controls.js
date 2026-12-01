/* GGTouch - on-screen touch controls for the play pages.
 *
 * Shows a D-pad and action buttons over the game on touch devices
 * (pointer: coarse) or with ?touch=1 in the URL. Buttons dispatch real
 * KeyboardEvents into the game iframe, and each page maps its own keys:
 *
 *   GGTouch.mount({
 *     frameId: 'gameframe',
 *     dpad: 'arrows',                       // ArrowUp/Down/Left/Right
 *     buttons: [{ label: 'A', key: ' ', code: 'Space', keyCode: 32 }],
 *     fire: true,                           // asteroid: aim + hold-to-fire
 *   });
 */
(function () {
  'use strict';

  var ARROWS = {
    up: { label: '\u25B2', key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
    down: { label: '\u25BC', key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
    left: { label: '\u25C0', key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
    right: { label: '\u25B6', key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 }
  };

  function shouldShow() {
    if (/[?&]touch=1/.test(location.search)) return true;
    if (/[?&]touch=0/.test(location.search)) return false;
    return !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  }

  var CSS =
    '.ggtouch{position:fixed;left:0;right:0;bottom:34px;z-index:60;pointer-events:none;' +
    'display:flex;justify-content:space-between;align-items:flex-end;padding:0 14px;' +
    'font-family:inherit;user-select:none;-webkit-user-select:none}' +
    '.ggtouch *{touch-action:none}' +
    '.ggtouch-pad{display:grid;grid-template-columns:repeat(3,54px);grid-template-rows:repeat(3,54px);gap:6px;pointer-events:auto}' +
    '.ggtouch-actions{display:flex;align-items:flex-end;gap:12px;pointer-events:auto}' +
    '.ggtouch-btn{width:54px;height:54px;border-radius:14px;border:1px solid rgba(255,255,255,.25);' +
    'background:rgba(20,24,32,.55);color:#e8ecf1;font-size:20px;font-weight:700;' +
    'display:flex;align-items:center;justify-content:center;backdrop-filter:blur(2px)}' +
    '.ggtouch-btn.big{width:74px;height:74px;border-radius:50%;font-size:16px}' +
    '.ggtouch-btn.on{background:rgba(90,140,255,.55);border-color:rgba(160,190,255,.8)}' +
    '.ggtouch-btn:active{background:rgba(90,140,255,.55)}' +
    '.ggtouch-gap{visibility:hidden}';

  function sendKey(frame, type, def) {
    var w;
    try { w = frame.contentWindow; } catch (e) { return; }
    if (!w) return;
    var ev = new w.KeyboardEvent(type, { key: def.key, code: def.code, bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'keyCode', { value: def.keyCode });
    Object.defineProperty(ev, 'which', { value: def.keyCode });
    w.document.dispatchEvent(ev);
  }

  // --- asteroid: aim at the nearest target, then hold the mouse down ---
  function gameCanvas(frame) {
    try { return frame.contentWindow.document.querySelector('canvas'); } catch (e) { return null; }
  }

  function canvasPoint(frame, gx, gy) {
    var canvas = gameCanvas(frame);
    if (!canvas) return null;
    var r = canvas.getBoundingClientRect();
    return {
      canvas: canvas,
      x: r.left + (gx / canvas.width) * r.width,
      y: r.top + (gy / canvas.height) * r.height
    };
  }

  function nearestTarget(frame) {
    var w = frame.contentWindow;
    var A = w.__asteroid;
    if (!A || !A.game) return null;
    var scene;
    try { scene = A.game.getScene(); } catch (e) { return null; }
    if (!scene || !scene.children) return null;
    var player = null;
    var list = scene.children.list;
    var i, s;
    for (i = 0; i < list.length; i++) {
      s = list[i];
      if (s && s.visible && s.frame && s.frame.name === 'playerShip2_green.png') { player = s; break; }
    }
    if (!player) return null;
    var best = null;
    var bestD = Infinity;
    for (i = 0; i < list.length; i++) {
      s = list[i];
      if (!s || !s.visible || !s.frame) continue;
      var name = s.frame.name || '';
      if (!/^(spaceShips_00[135]|meteor)/.test(name)) continue;
      if (s.x < -100 || s.y < -100 || s.x > 2100 || s.y > 1200) continue;
      var d = (s.x - player.x) * (s.x - player.x) + (s.y - player.y) * (s.y - player.y);
      if (d < bestD) { bestD = d; best = s; }
    }
    if (!player) return null;
    if (best) return { x: best.x, y: best.y };
    // No target: fire where the ship faces.
    var rot = player.rotation || 0;
    return { x: player.x + Math.cos(rot) * 200, y: player.y + Math.sin(rot) * 200 };
  }

  function pointer(frame, type, gx, gy) {
    var w = frame.contentWindow;
    var p = canvasPoint(frame, gx, gy);
    if (!p) return;
    var init = { clientX: p.x, clientY: p.y, bubbles: true, cancelable: true, button: 0 };
    if (type === 'down') {
      p.canvas.dispatchEvent(new w.MouseEvent('pointerdown', init));
      p.canvas.dispatchEvent(new w.MouseEvent('mousedown', init));
    } else if (type === 'move') {
      p.canvas.dispatchEvent(new w.MouseEvent('pointermove', init));
      p.canvas.dispatchEvent(new w.MouseEvent('mousemove', init));
    } else {
      p.canvas.dispatchEvent(new w.MouseEvent('pointerup', init));
      p.canvas.dispatchEvent(new w.MouseEvent('mouseup', init));
    }
  }

  function mount(cfg) {
    if (!shouldShow()) return;
    var frame = document.getElementById(cfg.frameId || 'gameframe');
    if (!frame) return;

    var style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    var root = document.createElement('div');
    root.className = 'ggtouch';

    // D-pad
    var pad = document.createElement('div');
    pad.className = 'ggtouch-pad';
    var order = ['up', 'left', 'right', 'down'];
    var cells = { up: 2, left: 4, right: 6, down: 8 };
    for (var i = 1; i <= 9; i++) {
      var name = null;
      for (var j = 0; j < order.length; j++) { if (cells[order[j]] === i) name = order[j]; }
      if (!name) { var gap = document.createElement('div'); gap.className = 'ggtouch-gap'; pad.appendChild(gap); continue; }
      pad.appendChild(makeButton(frame, ARROWS[name], false));
    }
    root.appendChild(pad);

    // Action buttons
    var actions = document.createElement('div');
    actions.className = 'ggtouch-actions';
    (cfg.buttons || []).forEach(function (def) {
      actions.appendChild(makeButton(frame, def, !!def.big));
    });
    if (cfg.fire) actions.appendChild(makeFireButton(frame));
    root.appendChild(actions);

    document.body.appendChild(root);

    // Stay out of the way while the Run stats panel is open.
    var bar = document.getElementById('bar');
    if (bar && window.MutationObserver) {
      var sync = function () { root.style.display = bar.classList.contains('open') ? 'none' : ''; };
      new MutationObserver(sync).observe(bar, { attributes: true, attributeFilter: ['class'] });
      sync();
    }
  }

  function makeButton(frame, def, big) {
    var b = document.createElement('div');
    b.className = 'ggtouch-btn' + (big ? ' big' : '');
    b.textContent = def.label;
    var down = function (e) {
      e.preventDefault();
      if (e.pointerId !== undefined && b.setPointerCapture) { try { b.setPointerCapture(e.pointerId); } catch (err) {} }
      b.classList.add('on');
      sendKey(frame, 'keydown', def);
    };
    var up = function (e) {
      if (e) e.preventDefault();
      b.classList.remove('on');
      sendKey(frame, 'keyup', def);
    };
    b.addEventListener('pointerdown', down, { passive: false });
    b.addEventListener('pointerup', up, { passive: false });
    b.addEventListener('pointercancel', up, { passive: false });
    b.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    return b;
  }

  function makeFireButton(frame) {
    var b = document.createElement('div');
    b.className = 'ggtouch-btn big';
    b.textContent = 'FIRE';
    var aiming = null;
    var aimAndPress = function () {
      var t = nearestTarget(frame);
      if (!t) return;
      pointer(frame, 'move', t.x, t.y);
    };
    var down = function (e) {
      e.preventDefault();
      if (e.pointerId !== undefined && b.setPointerCapture) { try { b.setPointerCapture(e.pointerId); } catch (err) {} }
      b.classList.add('on');
      var t = nearestTarget(frame) || { x: 960, y: 300 };
      pointer(frame, 'move', t.x, t.y);
      pointer(frame, 'down', t.x, t.y);
      aiming = setInterval(aimAndPress, 250); // track targets while held
    };
    var up = function (e) {
      if (e) e.preventDefault();
      b.classList.remove('on');
      if (aiming) { clearInterval(aiming); aiming = null; }
      pointer(frame, 'up', 0, 0);
    };
    b.addEventListener('pointerdown', down, { passive: false });
    b.addEventListener('pointerup', up, { passive: false });
    b.addEventListener('pointercancel', up, { passive: false });
    b.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    return b;
  }

  window.GGTouch = { mount: mount };
})();
