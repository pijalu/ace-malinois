// Flock step — the boids-family herding model.
//
// Notation follows Loboda & Plestenjak (2025) §Methods (re-implementation of
// Jadhav et al. 2024), see PLAN.md §1:
//
//   U_i = α·e(φ_i^prev) + S_Att + S_Ali + S_Rep + R_Dog + ε·N_i
//   r_i += l·e(φ_i)          with l = v·dt
//
//   S_Att = (wAtt/nAtt)·Σ unit(r_j - r_i)   over nAtt random of the k nearest
//   S_Ali = (wAli/nAli)·Σ e_j               over nAli random of those nAtt
//   S_Rep = -(wRep/nRep)·Σ unit(r_j - r_i)  over every j closer than dRep
//   R_Dog = -wDog·unit(r_dog - r_i)         when |r_dog - r_i| < R_D
//
// Documented gameplay extensions (PLAN.md §1): bark-boosted fear radius, a panic
// field that spreads between neighbours (the "liquid" wave), positional pressure
// so sheep cannot stack, terrain viscosity, wind, fence/obstacle collision and
// pen calming.

import { TAU, angleDelta, clamp, dist2 } from '../core/vec2.js';
import {
  clampToBounds,
  inPen,
  resolveFence,
  resolveObstacles,
  terrainFactor,
} from './world.js';

/** Reusable scratch buffers (avoids per-frame allocation). */
const gridQuery = [];
const candIdx = [];
const candD2 = [];
const attIdx = [];
const GATE_INWARD = {
  left: { x: 1, y: 0 },
  right: { x: -1, y: 0 },
  top: { x: 0, y: 1 },
  bottom: { x: 0, y: -1 },
};

export function stepFlock(state, dt) {
  const ctx = buildContext(state);
  for (const s of ctx.sheep) {
    s.lastX = s.x;
    s.lastY = s.y;
  }

  // Pass 1: velocities/headings from local interactions (simultaneous update).
  for (let i = 0; i < ctx.sheep.length; i++) stepSheepHeading(ctx, i, dt);

  // Pass 2: integrate positions, then resolve constraints.
  for (let i = 0; i < ctx.sheep.length; i++) integrateSheep(ctx, ctx.sheep[i], dt);

  // Pass 3: positional pressure — sheep behave like an incompressible liquid.
  applyPressure(ctx.sheep, ctx.grid, ctx.p, dt);
  // Pressure displaces positions directly, so a herd leaning on the pen wall
  // can squeeze neighbours through the fence after pass 2 already resolved it
  // (an idle flock self-penned Long Meadow this way on the CI runner):
  // re-clamp the geometry so the wall wins over the squeeze.
  for (const s of ctx.sheep) {
    resolveFence(ctx.world, s, ctx.p.rSheep);
    resolveObstacles(ctx.world, s, ctx.p.rSheep);
    clampToBounds(ctx.world, s, ctx.p.rSheep);
  }
  for (const s of ctx.sheep) s.moveSpeed = Math.hypot(s.x - s.lastX, s.y - s.lastY) / dt;
  return state;
}

/**
 * Everything the two passes need, computed once per step: effective fear
 * radius/weight (enlarged while the bark boost is active), wind force, the
 * spatial grid, pen geometry and the barycenter of the free flock.
 */
function buildContext(state) {
  const { world, sheep, dog, params: p, rng, grid } = state;
  const n = sheep.length;

  const barkBoost = dog.barkBoost; // 0..1
  const fearR = p.fearRadius * (1 + (p.barkRadiusMul - 1) * barkBoost);
  const wDogEff = p.wDog * (1 + (p.barkWeightMul - 1) * barkBoost);

  // Wind force (mean + gust), world units.
  let windX = 0;
  let windY = 0;
  if (world.wind) {
    const g = 1 + (world.wind.gust || 0) * Math.sin(world.time * (world.wind.gustFreq || 0.7));
    windX = world.wind.x * g;
    windY = world.wind.y * g;
  }

  grid.clear();
  for (let i = 0; i < n; i++) grid.insert(i, sheep[i].x, sheep[i].y);

  // Barycenter of the free (unpenned) flock plus the gate as the fallback goal
  // for the last stragglers (documented deviation: the paper's model is purely
  // local, so a lone sheep would never rejoin the flock).
  let freeN = 0;
  let freeX = 0;
  let freeY = 0;
  for (let i = 0; i < n; i++) {
    const s = sheep[i];
    if (s.penned) continue;
    freeN++;
    freeX += s.x;
    freeY += s.y;
  }
  if (freeN > 1) {
    freeX /= freeN;
    freeY /= freeN;
  }

  return {
    world,
    sheep,
    dog,
    p,
    rng,
    grid,
    fearR2: fearR * fearR,
    wDogEff,
    windX,
    windY,
    freeN,
    freeGoal: { x: freeX, y: freeY },
    gateGoal: world.gatePoint,
  };
}

