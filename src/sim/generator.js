// Endless level generator: every index past the authored levels is derived from
// the run seed, so a seed replays the same meadow forever.
//
// Fairness rules (PLAN.md §10.4):
//   1. The flock starts on the left, the pen sits on the right with its gate
//      facing the flock, so a drive always makes sense.
//   2. A corridor between the flock barycentre and the gate is kept clear of
//      obstacles, so the flock can never be walled in by procedural clutter.
//   3. Obstacles respect a minimum separation and stay inside the field, and no
//      obstacle overlaps the pen.
//   4. The clock scales with flock size and level index, never below what the
//      autopilot needs to drive the flock in.

import { clamp, makeRng } from '../core/vec2.js';

const AUTHORED = 7;
const FIRST_ENDLESS_FLOCK = 56;
const MAX_ENDLESS_FLOCK = 64;

const PLACE_NAMES = [
  'Blue Meadow',
  'Thistle Hollow',
  'Windy Ridge',
  'Old Orchard',
  'Red Clover',
  'Stone Gully',
  'Lark Field',
  'Misty Bottom',
  'Hazel Bend',
  'Fox Hollow',
  'Long Furrow',
  'Crooked Creek',
];

/** Level spec for `index`, seeded so the same seed always yields the same field. */
export function generateLevel(index, seed = 1337) {
  const rng = makeRng((seed >>> 0) + index * 7919);
  const world = worldSize(index);
  const flock = flockPlan(rng, index, world);
  const pen = penPlan(rng, world);
  const gate = gatePointFor(pen);
  const corridor = { from: flock.centre, to: gate };
  // mud first: ponds are big and soft, so obstacles are placed around them
  const mud = placeMud(rng, world, pen, corridor, index);
  const obstacles = placeObstacles(rng, world, pen, corridor, mud, obstacleCount(index));

  return {
    id: index + 1,
    name: `Endless · ${PLACE_NAMES[rng.int(PLACE_NAMES.length)]}`,
    hint: hintFor(index),
    endless: true,
    world,
    clusters: flock.clusters,
    dogStart: dogPlan(rng, world, flock),
    pen,
    obstacles,
    mud,
    // No wind in generated fields: the wind force is added straight to the
    // heading vector, and measured runs showed it stalls the drive outright.
    wind: null,
    requiredPct: index >= 9 ? 0.92 : 0.9,
    time: timeBudget(flock.total, index),
    barkCooldown: clamp(2.4 + index * 0.05, 2.4, 3.2),
    params: {
      cohesion: clamp(0.5 - (index - AUTHORED) * 0.05, 0.2, 0.5),
      fearRadius: index >= 9 ? 92 : 95,
    },
  };
}

/** The field grows a little with the index, then stops so the drive stays fair. */
function worldSize(index) {
  return {
    w: 1300 + Math.min(340, (index - AUTHORED + 1) * 40),
    h: 820 + Math.min(200, (index - AUTHORED + 1) * 25),
  };
}

/** Flock size and start clusters: one to three groups on the left third. */
function flockPlan(rng, index, world) {
  const total = clamp(
    FIRST_ENDLESS_FLOCK + (index - AUTHORED) * 4,
    FIRST_ENDLESS_FLOCK,
    MAX_ENDLESS_FLOCK,
  );
  // Two groups at most: three scattered groups plus the extra obstacles of the
  // endless levels is what made the autopilot stall (measured: 0/32 sheep).
  const groups = total >= 26 && rng() < 0.4 ? 2 : 1;
  const clusters = [];
  let left = total;
  let cx = 0;
  let cy = 0;
  for (let g = 0; g < groups; g++) {
    const n = g === groups - 1 ? left : Math.max(6, Math.round(total / groups));
    left -= n;
    const x = 200 + rng() * (world.w * 0.1);
    const y = world.h * (0.25 + (0.5 * g) / Math.max(1, groups - 1 || 1)) + rng.range(-40, 40);
    clusters.push({ x, y, r: 65 + n * 0.9, n });
    cx += x;
    cy += y;
  }
  return { clusters, total, centre: { x: cx / groups, y: cy / groups } };
}

/** The pen: right side, gate on the left edge, shrinking slowly with the index. */
function penPlan(rng, world) {
  const w = clamp(230 - (world.w - 1300) * 0.12, 180, 230);
  const h = clamp(210 - (world.h - 820) * 0.12, 170, 210);
  return {
    x: Math.round(world.w - w - 30 - rng() * 10),
    y: Math.round(world.h * 0.22 + rng() * (world.h * 0.3)),
    w: Math.round(w),
    h: Math.round(h),
    gate: { side: 'left', width: 110 + rng.int(30) },
  };
}

