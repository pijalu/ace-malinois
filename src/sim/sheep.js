// Sheep state factory.

import { TAU } from '../core/vec2.js';

let nextId = 1;

export function createSheep(x, y, rng, heading) {
  return {
    id: nextId++,
    x,
    y,
    h: heading !== undefined ? heading : rng() * TAU, // heading angle (radians, 0 = +x)
    vx: 0,
    vy: 0,
    moveSpeed: 0, // actual post-collision translation; lying art keys off this
    lastX: x,
    lastY: y,
    panic: 0, // 0..1 fear state (spreads to neighbours -> liquid waves)
    penned: false, // inside the pen rectangle last step
    penSlot: 0, // deterministic resting-place index, assigned in flock spawn order
    penAge: 0, // seconds spent settling inside; bounds traffic behind resters
    resting: false, // settled locally; arrivals can wake it instead of deadlocking
    scared: 0, // 0..1 how strongly the dog currently pushes this sheep
  };
}

/** Scatter a flock around a cluster centre. */
export function spawnCluster(list, cluster, rng, world) {
  const { x: cx, y: cy, r: radius, n: count } = cluster;
  let placed = 0;
  let guard = 0;
  while (placed < count && guard < count * 200) {
    guard++;
    const a = rng() * TAU;
    const r = Math.sqrt(rng()) * radius;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (x < 40 || y < 40 || x > world.w - 40 || y > world.h - 40) continue;
    let ok = true;
    for (const o of world.obstacles) {
      if (Math.hypot(o.x - x, o.y - y) < o.r + 40) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    list.push(createSheep(x, y, rng));
    placed++;
  }
  return list;
}