/**
 * One sheep's heading step: social term (attraction, alignment, repulsion), dog
 * repulsion, panic contagion, long-range cohesion, pen settling, wall avoidance,
 * then the turn-rate-limited heading integration.
 */
function stepSheepHeading(ctx, i, dt) {
  const { sheep, p } = ctx;
  const s = sheep[i];
  // Pressure memory: recent dog fear keeps the gate (funnel + admission) open
  // for a grace window after the panic itself has decayed away.
  if (!s.penned && s.panic >= p.penEntryPanic) s.pressureMem = p.penEntryGrace;
  else if (s.pressureMem > 0) s.pressureMem -= dt;
  if (s.penned) {
    stepPennedHeading(ctx, s, dt);
    return;
  }

  const order = gatherOrder(ctx, i, s);
  const att = attraction(ctx, s, order);
  const ali = alignment(ctx, att.nAtt);
  const rep = repulsion(ctx, s, order);

  const social = combineSocial(p, att, ali, rep);
  let sx = social.x;
  let sy = social.y;

  const dogTerm = dogRepulsion(ctx, s);
  s.scared = dogTerm.scared;
  updatePanic(ctx, s, att, dogTerm.scared, dt);

  // Fear breaks cohesion: scared sheep stop pulling toward the flock.
  const cohesionLoss = 1 - p.panicCohesionLoss * s.panic;
  sx *= cohesionLoss;
  sy *= cohesionLoss;

  const impl = cohesionPull(ctx, s);
  sx += impl.x;
  sy += impl.y;

  const entry = penEntryPull(ctx, s);
  sx += entry.x;
  sy += entry.y;

  const wall = wallAvoidance(ctx, s);
  sx += wall.x;
  sy += wall.y;

  const obst = obstacleAvoidance(ctx, s);
  sx += obst.x;
  sy += obst.y;

  applyHeading(ctx, s, { x: sx, y: sy, dogX: dogTerm.x, dogY: dogTerm.y }, dt);
}

/**
 * Neighbour indices within perception range (excluding `i`), plus the k
 * nearest ordered by distance. Penned sheep only interact with other penned
 * sheep: the pen is their safe zone, so the flock outside cannot drag them back
 * out of the gate.
 */
function gatherOrder(ctx, i, s) {
  const { grid, sheep, p } = ctx;
  grid.query(s.x, s.y, p.perception, gridQuery);
  candIdx.length = 0;
  candD2.length = 0;
  const perc2 = p.perception * p.perception;
  for (let q = 0; q < gridQuery.length; q++) {
    const j = gridQuery[q];
    if (j === i) continue;
    const o = sheep[j];
    if (o.penned !== s.penned) continue;
    const d2 = dist2(s.x, s.y, o.x, o.y);
    if (d2 > perc2) continue;
    candIdx.push(j);
    candD2.push(d2);
  }

  // k nearest (insertion sort of indices, small n)
  const k = Math.min(p.k, candIdx.length);
  const order = [];
  for (let c = 0; c < candIdx.length; c++) {
    let pos = order.length;
    while (pos > 0 && candD2[order[pos - 1]] > candD2[c]) pos--;
    order.splice(pos, 0, c);
    if (order.length > p.k) order.pop();
  }
  order.length = Math.min(k, order.length);
  return order;
}

