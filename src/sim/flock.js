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

export function stepFlock(state, dt) {
  const { world, sheep, dog, params: p, rng, grid, bark } = state;
  const n = sheep.length;
  const t = world.time;

  // Effective fear radius/weight — enlarged while the bark boost is active.
  const barkBoost = dog.barkBoost; // 0..1
  const fearR = p.fearRadius * (1 + (p.barkRadiusMul - 1) * barkBoost);
  const wDogEff = p.wDog * (1 + (p.barkWeightMul - 1) * barkBoost);
  const fearR2 = fearR * fearR;

  // Wind force (mean + gust), world units.
  let windX = 0;
  let windY = 0;
  if (world.wind) {
    const g = 1 + (world.wind.gust || 0) * Math.sin(t * (world.wind.gustFreq || 0.7));
    windX = world.wind.x * g;
    windY = world.wind.y * g;
  }

  grid.clear();
  for (let i = 0; i < n; i++) grid.insert(i, sheep[i].x, sheep[i].y);

  // Pen centre + radius, used to settle penned sheep.
  const pen = world.pen;
  const penCx = pen.x + pen.w / 2;
  const penCy = pen.y + pen.h / 2;
  const penHalf = Math.min(pen.w, pen.h) / 2;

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
  const freeGoal = { x: freeX, y: freeY };
  const gateGoal = world.gatePoint;

  // Pass 1: velocities/headings from local interactions (simultaneous update).
  for (let i = 0; i < n; i++) {
    const s = sheep[i];

    // --- gather candidates within perception range ---
    // Penned sheep only interact with other penned sheep: the pen is their
    // safe zone, so the flock outside cannot drag them back out of the gate.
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

    // --- k nearest (insertion sort of indices, small n) ---
    const k = Math.min(p.k, candIdx.length);
    const order = [];
    for (let c = 0; c < candIdx.length; c++) {
      let pos = order.length;
      while (pos > 0 && candD2[order[pos - 1]] > candD2[c]) pos--;
      order.splice(pos, 0, c);
      if (order.length > p.k) order.pop();
    }

    // --- S_Att over nAtt random of the k nearest ---
    let attX = 0;
    let attY = 0;
    let nAtt = 0;
    let panicSum = 0;
    let panicCount = 0;
    const kk = Math.min(k, order.length);
    if (kk > 0) {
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
    }

    // --- S_Ali over nAli random of the attracting neighbours ---
    let aliX = 0;
    let aliY = 0;
    let nAli = 0;
    if (nAtt > 0) {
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
    }

    // --- S_Rep over every neighbour closer than dRep ---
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

    // --- fuse the social term ---
    let sx = 0;
    let sy = 0;
    if (nAtt > 0) {
      sx += (p.wAtt / nAtt) * attX;
      sy += (p.wAtt / nAtt) * attY;
    }
    if (nAli > 0) {
      sx += (p.wAli / nAli) * aliX;
      sy += (p.wAli / nAli) * aliY;
    }
    if (nRep > 0) {
      // S_Rep = -(wRep/nRep)·Σ unit(r_j - r_i)
      sx -= (p.wRep / nRep) * repX;
      sy -= (p.wRep / nRep) * repY;
    }

    // --- R_Dog ---
    let dogX = 0;
    let dogY = 0;
    let scared = 0;
    const dDog2 = dist2(s.x, s.y, dog.x, dog.y);
    if (!s.penned && dDog2 < fearR2) {
      const dDog = Math.sqrt(dDog2) || 0.0001;
      const falloff = Math.sqrt(Math.max(0, 1 - dDog2 / fearR2));
      scared = falloff;
      const w = wDogEff * falloff * (1 + 0.55 * s.panic);
      dogX = (-(dog.x - s.x) / dDog) * w;
      dogY = (-(dog.y - s.y) / dDog) * w;
    }
    s.scared = scared;

    // --- panic field ---
    const spread = panicCount > 0 ? (panicSum / panicCount) * p.panicSpread : 0;
    s.panic = clamp(
      s.panic + (scared * p.panicGain + spread - p.panicDecay * s.panic) * dt,
      0,
      1,
    );

    // Fear breaks cohesion: scared sheep stop pulling toward the flock.
    const cohesionLoss = 1 - p.panicCohesionLoss * s.panic;
    sx *= cohesionLoss;
    sy *= cohesionLoss;

    // Long-range attraction (documented deviation): the paper's social term is
    // purely local (k nearest within perception), so a split flock can never
    // re-converge. Sheep further than `longRange` from their goal are pulled
    // back with a strength growing with distance; panic reduces it, so fear
    // still scatters the flock like a liquid. When the flock is already penned
    // the goal is the gate, not the barycenter inside the pen — otherwise a
    // straggler would be pulled straight into the outside of the fence.
    if (!s.penned) {
      const goal = freeN <= 1 ? gateGoal : freeGoal;
      const dx = goal.x - s.x;
      const dy = goal.y - s.y;
      const d = Math.hypot(dx, dy) || 0.0001;
      if (d > p.longRange) {
        const w = p.wLong * clamp((d - p.longRange) / p.longRange, 0, 1.6) * (1 - s.panic * 0.55);
        sx += (dx / d) * w;
        sy += (dy / d) * w;
      }
    }

    // Penned sheep settle toward the middle of the pen instead of drifting out.
    if (s.penned) {
      const dx = penCx - s.x;
      const dy = penCy - s.y;
      const d = Math.hypot(dx, dy) || 0.0001;
      const pull = p.wPen * clamp(d / (penHalf * 0.7), 0, 1.4);
      sx += (dx / d) * pull;
      sy += (dy / d) * pull;
    }

    // Wall avoidance: sheep keep clear of the field boundaries, so the dog can
    // never pin a sheep against a wall (and a cornered sheep is not a dead end).
    const m = p.edgeMargin;
    if (m > 0 && !s.penned) {
      let wx = 0;
      let wy = 0;
      if (s.x < m) wx += (m - s.x) / m;
      else if (s.x > world.w - m) wx -= (s.x - (world.w - m)) / m;
      if (s.y < m) wy += (m - s.y) / m;
      else if (s.y > world.h - m) wy -= (s.y - (world.h - m)) / m;
      if (wx !== 0 || wy !== 0) {
        sx += wx * Math.abs(wx) * p.wWall;
        sy += wy * Math.abs(wy) * p.wWall;
      }
    }

    // --- heading vector U ---
    let ux = p.alpha * Math.cos(s.h) + sx + dogX + windX;
    let uy = p.alpha * Math.sin(s.h) + sy + dogY + windY;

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

    // --- speed: calm sheep graze and amble, scared sheep run, mud slows,
    //     penned sheep settle ---
    let speed =
      p.speedSheep * (p.calmSpeed + (1 - p.calmSpeed) * activity) +
      (p.speedSheepPanic - p.speedSheep) * s.panic;
    speed *= terrainFactor(world, s.x, s.y);
    if (s.penned) speed *= 0.42;
    s.vx = Math.cos(s.h) * speed;
    s.vy = Math.sin(s.h) * speed;
  }

  // Pass 2: integrate positions, then resolve constraints.
  for (let i = 0; i < n; i++) {
    const s = sheep[i];
    s.x += s.vx * dt;
    s.y += s.vy * dt;

    if (resolveObstacles(world, s, p.rSheep)) {
      // Slide around rocks/trees: pick the tangent closest to the current
      // heading, so the flock flows around an obstacle instead of bouncing off.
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
    const fenceHit = resolveFence(world, s, p.rSheep, p.rSheep + p.fenceFunnel);
    if (fenceHit) {
      // Funnel along the fence toward the gate instead of bouncing off it.
      const want = Math.atan2(fenceHit.ty, fenceHit.tx);
      s.h += angleDelta(want, s.h) * 0.6;
    }
    const boundNormal = clampToBounds(world, s, p.rSheep);
    if (boundNormal) {
      s.h = slideHeading(boundNormal, s.h) + (rng() - 0.5) * 0.35;
    }

    s.penned = inPen(world.pen, s.x, s.y);
  }

  // Pass 3: positional pressure — sheep behave like an incompressible liquid.
  applyPressure(sheep, grid, p, dt);
  return state;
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
      if (d2 >= minD2 || d2 === 0) continue;
      const d = Math.sqrt(d2);
      const push = ((minD - d) / d) * 0.5 * strength;
      const dx = (a.x - b.x) * push;
      const dy = (a.y - b.y) * push;
      a.x += dx;
      a.y += dy;
      b.x -= dx;
      b.y -= dy;
    }
  }
}