/** Gate centre: the middle of the pen's left edge (the gate is always left). */
function gatePointFor(pen) {
  return { x: pen.x, y: pen.y + pen.h / 2 };
}

function obstacleCount(index) {
  return clamp(4 + Math.floor((index - AUTHORED) / 2) * 2, 4, 6);
}

/** Place obstacles away from the drive corridor, the ponds and each other. */
function placeObstacles(rng, world, pen, corridor, mud, count) {
  const out = [];
  const margin = 80;
  let guard = 0;
  while (out.length < count && guard < count * 60) {
    guard++;
    const x = margin + rng() * (world.w - margin * 2);
    const y = margin + rng() * (world.h - margin * 2);
    const r = 40 + rng() * 14;
    const type = rng() < 0.55 ? 'tree' : 'rock';
    if (insideRect(x, y, pen, r + 26)) continue;
    // keep the drive corridor and the pen approach wide open: an obstacle that
    // pinches the funnel can hold the flock out of the pen for good
    if (nearSegment(x, y, corridor.from, corridor.to, 260 + r)) continue;
    if (inMud(x, y, mud, r)) continue;
    if (nearEdge(x, y, world, r + 40)) continue;
    if (out.some((o) => Math.hypot(o.x - x, o.y - y) < o.r + r + 90)) continue;
    out.push({ x: Math.round(x), y: Math.round(y), r: Math.round(r), type });
  }
  return out;
}

/** True when a circle of radius `r` at (x, y) would stand in a mud pond. */
function inMud(x, y, mud, r) {
  for (const m of mud) {
    const dx = (x - m.cx) / (m.rx + r);
    const dy = (y - m.cy) / (m.ry + r);
    if (dx * dx + dy * dy < 1) return true;
  }
  return false;
}

/** Mud: a slowing pond beside the corridor when the index calls for it. */
function placeMud(rng, world, pen, corridor, index) {
  if (index % 3 !== 0) return [];
  const mx = (corridor.from.x + corridor.to.x) / 2;
  const my = (corridor.from.y + corridor.to.y) / 2;
  const side = rng() < 0.5 ? 1 : -1;
  const rx = 120 + rng() * 60;
  const ry = 160 + rng() * 110;
  const cx = clamp(mx, rx + 60, world.w - rx - 60);
  const cy = clamp(my + side * 210, ry + 60, world.h - ry - 60);
  if (insideRect(cx, cy, pen, 120)) return [];
  return [{ cx: Math.round(cx), cy: Math.round(cy), rx: Math.round(rx), ry: Math.round(ry), slow: 0.55 + rng() * 0.15 }];
}

/** The dog starts behind the flock (the furthest-left point is the safest). */
function dogPlan(rng, world, flock) {
  return {
    x: Math.round(clamp(flock.centre.x - 120 - rng() * 40, 90, world.w * 0.2)),
    y: Math.round(clamp(flock.centre.y + 160 + rng() * 130, 90, world.h - 90)),
  };
}

/**
 * Seconds on the clock. Calibrated against the Pdrive autopilot: across seeds
 * and indexes up to 20 the longest winning run needed about 4.2 s per sheep, so
 * the budget keeps a real margin over the simulation rather than guessing.
 */
function timeBudget(total, index) {
  return Math.round(clamp(50 + total * 4.5 + (index - AUTHORED) * 2, 90, 420));
}

function hintFor(index) {
  const lines = [
    'A new meadow, a new flock. Same Ace, more sheep.',
    'Generated field — the pen is on the right, the flock on the left.',
    'Endless country: the clock is tight, so keep the flock together.',
    'A fresh meadow every level. Bark early, steer late.',
  ];
  return lines[index % lines.length];
}

/** True when (x, y) lies inside `rect` padded by `pad`. */
function insideRect(x, y, rect, pad) {
  return x > rect.x - pad && x < rect.x + rect.w + pad && y > rect.y - pad && y < rect.y + rect.h + pad;
}

/** True when (x, y) is closer than `dist` to the segment a→b. */
function nearSegment(x, y, a, b, dist) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy || 1;
  let t = ((x - a.x) * dx + (y - a.y) * dy) / l2;
  t = clamp(t, 0, 1);
  const px = a.x + dx * t;
  const py = a.y + dy * t;
  return Math.hypot(x - px, y - py) < dist;
}

function nearEdge(x, y, world, pad) {
  return x < pad || y < pad || x > world.w - pad || y > world.h - pad;
}