/** S_Att over nAtt random of the k nearest, plus the panic contagion sum. */
function attraction(ctx, s, order) {
  const { sheep, p, rng } = ctx;
  const kk = order.length;
  let attX = 0;
  let attY = 0;
  let nAtt = 0;
  let panicSum = 0;
  let panicCount = 0;
  if (kk === 0) return { attX, attY, nAtt, panicSum, panicCount };

  // partial Fisher-Yates to pick nAtt distinct random neighbours
  const pool = [];
  for (let c = 0; c < kk; c++) pool.push(order[c]);
  const wantAtt = Math.min(p.nAtt, kk);
  for (let a = 0; a < wantAtt; a++) {
    const pick = a + Math.floor(rng() * (kk - a));
    const tmp = pool[a];
    pool[a] = pool[pick];
    pool[pick] = tmp;
    attIdx[a] = candIdx[pool[a]];
    const o = sheep[attIdx[a]];
    const dx = o.x - s.x;
    const dy = o.y - s.y;
    const d = Math.hypot(dx, dy) || 0.0001;
    attX += dx / d;
    attY += dy / d;
    nAtt++;
    // panic contagion from nearby neighbours
    const near = 1 - clamp(d / (p.dRep * 2.4), 0, 1);
    panicSum += o.panic * near;
    panicCount++;
  }
  return { attX, attY, nAtt, panicSum, panicCount };
}

/** S_Ali over nAli random of the attracting neighbours. */
function alignment(ctx, nAtt) {
  const { sheep, p, rng } = ctx;
  let aliX = 0;
  let aliY = 0;
  let nAli = 0;
  if (nAtt <= 0) return { aliX, aliY, nAli };
  const wantAli = Math.min(p.nAli, nAtt);
  for (let a = 0; a < wantAli; a++) {
    const pick = a + Math.floor(rng() * (nAtt - a));
    const tmp = attIdx[a];
    attIdx[a] = attIdx[pick];
    attIdx[pick] = tmp;
    const o = sheep[attIdx[a]];
    aliX += Math.cos(o.h);
    aliY += Math.sin(o.h);
    nAli++;
  }
  return { aliX, aliY, nAli };
}

/** S_Rep over every neighbour closer than dRep. */
function repulsion(ctx, s, order) {
  const { sheep, p } = ctx;
  let repX = 0;
  let repY = 0;
  let nRep = 0;
  const dRep2 = p.dRep * p.dRep;
  for (let c = 0; c < candIdx.length; c++) {
    if (candD2[c] > dRep2) continue;
    const o = sheep[candIdx[c]];
    const dx = o.x - s.x;
    const dy = o.y - s.y;
    const d = Math.hypot(dx, dy) || 0.0001;
    repX += dx / d;
    repY += dy / d;
    nRep++;
  }
  void order;
  return { repX, repY, nRep };
}

/** Fuse attraction, alignment and repulsion into the social force. */
function combineSocial(p, att, ali, rep) {
  let x = 0;
  let y = 0;
  if (att.nAtt > 0) {
    x += (p.wAtt / att.nAtt) * att.attX;
    y += (p.wAtt / att.nAtt) * att.attY;
  }
  if (ali.nAli > 0) {
    x += (p.wAli / ali.nAli) * ali.aliX;
    y += (p.wAli / ali.nAli) * ali.aliY;
  }
  if (rep.nRep > 0) {
    // S_Rep = -(wRep/nRep)·Σ unit(r_j - r_i)
    x -= (p.wRep / rep.nRep) * rep.repX;
    y -= (p.wRep / rep.nRep) * rep.repY;
  }
  return { x, y };
}

/** R_Dog: pushes the sheep out of the (possibly bark-boosted) fear radius. */
function dogRepulsion(ctx, s) {
  const { dog, wDogEff, fearR2 } = ctx;
  let x = 0;
  let y = 0;
  let scared = 0;
  const dDog2 = dist2(s.x, s.y, dog.x, dog.y);
  if (!s.penned && dDog2 < fearR2) {
    const dDog = Math.sqrt(dDog2) || 0.0001;
    const falloff = Math.sqrt(Math.max(0, 1 - dDog2 / fearR2));
    scared = falloff;
    const w = wDogEff * falloff * (1 + 0.55 * s.panic);
    x = (-(dog.x - s.x) / dDog) * w;
    y = (-(dog.y - s.y) / dDog) * w;
  }
  return { x, y, scared };
}

/** Panic field: fear plus what spreads between neighbours, minus decay. */
function updatePanic(ctx, s, att, scared, dt) {
  const { p } = ctx;
  const spread = att.panicCount > 0 ? (att.panicSum / att.panicCount) * p.panicSpread : 0;
  s.panic = clamp(
    s.panic + (scared * p.panicGain + spread - p.panicDecay * s.panic) * dt,
    0,
    1,
  );
}

/**
 * Long-range attraction (documented deviation): the paper's social term is
 * purely local (k nearest within perception), so a split flock can never
 * re-converge. Sheep further than `longRange` from their goal are pulled back
 * with a strength growing with distance; panic reduces it, so fear still
 * scatters the flock like a liquid. When the flock is already penned the goal is
 * the gate, not the barycenter inside the pen — otherwise a straggler would be
 * pulled straight into the outside of the fence.
 */
