// Herding heuristics from the paper (PLAN.md §1):
//
//   Pdrive = r_B - ldrive·unit(r_T - r_B)          flock behind point, target ahead
//          = r_i* - ldrive·unit(r_B - r_i*)         if the worst stray is far away
//
// `computeDrivePoint` is the paper's formula. `computeAutoInput` wraps it with
// the extra behaviour a real sheepdog needs (flanking when the ideal point lies
// outside the field, and opportunistic barking); it powers the level-solvability
// test and the in-game "assist" hint.

import { clamp, dist, dist2 } from '../core/vec2.js';
import { inPen, penCentre } from './world.js';

/** Slab test: does the segment (x1,y1)->(x2,y2) cross the rectangle? */
export function segmentHitsRect(x1, y1, x2, y2, r, pad = 0) {
  const minX = r.x - pad;
  const maxX = r.x + r.w + pad;
  const minY = r.y - pad;
  const maxY = r.y + r.h + pad;
  let t0 = 0;
  let t1 = 1;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const clip = (p, q) => {
    if (p === 0) return q >= 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  if (!clip(-dx, x1 - minX)) return false;
  if (!clip(dx, maxX - x1)) return false;
  if (!clip(-dy, y1 - minY)) return false;
  if (!clip(dy, maxY - y1)) return false;
  return t0 <= t1;
}

/**
 * Pick the drive goal for a sheep group: the desired goal, unless the pen sits
 * between the group and that goal — then the gate is the sensible intermediate
 * waypoint (this is what a real dog does: it runs the straggler along the fence).
 */
function routeGoal(world, aim, goal) {
  const pen = world.pen;
  if (inPen(pen, aim.x, aim.y, -16)) return goal; // aim already inside the pen
  if (!segmentHitsRect(aim.x, aim.y, goal.x, goal.y, pen, 12)) return goal;
  return world.gatePoint || goal;
}

export function computeDrivePoint(world, sheep, params, opts = {}) {
  const ldrive = opts.ldrive !== undefined ? opts.ldrive : params.fearRadius * 0.78;
  const lsep = opts.lsep !== undefined ? opts.lsep : params.fearRadius * 2.4;
  if (!sheep.length) return null;
  const target = opts.target || penCentre(world.pen);

  let bx = 0;
  let by = 0;
  let free = 0;
  for (const s of sheep) {
    // Penned sheep are done: the drive point only tracks the free flock.
    if (inPen(world.pen, s.x, s.y)) continue;
    bx += s.x;
    by += s.y;
    free++;
  }
  if (free === 0) return null;
  bx /= free;
  by /= free;

  // Most distant sheep from the barycenter (stray candidate).
  let stray = null;
  let strayD2 = 0;
  for (const s of sheep) {
    if (inPen(world.pen, s.x, s.y)) continue; // penned sheep are done
    const d2 = dist2(s.x, s.y, bx, by);
    if (!stray || d2 > strayD2) {
      strayD2 = d2;
      stray = s;
    }
  }

  // Last straggler: drive it straight to the gate (there is no flock left to
  // gather it back into).
  if (free === 1 && stray) {
    const gate = world.gatePoint || target;
    const d = dist(stray.x, stray.y, gate.x, gate.y) || 1;
    return {
      x: stray.x - ((gate.x - stray.x) / d) * ldrive,
      y: stray.y - ((gate.y - stray.y) / d) * ldrive,
      mode: 'stray',
      ldrive,
      anchor: { x: stray.x, y: stray.y },
      goal: { x: gate.x, y: gate.y },
    };
  }

  if (stray && Math.sqrt(strayD2) > lsep) {
    const anchor = { x: stray.x, y: stray.y };
    const goal = routeGoal(world, anchor, { x: bx, y: by });
    const d = dist(anchor.x, anchor.y, goal.x, goal.y) || 1;
    return {
      x: anchor.x - ((goal.x - anchor.x) / d) * ldrive,
      y: anchor.y - ((goal.y - anchor.y) / d) * ldrive,
      mode: 'stray',
      ldrive,
      anchor,
      goal,
    };
  }

  const d = dist(bx, by, target.x, target.y) || 1;
  return {
    x: bx - ((target.x - bx) / d) * ldrive,
    y: by - ((target.y - by) / d) * ldrive,
    mode: 'drive',
    ldrive,
    anchor: { x: bx, y: by },
    goal: { x: target.x, y: target.y },
  };
}

/**
 * Autopilot input for a Game: follows Pdrive, but flanks around the flock when
 * the ideal drive point would be outside the field (otherwise the dog pins the
 * flock against a wall and deadlocks), and barks when ready and in position.
 */
export function computeAutoInput(game, opts = {}) {
  const { world, sheep, dog, params } = game;
  if (!sheep.length) return {};
  const dp = computeDrivePoint(world, sheep, params, opts);
  if (!dp) return {};
  const margin = 34;
  const inside = (x, y) => x > margin && y > margin && x < world.w - margin && y < world.h - margin;

  let target = { x: clamp(dp.x, margin, world.w - margin), y: clamp(dp.y, margin, world.h - margin) };

  if (!inside(dp.x, dp.y)) {
    // Desired push direction (anchor -> goal); try flanking angles until the
    // behind-point fits inside the field, preferring the smallest deviation.
    const gx = dp.goal.x - dp.anchor.x;
    const gy = dp.goal.y - dp.anchor.y;
    const gm = Math.hypot(gx, gy) || 1;
    const dx = gx / gm;
    const dy = gy / gm;
    const angles = [0.6, -0.6, 1.1, -1.1, 1.6, -1.6];
    for (const a of angles) {
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const rx = dx * ca - dy * sa;
      const ry = dx * sa + dy * ca;
      const px = dp.anchor.x - rx * dp.ldrive;
      const py = dp.anchor.y - ry * dp.ldrive;
      if (inside(px, py)) {
        target = { x: px, y: py };
        break;
      }
    }
  }

  const dDogFlock = Math.hypot(dog.x - dp.anchor.x, dog.y - dp.anchor.y);
  const toTarget = Math.hypot(dog.x - target.x, dog.y - target.y);
  // Bark only when the dog is set up right behind the flock and the flock is
  // still far from the pen: the enlarged fear radius then pushes the whole mass
  // forward. Barking near the gate would scatter sheep out of the funnel.
  const penC = penCentre(world.pen);
  const farFromPen = Math.hypot(dp.anchor.x - penC.x, dp.anchor.y - penC.y) > 380;
  const behind = dDogFlock > params.fearRadius * 0.75 && dDogFlock < params.fearRadius * 1.25;
  const bark = dog.cooldown <= 0 && behind && toTarget < 60 && farFromPen && dp.mode === 'drive';

  return { target, bark };
}
