// Harness for the Asteroid Capitalist auto-aim. Compares the old aim (v3, fixed
// 880 px/s lead, 60 ms tick, velocity only when the same sprite stays nearest)
// with the new one (v4: speed measured at runtime, per-sprite velocity history,
// iterative lead, 40 ms tick).
//
// Model: 1920x1080 field, 6 enemies bouncing in the upper part of the screen, a
// player drifting along the bottom, one shot every 200 ms. Bullets travel at a
// true speed; each strategy *believes* a speed when it computes lead. Everything
// is deterministic per seed.

const W = 1920, H = 1080, ENEMY_R = 32, FIRE_MS = 200;
const BLEND = Number(process.env.BLEND || 0.85);   // weight on the newest sample
const TICK4 = Number(process.env.TICK4 || 33);

function rng(seed) {
  let s = seed >>> 0;
  return function () {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeWorld(seed, speedLo, speedHi, nEnemies) {
  const r = rng(seed);
  const enemies = [];
  for (let i = 0; i < nEnemies; i++) {
    const a = r() * Math.PI * 2, sp = speedLo + r() * (speedHi - speedLo);
    enemies.push({
      x: 100 + r() * (W - 200), y: 100 + r() * (H * 0.55),
      vx: Math.cos(a) * sp, vy: Math.sin(a) * sp
    });
  }
  return { enemies, t: 0, player: { x: W / 2, y: H * 0.85 } };
}

function stepEnemies(world, dt) {
  for (const e of world.enemies) {
    e.x += e.vx * dt; e.y += e.vy * dt;
    if (e.x < 40 || e.x > W - 40) { e.vx *= -1; e.x = Math.min(W - 40, Math.max(40, e.x)); }
    if (e.y < 40 || e.y > H * 0.7) { e.vy *= -1; e.y = Math.min(H * 0.7, Math.max(40, e.y)); }
  }
  world.player.x = W / 2 + Math.sin(world.t / 3.1) * 420;
  world.player.y = H * 0.85 + Math.sin(world.t / 2.3) * 60;
}

function nearest(world) {
  let best = null, bd = Infinity;
  for (const e of world.enemies) {
    const d = (e.x - world.player.x) ** 2 + (e.y - world.player.y) ** 2;
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}

// ---- aim strategies -------------------------------------------------------
function aimV3(state, world, now, believed) {
  const tgt = nearest(world);
  if (!tgt) return null;
  let vx = 0, vy = 0;
  if (state.lastShip === tgt && state.lastPos && now - state.lastAt < 500 && now - state.lastAt > 15) {
    const dt = (now - state.lastAt) / 1000;
    vx = (tgt.x - state.lastPos.x) / dt;
    vy = (tgt.y - state.lastPos.y) / dt;
  }
  state.lastShip = tgt; state.lastPos = { x: tgt.x, y: tgt.y }; state.lastAt = now;
  const dx = tgt.x - world.player.x, dy = tgt.y - world.player.y;
  const lead = Math.min(Math.sqrt(dx * dx + dy * dy) / believed, 1.5);
  return { x: tgt.x + vx * lead, y: tgt.y + vy * lead };
}

function aimV4(state, world, now, believed) {
  const tgt = nearest(world);
  if (!tgt) return null;
  const prev = state.hist.get(tgt);
  let vx = 0, vy = 0;
  if (prev) {
    const dt = (now - prev.t) / 1000;
    const dx = tgt.x - prev.x, dy = tgt.y - prev.y;
    if (dt >= 0.008 && dt <= 0.4 && Math.hypot(dx, dy) <= 120) {
      vx = BLEND * (dx / dt) + (1 - BLEND) * prev.vx;
      vy = BLEND * (dy / dt) + (1 - BLEND) * prev.vy;
    } else { vx = prev.vx; vy = prev.vy; }
  }
  state.hist.set(tgt, { x: tgt.x, y: tgt.y, t: now, vx, vy });
  let t = 0;
  for (let i = 0; i < 3; i++) {
    const ax = tgt.x + vx * t, ay = tgt.y + vy * t;
    const d = Math.hypot(ax - world.player.x, ay - world.player.y);
    t = Math.min(d / believed, 1.5);
  }
  return { x: tgt.x + vx * t, y: tgt.y + vy * t };
}

// ---- simulation -----------------------------------------------------------
function run(strategy, seed, speedLo, speedHi, trueSpeed, believed, nEnemies) {
  const world = makeWorld(seed, speedLo, speedHi, nEnemies || 6);
  const state = { lastShip: null, lastPos: null, lastAt: -1e9, hist: new Map() };
  const tickMs = strategy === 'v3' ? 60 : TICK4;
  const aimFn = strategy === 'v3' ? aimV3 : aimV4;
  let aim = null, nextAim = 0, nextShot = 0, shots = 0, hits = 0;
  const bullets = [];
  const dt = 0.001;
  const total = 120;
  for (let ms = 0; ms < total * 1000; ms += 1) {
    const now = ms;
    world.t = ms / 1000;
    stepEnemies(world, dt);
    if (now >= nextAim) { aim = aimFn(state, world, now, believed); nextAim = now + tickMs; }
    if (now >= nextShot && aim) {
      shots++;
      const dx = aim.x - world.player.x, dy = aim.y - world.player.y;
      const d = Math.hypot(dx, dy) || 1;
      bullets.push({ x: world.player.x, y: world.player.y, vx: dx / d * trueSpeed, vy: dy / d * trueSpeed, life: 1.5 });
      nextShot = now + FIRE_MS;
    }
    for (let i = bullets.length - 1; i >= 0; i--) {
      const b = bullets[i];
      b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
      let hit = false;
      for (const e of world.enemies) {
        if (Math.hypot(e.x - b.x, e.y - b.y) <= ENEMY_R) { hit = true; break; }
      }
      if (hit) { hits++; bullets.splice(i, 1); }
      else if (b.life <= 0 || b.x < 0 || b.x > W || b.y < 0 || b.y > H) bullets.splice(i, 1);
    }
  }
  return { shots, hits, rate: shots ? hits / shots : 0 };
}

const bands = [
  ['slow   60-150 px/s', 60, 150],
  ['medium 150-260 px/s', 150, 260],
  ['fast   260-400 px/s', 260, 400]
];
const seeds = 12;

function table(title, trueSpeed, enemies) {
  console.log(title);
  console.log('strategy  band                 shots  hits  hit-rate');
  for (const [label, lo, hi] of bands) {
    for (const s of ['v3', 'v4']) {
      let shots = 0, hits = 0; const rates = [];
      for (let i = 1; i <= seeds; i++) {
        // v3 always assumes the 880 px/s the old code hard-codes; v4 measures.
        const believed = s === 'v3' ? 880 : trueSpeed;
        const r = run(s, i * 7919, lo, hi, trueSpeed, believed, enemies);
        shots += r.shots; hits += r.hits; rates.push(r.rate);
      }
      const mean = rates.reduce((a, b) => a + b, 0) / rates.length;
      const sd = Math.sqrt(rates.reduce((a, b) => a + (b - mean) ** 2, 0) / rates.length);
      console.log(`${s.padEnd(9)} ${label.padEnd(20)} ${String(shots).padStart(5)} ${String(hits).padStart(5)}   ${(100 * hits / shots).toFixed(1)}%  (mean ${(100 * mean).toFixed(1)}% ±${(100 * sd).toFixed(1)})`);
    }
  }
  console.log('');
}

table('== bullets really travel 880 px/s: the value v3 hard-codes', 880, 6);
table('== bullets really travel 600 px/s (smaller render width, same game)', 600, 6);
table('== 880 px/s, 12 enemies on screen: lots of target switching', 880, 12);