function cohesionPull(ctx, s) {
  const { p, freeN, freeGoal, gateGoal } = ctx;
  if (s.penned) return { x: 0, y: 0 };
  const goal = freeN <= 1 ? gateGoal : freeGoal;
  const dx = goal.x - s.x;
  const dy = goal.y - s.y;
  const d = Math.hypot(dx, dy) || 0.0001;
  if (d <= p.longRange) return { x: 0, y: 0 };
  const w = p.wLong * clamp((d - p.longRange) / p.longRange, 0, 1.6) * (1 - s.panic * 0.55);
  return { x: (dx / d) * w, y: (dy / d) * w };
}

/**
 * A short-range gate invitation makes entry deliberate instead of requiring
 * pixel-perfect dog pressure. It cannot drag a distant idle flock across the
 * field: only recently pressured sheep already near the opening receive it.
 */
function penEntryPull(ctx, s) {
  const { world, p } = ctx;
  const gate = world.gatePoint;
  const dx = gate.x - s.x;
  const dy = gate.y - s.y;
  const d = Math.hypot(dx, dy);
  if (s.panic < p.penEntryPanic || d > p.penAttractRadius || inPen(world.pen, s.x, s.y, 0)) {
    return { x: 0, y: 0 };
  }
  const inward = GATE_INWARD[world.pen.gate.side] || GATE_INWARD.left;
  const tx = gate.x + inward.x * p.penEntryDepth - s.x;
  const ty = gate.y + inward.y * p.penEntryDepth - s.y;
  const length = Math.hypot(tx, ty) || 1;
  const strength = p.penAttraction * (1 - 0.35 * (d / p.penAttractRadius));
  return { x: (tx / length) * strength, y: (ty / length) * strength };
}

/** Stable, far-side-first rest slots keep the gateway clear for new arrivals. */
function penRestTarget(ctx, s) {
  const { world, p } = ctx;
  const pen = world.pen;
  const pad = p.rSheep + 1;
  const cols = Math.max(1, Math.floor((pen.w - pad * 2) / p.penSpacing) + 1);
  const baseRows = Math.max(1, Math.floor((pen.h - pad * 2) / p.penSpacing) + 1);
  const rows = Math.max(baseRows, Math.ceil(ctx.sheep.length / cols));
  const spacingY = Math.min(p.penSpacing, (pen.h - pad * 2) / Math.max(1, rows - 1));
  const slot = (s.penSlot || 0) % (cols * rows);
  const col = cols - 1 - Math.floor(slot / rows);
  const row = slot % rows;
  const x = pen.x + pen.w / 2 + (col - (cols - 1) / 2) * p.penSpacing;
  return {
    // Campaign and generated gates face left; keep the whole approach lane open.
    x: pen.gate.side === 'left' ? Math.max(x, pen.x + p.penGateClearance) : x,
    y: pen.y + pen.h / 2 + (row - (rows - 1) / 2) * spacingY,
  };
}

/** Safe-zone movement: no flock noise or dog pressure, just a calm arrival. */
function stepPennedHeading(ctx, s, dt) {
  const { p, world } = ctx;
  const target = penRestTarget(ctx, s);
  const dx = target.x - s.x;
  const dy = target.y - s.y;
  const d = Math.hypot(dx, dy);
  s.scared = 0;
  s.penAge += dt;
  s.panic = Math.max(0, s.panic - p.panicDecay * s.panic * dt);
  const clearOfGate = world.pen.gate.side !== 'left' || s.x >= world.pen.x + p.penGateClearance;
  s.resting = clearOfGate && (d <= p.penRestRadius || s.penAge >= p.penSettleTime);
  if (s.resting) {
    s.vx = 0;
    s.vy = 0;
    return;
  }
  s.h = Math.atan2(dy, dx);
  const arrival = clamp(d / p.penArrive, 0, 1);
  const speed = p.speedSheep * p.calmSpeed * p.penSpeed * arrival * terrainFactor(world, s.x, s.y);
  // Steering directly into the slot avoids turn-rate orbiting at walking speed.
  s.vx = (dx / d) * speed;
  s.vy = (dy / d) * speed;
}

/**
 * Wall avoidance: sheep keep clear of the field boundaries, so the dog can never
 * pin a sheep against a wall (and a cornered sheep is not a dead end).
 */
