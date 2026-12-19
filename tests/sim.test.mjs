// Headless simulation tests (no DOM): node tests/sim.test.mjs
// Covers stability, the paper's fear/repulsion response, the bark extension,
// flock metrics, fence behaviour, level solvability via the paper's Pdrive
// heuristic, and win/lose flow.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Game, STATUS } from '../src/sim/game.js';
import { LEVELS, levelAt } from '../src/sim/levels.js';
import { generateLevel } from '../src/sim/generator.js';
import { computeAutoInput, computeDrivePoint } from '../src/sim/herd.js';
import { makeRng } from '../src/core/vec2.js';
import { directionOf, stepDirection } from '../src/anim/direction.js';
import { DogLife, SheepLife } from '../src/anim/life.js';
import { createWorld, inPen, penCentre } from '../src/sim/world.js';
import { makeParams } from '../src/sim/params.js';
import { createSheep } from '../src/sim/sheep.js';
import { stepFlock } from '../src/sim/flock.js';
import { createDog, stepDog } from '../src/sim/dog.js';
import { Grid } from '../src/sim/spatial.js';
import { ASSETS } from '../src/render/sprites.js';
import { SOUND_PATHS } from '../src/ui/audio.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DT = 1 / 60;
let passed = 0;
const failures = [];

function test(name, fn) {
  const t0 = Date.now();
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}  (${Date.now() - t0} ms)`);
  } catch (err) {
    failures.push({ name, err });
    console.log(`FAIL  ${name}\n      ${err.message}`);
  }
}

/** Minimal headless rig so we can craft flock scenarios directly. */
function rig({ level = LEVELS[0], seed = 99, params = {} } = {}) {
  const rng = makeRng(seed);
  const world = createWorld(level);
  const p = makeParams({ ...level.params, ...params, barkCooldown: level.barkCooldown });
  const sheep = [];
  const dog = createDog(level.dogStart.x, level.dogStart.y);
  dog.cooldownMax = p.barkCooldown;
  const grid = new Grid(Math.max(96, p.perception * 0.8));
  const state = { world, sheep, dog, params: p, rng, grid, bark: 0 };
  return { rng, world, p, sheep, dog, state };
}

function step(state, n, _input) {
  for (let i = 0; i < n; i++) {
    state.world.time += DT;
    // dog kinematics without input bias unless provided
    stepFlock(state, DT);
  }
}

/** Distance from a point to a segment (used by the generator fairness test). */
function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy || 1;
  let t = ((px - ax) * dx + (py - ay) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

// ---------------------------------------------------------------- stability
test('stability: 30 s of flocking produces no NaN and stays in bounds', () => {
  const g = new Game(4, { seed: 7 }); // level 5, 56 sheep, wind + mud
  g.start();
  for (let i = 0; i < 60 * 30; i++) g.update(DT, { target: { x: 900, y: 500 } });
  for (const s of g.sheep) {
    assert.ok(Number.isFinite(s.x) && Number.isFinite(s.y), 'sheep position finite');
    assert.ok(Number.isFinite(s.h) && Number.isFinite(s.panic), 'sheep heading/panic finite');
    assert.ok(s.x >= 0 && s.x <= g.world.w && s.y >= 0 && s.y <= g.world.h, 'sheep inside world');
    assert.ok(s.panic >= 0 && s.panic <= 1, 'panic clamped');
  }
  for (const o of g.world.obstacles) {
    for (const s of g.sheep) {
      const d = Math.hypot(s.x - o.x, s.y - o.y);
      assert.ok(d >= o.r + g.params.rSheep - 1.5, `sheep ${s.id} not inside obstacle (d=${d.toFixed(1)})`);
    }
  }
  assert.ok(Number.isFinite(g.metrics.cohesion) && Number.isFinite(g.metrics.polarization));
});

// ------------------------------------------------------------- fear response
test('fear: sheep inside R_D are pushed away, sheep outside are unaffected', () => {
  const level = { ...LEVELS[0], obstacles: [], pen: { x: 5000, y: 5000, w: 10, h: 10 } };
  const { p, sheep, dog, state } = rig({ level, params: { noise: 0 } });
  // one sheep 50 units from the dog, one 400 units away
  const near = createSheep(dog.x + 50, dog.y, makeRng(1), Math.PI);
  const far = createSheep(dog.x + 400, dog.y + 300, makeRng(2), 0);
  sheep.push(near, far);
  const d0 = Math.hypot(near.x - dog.x, near.y - dog.y);
  step(state, 30);
  const d1 = Math.hypot(near.x - dog.x, near.y - dog.y);
  assert.ok(d1 > d0 + 8, `near sheep should flee (d0=${d0.toFixed(1)} d1=${d1.toFixed(1)})`);
  assert.ok(Math.hypot(far.x - dog.x, far.y - dog.y) > 380, 'far sheep stays far');
  assert.ok(near.panic > 0.05, `panic raised by dog (${near.panic.toFixed(2)})`);
  assert.ok(p.fearRadius > 0);
});

test('fear: 12 sheep within R_D all move away from the dog', () => {
  const level = { ...LEVELS[0], obstacles: [], pen: { x: 5000, y: 5000, w: 10, h: 10 } };
  const { sheep, dog, state } = rig({ level });
  const rng = makeRng(5);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    sheep.push(createSheep(dog.x + Math.cos(a) * 60, dog.y + Math.sin(a) * 60, rng));
  }
  const before = sheep.map((s) => Math.hypot(s.x - dog.x, s.y - dog.y));
  step(state, 25);
  let moved = 0;
  sheep.forEach((s, i) => {
    if (Math.hypot(s.x - dog.x, s.y - dog.y) > before[i] + 4) moved++;
  });
  assert.ok(moved >= 10, `at least 10/12 sheep fled, got ${moved}`);
});

// --------------------------------------------------------------------- bark
test('bark: larger displacement than no-bark, and cooldown blocks re-bark', () => {
  function measure(useBark) {
    const level = { ...LEVELS[0], obstacles: [], pen: { x: 5000, y: 5000, w: 10, h: 10 } };
    const { sheep, dog, state } = rig({ level, params: { noise: 0 }, seed: 4242 });
    const r2 = makeRng(4242);
    // ring of sheep at ~ 1.6 * fearRadius: outside base radius, inside bark radius
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      sheep.push(createSheep(dog.x + Math.cos(a) * 150, dog.y + Math.sin(a) * 150, r2));
    }
    const before = sheep.map((s) => Math.hypot(s.x - dog.x, s.y - dog.y));
    if (useBark) {
      state.params.barkCooldown;
      dog.cooldown = 0;
      dog.barkBoost = 1; // what tryBark sets
      dog.cooldown = dog.cooldownMax;
    }
    step(state, 40);
    return sheep.map((s, i) => Math.hypot(s.x - dog.x, s.y - dog.y) - before[i]);
  }
  const plain = measure(false);
  const barked = measure(true);
  const sumPlain = plain.reduce((a, b) => a + b, 0);
  const sumBark = barked.reduce((a, b) => a + b, 0);
  assert.ok(sumBark > sumPlain * 2 + 20, `bark displacement ${sumBark.toFixed(1)} vs plain ${sumPlain.toFixed(1)}`);

  // cooldown: tryBark twice in a row
  const g = new Game(0, { seed: 3 });
  g.start();
  g.update(DT, { bark: true });
  assert.equal(g.stats.barks, 1, 'bark fired');
  assert.ok(g.dog.barkBoost > 0.9, `bark boost active (${g.dog.barkBoost.toFixed(2)})`);
  const afterFirst = g.dog.cooldown;
  assert.ok(afterFirst > g.dog.cooldownMax * 0.8, 'cooldown armed');
  g.update(DT, { bark: true });
  assert.equal(g.stats.barks, 1, 'second bark blocked by cooldown');
  for (let i = 0; i < g.dog.cooldownMax * 60 + 4; i++) g.update(DT, {});
  assert.equal(g.dog.cooldown, 0, 'cooldown recharged');
  g.update(DT, { bark: true });
  assert.equal(g.stats.barks, 2, 'bark fires again after recharge');
});

// ------------------------------------------------------------ flock metrics
test('metrics: driven flock is cohesive and polarised (paper Fig.1 trends)', () => {
  const g = new Game(0, { seed: 11 });
  g.start();
  const samples = [];
  for (let i = 0; i < 60 * 14; i++) {
    const dp = computeDrivePoint(g.world, g.sheep, g.params);
    g.update(DT, dp ? { target: { x: dp.x, y: dp.y } } : {});
    if (g.time > 6) samples.push({ ...g.metrics });
  }
  const meanC = samples.reduce((a, m) => a + m.cohesion, 0) / samples.length;
  const meanP = samples.reduce((a, m) => a + m.polarization, 0) / samples.length;
  assert.ok(meanC < 220, `cohesion small (<220), got ${meanC.toFixed(1)}`);
  assert.ok(meanP > 0.55, `polarization high (>0.55), got ${meanP.toFixed(2)}`);
});

test('flock: stronger cohesion regroups a split flock more effectively', () => {
  function dispersedAfterRegroup(cohesion) {
    const level = { ...LEVELS[0], obstacles: [], pen: { x: 5000, y: 5000, w: 10, h: 10 } };
    const { sheep, state } = rig({ level, seed: 17, params: { cohesion, noise: 0.04, calmWander: 0.4 } });
    const positions = [[460, 330], [500, 390], [540, 450], [820, 330], [780, 390], [740, 450]];
    for (const [x, y] of positions) sheep.push(createSheep(x, y, makeRng(1), 0));
    state.dog.x = 40;
    state.dog.y = 40;
    step(state, 60 * 10);
    const cx = sheep.reduce((sum, s) => sum + s.x, 0) / sheep.length;
    const cy = sheep.reduce((sum, s) => sum + s.y, 0) / sheep.length;
    return sheep.reduce((sum, s) => sum + Math.hypot(s.x - cx, s.y - cy), 0) / sheep.length;
  }
  const strong = dispersedAfterRegroup(1);
  const weak = dispersedAfterRegroup(0);
  assert.ok(strong < weak * 0.8, `strong cohesion ${strong.toFixed(1)} vs weak ${weak.toFixed(1)}`);
});

test('metrics: collide-free pressure keeps sheep from stacking', () => {
  const g = new Game(0, { seed: 21 });
  g.start();
  for (let i = 0; i < 60 * 8; i++) {
    const dp = computeDrivePoint(g.world, g.sheep, g.params);
    g.update(DT, dp ? { target: { x: dp.x, y: dp.y } } : {});
  }
  let overlaps = 0;
  for (let i = 0; i < g.sheep.length; i++) {
    for (let j = i + 1; j < g.sheep.length; j++) {
      const d = Math.hypot(g.sheep[i].x - g.sheep[j].x, g.sheep[i].y - g.sheep[j].y);
      if (d < g.params.rSheep * 1.5) overlaps++;
    }
  }
  assert.ok(overlaps <= 2, `deep overlaps: ${overlaps}`);
});

// --------------------------------------------------------------- fence/gate
test('fence: sheep cannot pass the pen wall except through the gate', () => {
  const level = LEVELS[0];
  const { world, sheep, state } = rig({ level, params: { noise: 0 } });
  // sheep right next to the pen's top wall, pushing down into the pen
  const pen = world.pen;
  const s = createSheep(pen.x + pen.w * 0.75, pen.y - 24, makeRng(3), Math.PI / 2);
  sheep.push(s);
  // no flockmates, no dog nearby: use a fake far-away dog
  state.dog.x = 40;
  state.dog.y = 40;
  for (let i = 0; i < 120; i++) {
    state.world.time += DT;
    stepFlock(state, DT);
  }
  const inside = inPen(pen, s.x, s.y);
  assert.ok(!inside, `should not have crossed the top wall into the pen (x=${s.x.toFixed(0)} y=${s.y.toFixed(0)})`);
  assert.ok(s.y <= pen.y, 'stays on the outside of the wall');
});

test('fence: the gate is open — a sheep pushed through it enters the pen', () => {
  const level = LEVELS[0];
  const { world, sheep } = rig({ level, params: { noise: 0 } });
  const pen = world.pen;
  const gateY = pen.y + pen.h / 2;
  const s = createSheep(pen.x - 40, gateY, makeRng(4), 0);
  sheep.push(s);
  // directly test the resolver by moving the sheep gradually in +x
  for (let i = 0; i < 200; i++) {
    s.x += 1.2;
    const norm = resolveFenceSafe(world, s, 13);
    if (norm) {
      // pushed back by a wall; the gate should have allowed passage
      break;
    }
  }
  assert.ok(inPen(pen, s.x, s.y), `sheep should walk through the gate (x=${s.x.toFixed(0)}, penX=${pen.x})`);
});

function resolveFenceSafe(world, s, r) {
  // local copy of the resolver behaviour, without importing internals twice
  const before = { x: s.x, y: s.y };
  const mod = world.fence;
  for (const seg of mod) {
    const dx = seg.x2 - seg.x1;
    const dy = seg.y2 - seg.y1;
    const l2 = dx * dx + dy * dy || 1;
    let t = ((s.x - seg.x1) * dx + (s.y - seg.y1) * dy) / l2;
    t = Math.max(0, Math.min(1, t));
    const cx = seg.x1 + dx * t;
    const cy = seg.y1 + dy * t;
    const nx = s.x - cx;
    const ny = s.y - cy;
    if (Math.hypot(nx, ny) < r) {
      s.x = before.x;
      s.y = before.y;
      return true;
    }
  }
  return false;
}

test('pen: a recently pressured sheep willingly turns through the open gate', () => {
  const level = { ...LEVELS[0], obstacles: [] };
  const { world, sheep, state } = rig({ level, params: { noise: 0, calmWander: 0 } });
  const s = createSheep(world.gatePoint.x - 85, world.gatePoint.y, makeRng(4), Math.PI);
  s.panic = 0.4;
  sheep.push(s);
  state.dog.x = 40;
  state.dog.y = 40;
  step(state, 60 * 8);
  assert.ok(s.penned && inPen(world.pen, s.x, s.y), `sheep missed the open gate at ${s.x.toFixed(1)},${s.y.toFixed(1)}`);
});

test('pen: a calm sheep cannot volunteer through the gate — only pressure admits', () => {
  const level = { ...LEVELS[0], obstacles: [] };
  // Twin runs, identical lane toward the gate: calm drift is rejected at the
  // opening, dog-pressured panic walks straight through.
  for (const panic of [0, 0.4]) {
    const { world, sheep, state } = rig({ level, params: { noise: 0, calmWander: 0 } });
    const s = createSheep(world.gatePoint.x - 85, world.gatePoint.y, makeRng(4), Math.PI);
    s.panic = panic;
    sheep.push(s);
    state.dog.x = 40;
    state.dog.y = 40;
    step(state, 60 * 8);
    if (panic === 0) {
      assert.ok(!s.penned && !inPen(world.pen, s.x, s.y), `calm sheep self-penned at ${s.x.toFixed(1)},${s.y.toFixed(1)}`);
    } else {
      assert.ok(s.penned && inPen(world.pen, s.x, s.y), `pressured sheep was blocked at ${s.x.toFixed(1)},${s.y.toFixed(1)}`);
    }
  }
});

test('pen: a herd squeezed against the wall cannot bleed through the fence', () => {
  // The liquid pressure pass displaces positions directly; before the
  // post-pressure geometry clamp, an idle herd leaning on the pen wall pushed
  // its inner neighbours through the fence and self-penned (CI, Long Meadow).
  const level = { ...LEVELS[5], obstacles: [] };
  const { world, sheep, state, p } = rig({ level, params: { noise: 0, calmWander: 0 } });
  const pen = world.pen;
  const crowd = 30;
  for (let i = 0; i < crowd; i++) {
    // Overlapping grid pressed against the wall's outside face
    const s = createSheep(
      pen.x - p.rSheep - 1 + (i % 5) * 12,
      pen.y + pen.h / 2 + (Math.floor(i / 5) - 2.5) * 20,
      makeRng(30 + i),
      0,
    );
    sheep.push(s);
  }
  state.dog.x = 40;
  state.dog.y = 40;
  step(state, 60 * 10);
  let inside = 0;
  for (const s of sheep) if (inPen(pen, s.x, s.y)) inside++;
  assert.equal(inside, 0, `${inside}/${crowd} sheep squeezed through the fence into the pen`);
});

test('progression: a gentler opening grows across seven increasingly independent flocks', () => {
  const expectedCounts = [8, 14, 20, 28, 36, 44, 52];
  assert.ok(LEVELS.length >= expectedCounts.length, `only ${LEVELS.length} authored levels`);
  assert.equal(LEVELS[0].clusters[0].n, expectedCounts[0], 'opening flock must be smaller');
  assert.ok(LEVELS[0].clusters[0].r <= 75, 'opening flock must start close together');
  assert.ok(LEVELS[0].time >= 120, 'opening clock should allow time to learn');
  for (let i = 0; i < expectedCounts.length; i++) {
    const level = LEVELS[i];
    const count = level.clusters.reduce((sum, c) => sum + c.n, 0);
    assert.equal(count, expectedCounts[i], `level ${i + 1} sheep count`);
    assert.ok(level.params.cohesion >= 0 && level.params.cohesion <= 1, `level ${i + 1} cohesion`);
    if (i > 0) {
      assert.ok(level.params.cohesion < LEVELS[i - 1].params.cohesion, `level ${i + 1} must be less cohesive`);
    }
  }
});

test('modes: free-roam applies flock count, cohesion and optional time limit', () => {
  const g = new Game(0, { seed: 5, mode: 'free-roam', sheepCount: 18, cohesion: 0.42, timeLimit: 90 });
  assert.equal(g.level.mode, 'free-roam');
  assert.equal(g.sheep.length, 18);
  assert.equal(g.params.cohesion, 0.42);
  assert.equal(g.level.time, 90);
  assert.equal(g.timeLeft, 90);
  assert.equal(g.snapshot().timeless, false);
  const untimed = new Game(0, { mode: 'free-roam', timeLimit: 0 });
  assert.equal(untimed.snapshot().timeless, true);
  assert.equal(untimed.snapshot().timeLeft, null);
});

test('modes: Zen keeps simulating without a countdown or timeout loss', () => {
  const g = new Game(0, { seed: 5, mode: 'zen' });
  assert.equal(g.level.mode, 'zen');
  assert.equal(g.level.time, 0);
  assert.equal(g.timeLeft, null);
  g.start();
  for (let i = 0; i < 120; i++) g.update(DT, {});
  assert.ok(g.time >= 1.9, 'Zen simulation time still advances');
  g.time = 100000;
  g.update(DT, {});
  assert.equal(g.status, STATUS.PLAYING, 'Zen must never time out');
  assert.equal(g.timeLeft, null);
  assert.equal(g.snapshot().timeless, true);
  assert.ok(!g.events.some((event) => event.type === 'lost'), 'Zen emitted a timeout loss');
});

// --------------------------------------------------------- level solvability
const solvability = [];
test('solvability: paper Pdrive autopilot wins every level (seeds 2024, 7)', () => {
  for (let i = 0; i < LEVELS.length; i++) {
    for (const seed of [2024, 7]) {
      const g = new Game(i, { seed });
      g.start();
      const t0 = Date.now();
      while (g.status === STATUS.PLAYING && g.time < g.level.time) {
        g.update(DT, computeAutoInput(g));
      }
      solvability.push({
        level: g.level.name,
        seed,
        status: g.status,
        inPen: g.metrics.inPen,
        required: g.required,
        time: Number(g.time.toFixed(1)),
        limit: g.level.time,
        ms: Date.now() - t0,
      });
      assert.equal(
        g.status,
        STATUS.WON,
        `level ${g.level.id} ${g.level.name} seed ${seed} won (inPen ${g.metrics.inPen}/${g.required} at ${g.time.toFixed(1)}s)`,
      );
    }
  }
  console.log('\n  solvability report:');
  for (const r of solvability) {
    console.log(
      `    L${r.level.padEnd(12)} seed ${String(r.seed).padEnd(5)} ${r.status} ${r.inPen}/${r.required} sheep  ${r.time}s / ${r.limit}s  (sim ${r.ms} ms)`,
    );
  }
});

// ----------------------------------------------------- endless generation
test('generator: the same seed always yields the same meadow', () => {
  for (const index of [5, 8, 13]) {
    assert.deepEqual(generateLevel(index, 4242), generateLevel(index, 4242), `index ${index} is not deterministic`);
  }
  assert.notDeepEqual(generateLevel(6, 1), generateLevel(6, 2), 'different seeds must differ');
});

test('generator: levelAt falls through from authored to generated levels', () => {
  assert.equal(levelAt(0, 7).name, LEVELS[0].name);
  assert.equal(levelAt(LEVELS.length - 1, 7).name, LEVELS[LEVELS.length - 1].name);
  const endless = levelAt(LEVELS.length, 7);
  assert.equal(endless.endless, true);
  assert.ok(endless.name.startsWith('Endless'), `name ${endless.name}`);
  assert.ok(endless.time > 30 && endless.time <= 420, `time ${endless.time}`);
});

test('generator: fields are fair — corridor clear, obstacles inside, pen valid', () => {
  for (let index = LEVELS.length; index < LEVELS.length + 12; index++) {
    const lv = levelAt(index, 99);
    const pen = lv.pen;
    assert.ok(pen.x > 0 && pen.x + pen.w < lv.world.w, `index ${index}: pen out of bounds`);
    assert.ok(pen.y > 0 && pen.y + pen.h < lv.world.h, `index ${index}: pen out of bounds`);
    assert.equal(pen.gate.side, 'left', `index ${index}: gate must face the flock`);
    assert.ok(pen.gate.width > 40 && pen.gate.width < pen.h, `index ${index}: gate width ${pen.gate.width}`);

    let total = 0;
    let cx = 0;
    let cy = 0;
    for (const c of lv.clusters) {
      total += c.n;
      cx += c.x;
      cy += c.y;
      assert.ok(c.x > 60 && c.x < lv.world.w * 0.45, `index ${index}: flock must start on the left`);
      assert.ok(c.y > 60 && c.y < lv.world.h - 60, `index ${index}: flock out of bounds`);
    }
    assert.ok(total >= 14, `index ${index}: flock too small (${total})`);
    cx /= lv.clusters.length;
    cy /= lv.clusters.length;
    const gate = { x: pen.x, y: pen.y + pen.h / 2 };

    for (const o of lv.obstacles) {
      assert.ok(o.x > 0 && o.x < lv.world.w && o.y > 0 && o.y < lv.world.h, `index ${index}: obstacle out of bounds`);
      const inPenArea = o.x > pen.x - o.r && o.x < pen.x + pen.w + o.r && o.y > pen.y - o.r && o.y < pen.y + pen.h + o.r;
      assert.ok(!inPenArea, `index ${index}: obstacle overlaps the pen`);
      const d = distToSegment(o.x, o.y, cx, cy, gate.x, gate.y);
      assert.ok(d > 260, `index ${index}: obstacle blocks the drive corridor (${d.toFixed(0)} units)`);
      for (const m of lv.mud) {
        const dx = (o.x - m.cx) / (m.rx + o.r);
        const dy = (o.y - m.cy) / (m.ry + o.r);
        assert.ok(dx * dx + dy * dy >= 1, `index ${index}: obstacle stands in a mud pond`);
      }
    }
  }
});

test('generator: the autopilot can win generated levels', () => {
  for (const index of [LEVELS.length, LEVELS.length + 2, LEVELS.length + 5]) {
    const g = new Game(index, { seed: 2024 });
    g.start();
    while (g.status === STATUS.PLAYING && g.time < g.level.time) g.update(DT, computeAutoInput(g));
    assert.equal(
      g.status,
      STATUS.WON,
      `endless index ${index} (${g.level.name}) won: inPen ${g.metrics.inPen}/${g.required} at ${g.time.toFixed(1)}s / ${g.level.time}s`,
    );
  }
});

// ---------------------------------------------------------------- game flow
test('flow: level 1 cannot be won with an idle dog, and loses on timeout', () => {
  const g = new Game(0, { seed: 8 });
  g.start();
  // idle dog, force the clock to the limit
  const limit = g.level.time * 60 + 5;
  for (let i = 0; i < limit && g.status === STATUS.PLAYING; i++) g.update(DT, {});
  assert.equal(g.status, STATUS.LOST, 'times out without herding');
  assert.ok(g.metrics.inPen < g.required, 'idle dog does not pen the flock');
});

test('flow: an idle flock never self-pens on any level (dog is required)', () => {
  for (let i = 0; i < LEVELS.length; i++) {
    const g = new Game(i, { seed: 21 });
    g.start();
    for (let n = 0; n < 60 * 60 && g.status === STATUS.PLAYING; n++) g.update(DT, {});
    assert.notEqual(g.status, STATUS.WON, `level ${g.level.id} ${g.level.name} self-penned with an idle dog`);
    if (g.metrics.inPen >= g.required * 0.5) {
      // CI-only diagnostics: this walk diverges per-platform (libm floats), so
      // dump the end state to identify the entry path when it self-pens.
      const pen = g.world.pen;
      console.log(`\n  self-pen diagnostics: ${g.level.name} inPen ${g.metrics.inPen}/${g.required} pen ${JSON.stringify(pen)}`);
      console.log(`  gate ${JSON.stringify(g.world.gatePoint)} fence ${g.world.fence.length} segs`);
      for (const s of g.sheep) {
        if (!inPen(pen, s.x, s.y)) continue;
        console.log(
          `    in (${s.x.toFixed(1)},${s.y.toFixed(1)}) penned=${s.penned} panic=${s.panic.toFixed(3)} mem=${(s.pressureMem || 0).toFixed(2)} h=${s.h.toFixed(2)}`,
        );
      }
    }
    assert.ok(g.metrics.inPen < g.required * 0.5, `idle flock stays mostly out (inPen ${g.metrics.inPen}/${g.required})`);
  }
});

test('flow: win requires the flock to be held inside the pen for holdTime', () => {
  const g = new Game(0, { seed: 12 });
  g.start();
  // teleport every sheep into the pen centre — the hold timer must still apply.
  // They arrive as a just-driven flock: the pen gate admits only pressured
  // sheep, so a teleported flock must carry the pressure it would have had.
  const c = penCentre(g.world.pen);
  g.sheep.forEach((s, i) => {
    s.x = c.x + ((i % 6) - 2.5) * 26;
    s.y = c.y + ((Math.floor(i / 6) % 4) - 1.5) * 26;
    s.panic = 0.5;
  });
  g.update(DT, {});
  assert.equal(g.status, STATUS.PLAYING, 'not won after a single step');
  assert.ok(g.holdTimer > 0 && g.holdTimer < g.params.holdTime, 'hold timer started');
  let steps = 0;
  while (g.status === STATUS.PLAYING && steps < 60 * 3) {
    g.update(DT, {});
    steps++;
  }
  assert.equal(g.status, STATUS.WON, 'won after holding');
  assert.ok(g.time >= g.params.holdTime - 0.05 && g.time < g.params.holdTime + 0.6, `held about holdTime (${g.time.toFixed(2)}s)`);
});

test('flow: required fraction is enforced (level 2 needs 90%, not 100%)', () => {
  const g = new Game(1, { seed: 13 });
  assert.equal(g.required, Math.ceil(14 * 0.9));
  assert.equal(g.required, 13);
});

test('pen: sheep clear the gate, reach separate rest spots and stop moving', () => {
  const g = new Game(0, { seed: 12 });
  g.required = 999; // observe settling instead of stopping at the win transition
  g.start();
  const pen = g.world.pen;
  const startX = pen.x + 24;
  g.sheep.forEach((s, i) => {
    s.x = startX + (i % 3) * 28;
    s.y = pen.y + pen.h / 2 + (Math.floor(i / 3) - 2) * 24;
    s.h = 0;
    s.penned = true;
  });
  for (let i = 0; i < 60 * 40; i++) g.update(DT, {});
  for (const s of g.sheep) {
    assert.ok(s.x > startX + 35, `sheep ${s.id} stayed in the gateway at x=${s.x.toFixed(1)}`);
    assert.ok(Math.hypot(s.vx, s.vy) < 0.01, `sheep ${s.id} never came to rest`);
  }
  for (let i = 0; i < g.sheep.length; i++) {
    for (let j = i + 1; j < g.sheep.length; j++) {
      const a = g.sheep[i];
      const b = g.sheep[j];
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= g.params.rSheep * 1.5,
        `resting sheep ${a.id}/${b.id} overlap`);
    }
  }
  const settled = g.sheep.map((s) => [s.x, s.y]);
  for (let i = 0; i < 120; i++) g.update(DT, {});
  g.sheep.forEach((s, i) => {
    assert.deepEqual([s.x, s.y], settled[i], `resting sheep ${s.id} was pushed around`);
  });
});

test('mud: viscosity slows the dog and exposes feedback state', () => {
  const level = { ...LEVELS[2], obstacles: [], pen: { x: 1400, y: 50, w: 60, h: 60 } };
  const world = createWorld(level);
  const p = makeParams(level.params);
  const muddy = createDog(760, 450);
  const grassy = createDog(760, 450);
  const grassWorld = { ...world, mud: [] };
  // Measure while both dogs remain inside the pond's long axis.
  for (let i = 0; i < 30; i++) {
    stepDog(muddy, world, p, DT, { dir: { x: 1, y: 0 } });
    stepDog(grassy, grassWorld, p, DT, { dir: { x: 1, y: 0 } });
  }
  assert.ok(muddy.speed < grassy.speed * 0.65, `mud speed ${muddy.speed} vs grass ${grassy.speed}`);
  assert.ok(muddy.mudFactor < 1, 'dog has no mud state for splash feedback');
});

// ------------------------------------------------------------ obstacle steering
const BLOCK_FIELD = {
  ...LEVELS[0],
  world: { w: 1600, h: 1200 },
  obstacles: [{ x: 500, y: 500, r: 55 }],
  clusters: [],
};

test('dog: steers around a rock to a target behind it instead of grinding', () => {
  // Regression: the dog used to pin at the contact point forever (its course
  // pointed through the rock, push-outs cancelled the movement each step).
  const world = createWorld(BLOCK_FIELD);
  const p = makeParams({});
  const dog = createDog(300, 500);
  for (let i = 0; i < 60 * 8; i++) stepDog(dog, world, p, DT, { target: { x: 800, y: 500 } });
  const d = Math.hypot(dog.x - 800, dog.y - 500);
  assert.ok(d < 40, `dog never reached the target behind the rock (dist=${d.toFixed(0)})`);
});

test('dog: escapes a dead zone between two overlapping rocks', () => {
  // Regression: overlapping blocks make the two push-outs contradictory; the
  // dog must slide along a block surface out of the wedge, not rub in place.
  const world = createWorld({
    ...BLOCK_FIELD,
    obstacles: [
      { x: 760, y: 500, r: 50 },
      { x: 830, y: 500, r: 50 },
    ],
  });
  const p = makeParams({});
  const dog = createDog(795, 620);
  for (let i = 0; i < 60 * 12; i++) stepDog(dog, world, p, DT, { target: { x: 795, y: 380 } });
  const d = Math.hypot(dog.x - 795, dog.y - 380);
  assert.ok(d < 60, `dog stuck in the rock wedge (dist to target=${d.toFixed(0)})`);
});

test('sheep: a flock driven into a rock line flows around it, none pinned', () => {
  // Regression: dog on one side, rocks on the other used to leave sheep
  // grinding at the silhouette. Pre-steer carries them around the blocks.
  const world = createWorld({
    ...BLOCK_FIELD,
    pen: { x: 1300, y: 950, w: 260, h: 200, gate: { side: 'left', width: 110 } },
    obstacles: [
      { x: 500, y: 220, r: 60 },
      { x: 640, y: 200, r: 60 },
      { x: 780, y: 220, r: 60 },
      { x: 920, y: 200, r: 60 },
      { x: 1060, y: 220, r: 60 },
    ],
  });
  const rng = makeRng(7);
  const p = makeParams({});
  const sheep = [];
  for (let i = 0; i < 10; i++) sheep.push(createSheep(560 + i * 60, 330 + (i % 2) * 40, rng));
  const dog = createDog(800, 560);
  const grid = new Grid(Math.max(96, p.perception * 0.8));
  const state = { world, sheep, dog, params: p, rng, grid };
  for (let i = 0; i < 60 * 12; i++) {
    stepDog(dog, world, p, DT, { target: { x: 800, y: 150 } });
    stepFlock(state, DT);
  }
  for (const s of sheep) {
    for (const o of world.obstacles) {
      const d = Math.hypot(s.x - o.x, s.y - o.y);
      assert.ok(d >= o.r + p.rSheep - 1.5, `sheep ${s.id} ended inside a rock (d=${d.toFixed(1)})`);
    }
    assert.ok(s.y > 430, `sheep ${s.id} never escaped the rock line (y=${s.y.toFixed(0)})`);
  }
});

// ---------------------------------------------------------------- living world
test('assets: every file the manifest names exists on disk', () => {
  // The Pages build is driven by this manifest, and the v1 sprite names going
  // stale is exactly what broke the deploy — so the manifest is checked here.
  for (const [key, rel] of Object.entries({ ...ASSETS, ...SOUND_PATHS })) {
    const file = path.join(ROOT, rel);
    assert.ok(fs.existsSync(file), `asset '${key}' is missing: ${rel}`);
  }
});

test('direction: eight sectors, five sheets, mirrored leftward half', () => {
  const expected = [
    ['side', false],
    ['fq', false],
    ['front', false],
    ['fq', true],
    ['side', true],
    ['bq', true],
    ['back', false],
    ['bq', false],
  ];
  for (let k = 0; k < 8; k++) {
    const d = directionOf((k * Math.PI) / 4);
    assert.equal(d.sector, k, `sector ${k}`);
    assert.equal(d.view, expected[k][0], `view of sector ${k}`);
    assert.equal(d.flip, expected[k][1], `flip of sector ${k}`);
  }
  // negative headings wrap into the same table
  assert.equal(directionOf(-1).sector, 7);
  assert.equal(directionOf(Math.PI * 2).sector, 0);
});

test('direction: hysteresis stops a wobbling heading from strobing the sheet', () => {
  const st = { sector: null };
  stepDirection(st, 0, 0.2);
  assert.equal(st.sector, 0);
  let switches = 0;
  let prev = st.sector;
  for (let i = 0; i < 60; i++) {
    // +-0.19 rad around the 22.5 deg boundary: inside the 0.2 rad band
    stepDirection(st, Math.PI / 8 + (i % 2 ? 0.19 : -0.19), 0.2);
    if (st.sector !== prev) switches++;
    prev = st.sector;
  }
  assert.equal(switches, 0, 'sector must not change while inside the hysteresis band');
  // a real turn still switches immediately
  stepDirection(st, Math.PI / 4, 0.2);
  assert.equal(st.sector, 1);
});

test('dog life: the idle repertoire covers every drawn pose', () => {
  const seen = new Set();
  // A single seeded walk can miss a rare pose when the transition table shifts;
  // three fixed seeds make the union deterministic while keeping the walk real.
  for (const seed of [7, 11, 23]) {
    const life = new DogLife(seed);
    for (let i = 0; i < 60 * 240; i++) {
      life.update(1 / 60, 0);
      seen.add(life.pose);
    }
  }
  for (const pose of ['sit', 'look', 'lie', 'sleep', 'sleep2', 'clean', 'scratch', 'sniff']) {
    assert.ok(seen.has(pose), `dog never reached pose '${pose}' (saw ${[...seen].join(', ')})`);
  }
  // walking overrides any idle pose, and the dog settles through a stand
  const life = new DogLife(7);
  life.update(1 / 60, 150);
  assert.equal(life.pose, 'run');
  for (let i = 0; i < 60; i++) life.update(1 / 60, 0);
  assert.equal(life.pose, 'stand');
});

test('dog life: a bark interrupts the idle pose, then returns to it', () => {
  const life = new DogLife(3);
  for (let i = 0; i < 120; i++) life.update(1 / 60, 0);
  const before = life.pose;
  life.bark();
  life.update(1 / 60, 0);
  assert.equal(life.pose, 'bark');
  for (let i = 0; i < 40; i++) life.update(1 / 60, 0);
  assert.equal(life.pose, before, 'the dog should return to what it was doing');
});

test('dog life: the showcase tour walks every pose, then hands back to the FSM', () => {
  const life = new DogLife(5);
  life.startShowcase(2.4);
  const order = [life.pose];
  for (let i = 0; i < 60 * 30 && life.showQueue; i++) {
    life.update(1 / 60, 0);
    // the queue also goes null on the very tick the tour hands back to 'stand'
    if (life.showQueue && life.pose !== order[order.length - 1]) order.push(life.pose);
  }
  assert.deepEqual(
    order,
    ['stand', 'sit', 'look', 'sniff', 'scratch', 'clean', 'lie', 'sleep', 'sleep2', 'bark'],
    `showcase order wrong: ${order.join(' -> ')}`,
  );
  // the tour ends by returning to the normal idle FSM (pose 'stand', no queue)
  assert.equal(life.showQueue, null);
  assert.equal(life.pose, 'stand');
});

test('dog life: sustained movement cancels the showcase tour', () => {
  const life = new DogLife(5);
  life.startShowcase(2.4);
  life.update(1 / 60, 150);
  assert.notEqual(life.showQueue, null, 'a single fast frame (coasting dog) must not kill the tour');
  for (let i = 0; i < 60; i++) life.update(1 / 60, 150);
  assert.equal(life.pose, 'run', 'sustained movement must drop the dog into its run cycle');
  assert.equal(life.showQueue, null, 'sustained movement must clear the tour queue');
});

test('sheep life: a stationary flock grazes, looks up and lies down; panic drops it to run', () => {
  const life = new SheepLife(11);
  const seen = new Set();
  for (let i = 0; i < 60 * 180; i++) {
    life.update(1 / 60, 0, 0);
    seen.add(life.pose);
  }
  for (const pose of ['graze', 'look', 'lie']) {
    assert.ok(seen.has(pose), `sheep never reached pose '${pose}' (saw ${[...seen].join(', ')})`);
  }
  life.update(1 / 60, 0, 0.5);
  assert.equal(life.pose, 'run', 'a panicking sheep must run');
  life.update(1 / 60, 120, 0);
  assert.equal(life.pose, 'run', 'a sprinting sheep must run');
});

test('sheep life: moving sheep always use the run pose', () => {
  const life = new SheepLife(19);
  life.setPose('stand');
  assert.equal(life.update(DT, 27, 0), 'run');
});

test('sheep life: lying art is forbidden while the sheep is moving', () => {
  const life = new SheepLife(11);
  life.setPose('lie');
  life.update(DT, 23, 0);
  assert.notEqual(life.pose, 'lie', 'a calm amble must not use lying art');
  life.update(DT, 0, 0);
  assert.ok(['graze', 'look', 'stand'].includes(life.pose), 'a stationary sheep may settle');
});

test('sheep life: a nearby dog gets a lying sheep back on its feet', () => {
  const life = new SheepLife(23);
  for (let i = 0; i < 60 * 60 && life.pose !== 'lie'; i++) life.update(1 / 60, 0, 0);
  if (life.pose === 'lie') {
    life.disturbed();
    assert.equal(life.pose, 'look');
  }
  assert.ok(['graze', 'look', 'lie'].includes(life.pose));
});

// ------------------------------------------------------------------- report
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const f of failures) console.error(`\n${f.name}\n${f.err.stack}`);
  process.exit(1);
}