function wallAvoidance(ctx, s) {
  const { p, world } = ctx;
  const m = p.edgeMargin;
  if (m <= 0 || s.penned) return { x: 0, y: 0 };
  let wx = 0;
  let wy = 0;
  if (s.x < m) wx += (m - s.x) / m;
  else if (s.x > world.w - m) wx -= (s.x - (world.w - m)) / m;
  if (s.y < m) wy += (m - s.y) / m;
  else if (s.y > world.h - m) wy -= (s.y - (world.h - m)) / m;
  if (wx === 0 && wy === 0) return { x: 0, y: 0 };
  return { x: wx * Math.abs(wx) * p.wWall, y: wy * Math.abs(wy) * p.wWall };
}

/**
 * Obstacle pre-steer: before a sheep ever touches a rock/tree it already slides
 * around it (tangent aligned with its heading) instead of pressing into the
 * block while the dog pushes from the far side. This is what keeps a sheep
 * driven at a rock from grinding on it: the flee force aims at the rock, the
 * tangential term carries the sheep around the silhouette.
 */
function obstacleAvoidance(ctx, s) {
  const { world, p } = ctx;
  let ax = 0;
  let ay = 0;
  for (let i = 0; i < world.obstacles.length; i++) {
    const o = world.obstacles[i];
    const dx = s.x - o.x;
    const dy = s.y - o.y;
    const d = Math.hypot(dx, dy) || 0.0001;
    const reach = o.r + p.rSheep + p.obstBand;
    if (d >= reach) continue;
    const w = 1 - Math.max(0, d - o.r - p.rSheep) / p.obstBand;
    let tx = -dy / d;
    let ty = dx / d;
    if (tx * Math.cos(s.h) + ty * Math.sin(s.h) < 0) {
      tx = -tx;
      ty = -ty;
    }
    ax += tx * w + (dx / d) * 0.6 * w;
    ay += ty * w + (dy / d) * 0.6 * w;
  }
  return { x: ax * p.wObst, y: ay * p.wObst };
}

/**
 * Turn the accumulated forces into a heading (turn-rate limited), then a speed:
 * calm sheep graze and amble, scared sheep run, mud slows, penned sheep settle.
 */
function applyHeading(ctx, s, f, dt) {
  const { p, rng, windX, windY, world } = ctx;

  // --- heading vector U ---
  let ux = p.alpha * Math.cos(s.h) + f.x + f.dogX + windX;
  let uy = p.alpha * Math.sin(s.h) + f.y + f.dogY + windY;

  // additive noise ε·N — calm sheep wander more (grazing), panicked sheep
  // are more directed.
  const activity = clamp(s.panic * 1.35, 0, 1);
  const eps =
    p.noise * (1 + p.panicNoise * s.panic) * (s.penned ? 0.25 : 1) *
    (1 + (1 - activity) * p.calmWander);
  const na = rng() * TAU;
  ux += Math.cos(na) * eps;
  uy += Math.sin(na) * eps;

  // --- integrate heading with a turn-rate limit ---
  const target = Math.atan2(uy, ux);
  const delta = angleDelta(target, s.h);
  const maxTurn = p.maxTurnRate * dt;
  s.h += clamp(delta, -maxTurn, maxTurn);
  if (s.h > Math.PI) s.h -= TAU;
  if (s.h < -Math.PI) s.h += TAU;

  let speed =
    p.speedSheep * (p.calmSpeed + (1 - p.calmSpeed) * activity) +
    (p.speedSheepPanic - p.speedSheep) * s.panic;
  speed *= terrainFactor(world, s.x, s.y);
  s.resting = false;
  s.vx = Math.cos(s.h) * speed;
  s.vy = Math.sin(s.h) * speed;
}

/** Pass 2 for one sheep: move, then slide around obstacles/fence/bounds. */
function integrateSheep(ctx, s, dt) {
  const { world, p, rng } = ctx;
  s.x += s.vx * dt;
  s.y += s.vy * dt;

  if (resolveObstacles(world, s, p.rSheep)) slideAroundObstacle(world, s, p);
  const fenceHit = resolveFence(world, s, p.rSheep, p.rSheep + p.fenceFunnel);
  const gateOpen = s.panic >= p.penEntryPanic || s.pressureMem > 0;
  if (fenceHit && !s.penned && gateOpen) {
    // Only pressured sheep funnel toward the gate: a calm flock brushing the
    // fence would otherwise be walked to the opening and pen itself.
    const want = Math.atan2(fenceHit.ty, fenceHit.tx);
    s.h += angleDelta(want, s.h) * 0.6;
  }
  const boundNormal = clampToBounds(world, s, p.rSheep);
  if (boundNormal) {
    s.h = slideHeading(boundNormal, s.h) + (rng() - 0.5) * 0.35;
  }

  const wasPenned = s.penned;
  s.penned = inPen(world.pen, s.x, s.y);
  if (s.penned && !wasPenned && !gateOpen) rejectCalmEntry(ctx, s);
  if (!s.penned) {
    s.resting = false;
    s.penAge = 0;
  }
}

/**
 * The gate admits sheep only under pressure (same bar as penEntryPull): a calm
 * sheep that drifts through the opening is placed back outside instead of
 * volunteering into the pen — the dog has to earn every entry. Without this an
 * idle flock that brushes the fence slowly self-pens (measured on the
 * idle-flock flow test, Long Meadow).
 */
function rejectCalmEntry(ctx, s) {
  const { world, p } = ctx;
  const inward = GATE_INWARD[world.pen.gate.side] || GATE_INWARD.left;
  s.x = world.gatePoint.x - inward.x * (p.rSheep + 1);
  s.y = world.gatePoint.y - inward.y * (p.rSheep + 1);
  s.penned = false;
  s.resting = false;
  s.penAge = 0;
  const out = Math.atan2(-inward.y, -inward.x);
  s.h += angleDelta(out, s.h) * 0.8;
}

/**
 * Slide around rocks/trees: pick the tangent closest to the current heading, so
 * the flock flows around an obstacle instead of bouncing off.
 */
function slideAroundObstacle(world, s, p) {
  let ox = 0;
  let oy = 0;
  for (let o = 0; o < world.obstacles.length; o++) {
    const ob = world.obstacles[o];
    const d2 = dist2(s.x, s.y, ob.x, ob.y);
    if (d2 < (ob.r + p.rSheep + 2) * (ob.r + p.rSheep + 2)) {
      ox += s.x - ob.x;
      oy += s.y - ob.y;
    }
  }
  const on = Math.hypot(ox, oy) || 1;
  const nx = ox / on;
  const ny = oy / on;
  let tx = -ny;
  let ty = nx;
  if (Math.cos(s.h) * tx + Math.sin(s.h) * ty < 0) {
    tx = -tx;
    ty = -ty;
  }
  s.h += angleDelta(Math.atan2(ty, tx), s.h) * 0.35;
}

/**
 * Heading after hitting a wall with the given normal: pick the tangent that is
 * closest to the current heading and blend toward it, so agents slide along
 * walls (and funnel along the pen wall toward the gate) instead of bouncing.
 */
function slideHeading(normal, heading) {
  let tx = -normal.y;
  let ty = normal.x;
  if (Math.cos(heading) * tx + Math.sin(heading) * ty < 0) {
    tx = -tx;
    ty = -ty;
  }
  const want = Math.atan2(ty, tx);
  return heading + angleDelta(want, heading) * 0.55;
}

/** Resolve overlapping pairs (capped displacement) so the flock cannot stack. */
function applyPressure(sheep, grid, p, dt) {
  const n = sheep.length;
  const minD = p.rSheep * 2.05;
  const minD2 = minD * minD;
  const strength = Math.min(1, p.pressure * dt * 60 * 0.5);
  for (let i = 0; i < n; i++) {
    const a = sheep[i];
    grid.query(a.x, a.y, minD, gridQuery);
    for (let q = 0; q < gridQuery.length; q++) {
      const j = gridQuery[q];
      if (j <= i) continue;
      const b = sheep[j];
      const d2 = dist2(a.x, a.y, b.x, b.y);
      if (d2 >= minD2 || d2 === 0 || (a.resting && b.resting)) continue;
      const d = Math.sqrt(d2);
      const push = ((minD - d) / d) * 0.5 * strength;
      const dx = (a.x - b.x) * push;
      const dy = (a.y - b.y) * push;
      displacePair(a, b, dx, dy);
    }
  }
}

/** Separate a pair; an arrival wakes a rester instead of making a wall. */
function displacePair(a, b, dx, dy) {
  if (a.resting !== b.resting) {
    a.penAge = 0;
    b.penAge = 0;
    a.resting = false;
    b.resting = false;
  }
  a.x += dx;
  a.y += dy;
  b.x -= dx;
  b.y -= dy;
}
