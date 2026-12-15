// World: bounds, obstacles, terrain regions, pen with fenced gate, wind.
// Pure data + geometry helpers; no rendering and no DOM.

import { clamp, dist2, pointInRect } from '../core/vec2.js';

/**
 * Build fence segments for a pen rectangle with a gap (gate) on one side.
 * Segments are axis aligned: {x1,y1,x2,y2}.
 */
export function buildFence(pen) {
  const { x, y, w, h } = pen;
  const gate = pen.gate || { side: 'left', width: 120, offset: 0 };
  const segs = [];
  /**
   * Emit a straight pen edge, split around the gate gap when this edge carries
   * the gate. `len` is the edge length, `horizontal` tells which axis it spans.
   */
  const pushEdge = (ax, ay, bx, by, horizontal, isGateSide) => {
    const len = horizontal ? bx - ax : by - ay;
    if (!isGateSide) {
      segs.push({ x1: ax, y1: ay, x2: bx, y2: by });
      return;
    }
    const gap = Math.min(gate.width, len - 20);
    const centre = len * 0.5 + (gate.offset || 0);
    const g0 = clamp(centre - gap / 2, 0, len);
    const g1 = clamp(centre + gap / 2, 0, len);
    if (horizontal) {
      if (g0 > 1) segs.push({ x1: ax, y1: ay, x2: ax + g0, y2: ay });
      if (g1 < len - 1) segs.push({ x1: ax + g1, y1: ay, x2: bx, y2: by });
    } else {
      if (g0 > 1) segs.push({ x1: ax, y1: ay, x2: ax, y2: ay + g0 });
      if (g1 < len - 1) segs.push({ x1: ax, y1: ay + g1, x2: bx, y2: by });
    }
  };
  const side = gate.side;
  pushEdge(x, y, x + w, y, true, side === 'top');
  pushEdge(x + w, y, x + w, y + h, false, side === 'right');
  pushEdge(x, y + h, x + w, y + h, true, side === 'bottom');
  pushEdge(x, y, x, y + h, false, side === 'left');
  return segs;
}

export function createWorld(level) {
  const pen = {
    x: level.pen.x,
    y: level.pen.y,
    w: level.pen.w,
    h: level.pen.h,
    gate: level.pen.gate || { side: 'left', width: 110, offset: 0 },
  };
  const world = {
    w: level.world.w,
    h: level.world.h,
    obstacles: (level.obstacles || []).map((o) => ({ ...o })),
    mud: (level.mud || []).map((m) => ({ ...m })),
    pen,
    fence: buildFence(pen),
    wind: level.wind || null,
    time: 0,
  };
  world.gatePoint = gateCentre(pen);
  return world;
}

/** Centre of the gate gap in the pen fence. */
export function gateCentre(pen) {
  const gate = pen.gate || { side: 'left', width: 110, offset: 0 };
  switch (gate.side) {
    case 'top':
      return { x: pen.x + pen.w / 2 + (gate.offset || 0), y: pen.y };
    case 'bottom':
      return { x: pen.x + pen.w / 2 + (gate.offset || 0), y: pen.y + pen.h };
    case 'right':
      return { x: pen.x + pen.w, y: pen.y + pen.h / 2 + (gate.offset || 0) };
    default:
      return { x: pen.x, y: pen.y + pen.h / 2 + (gate.offset || 0) };
  }
}

export function penCentre(pen) {
  return { x: pen.x + pen.w / 2, y: pen.y + pen.h / 2 };
}

/** Pen interior test with a small inset so sheep must be properly inside. */
export function inPen(pen, x, y, inset = 8) {
  return pointInRect(x, y, {
    x: pen.x + inset,
    y: pen.y + inset,
    w: pen.w - inset * 2,
    h: pen.h - inset * 2,
  });
}

/** Speed factor for terrain at (x, y): 1 on grass, slower in mud regions. */
export function terrainFactor(world, x, y) {
  let f = 1;
  for (let i = 0; i < world.mud.length; i++) {
    const m = world.mud[i];
    const rx = m.rx || m.w / 2;
    const ry = m.ry || m.h / 2;
    const cx = m.cx !== undefined ? m.cx : m.x + rx;
    const cy = m.cy !== undefined ? m.cy : m.y + ry;
    const dx = (x - cx) / rx;
    const dy = (y - cy) / ry;
    if (dx * dx + dy * dy < 1) f *= m.slow || 0.55;
  }
  return f;
}

/**
 * Push a circle (x, y, r) out of the nearest obstacle.
 * Returns true when a correction was applied (written back into `p`).
 */
export function resolveObstacles(world, p, r) {
  let hit = false;
  for (let i = 0; i < world.obstacles.length; i++) {
    const o = world.obstacles[i];
    const rr = o.r + r;
    const d2 = dist2(o.x, o.y, p.x, p.y);
    if (d2 < rr * rr) {
      const d = Math.sqrt(d2) || 0.0001;
      p.x = o.x + ((p.x - o.x) / d) * rr;
      p.y = o.y + ((p.y - o.y) / d) * rr;
      hit = true;
    }
  }
  return hit;
}


/**
 * Tangent along a fence segment, oriented toward the gate on its dominant axis:
 * sheep use it to funnel to the opening instead of jittering against the wall.
 */
function funnelTangent(world, seg, cx, cy) {
  const dx = seg.x2 - seg.x1;
  const dy = seg.y2 - seg.y1;
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  let tx = horizontal ? Math.sign(dx) || 1 : 0;
  let ty = horizontal ? 0 : Math.sign(dy) || 1;
  const gate = world.gatePoint;
  if (!gate) return { x: tx, y: ty };
  if (horizontal) tx = gate.x - cx <= 0 ? -Math.abs(tx) : Math.abs(tx);
  else ty = gate.y - cy <= 0 ? -Math.abs(ty) : Math.abs(ty);
  return { x: tx, y: ty };
}

/**
 * Keep a circle out of the pen fence. Returns the collision info or null:
 * { x, y, nx, ny, tx, ty } where (nx, ny) is the push-out normal and (tx, ty)
 * is the tangent that leads along the fence toward the gate — sheep use it to
 * funnel to the opening instead of jittering against the wall.
 *
 * `band` (optional, > r) is the detection radius for the funnel tangent: sheep
 * that come close to a fence without touching it are still steered along it,
 * which keeps them out of the dead pockets at the pen corners.
 */
export function resolveFence(world, p, r, band) {
  const reach = band !== undefined && band > r ? band : r;
  let hitInfo = null;
  for (let i = 0; i < world.fence.length; i++) {
    const seg = world.fence[i];
    const dx = seg.x2 - seg.x1;
    const dy = seg.y2 - seg.y1;
    const l2 = dx * dx + dy * dy || 1;
    let t = ((p.x - seg.x1) * dx + (p.y - seg.y1) * dy) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const cx = seg.x1 + dx * t;
    const cy = seg.y1 + dy * t;
    const nx = p.x - cx;
    const ny = p.y - cy;
    const d = Math.hypot(nx, ny) || 0.0001;
    if (d >= reach) continue;

    if (d < r) {
      // hard push-out
      p.x = cx + (nx / d) * r;
      p.y = cy + (ny / d) * r;
    }

    const tangent = funnelTangent(world, seg, cx, cy);
    if (!hitInfo || d < hitInfo.d) {
      hitInfo = { x: p.x, y: p.y, nx: nx / d, ny: ny / d, tx: tangent.x, ty: tangent.y, d };
    }
  }
  return hitInfo;
}

/** Soft world bounds: clamp and report the inward normal when clamped. */
export function clampToBounds(world, p, r) {
  const before = { x: p.x, y: p.y };
  p.x = clamp(p.x, r, world.w - r);
  p.y = clamp(p.y, r, world.h - r);
  if (before.x !== p.x || before.y !== p.y) {
    // Inward normal: point from the clamped position back toward the interior.
    return {
      x: p.x !== before.x ? Math.sign(p.x - before.x) : 0,
      y: p.y !== before.y ? Math.sign(p.y - before.y) : 0,
    };
  }
  return null;
}

/**
 * The pen is a safe zone for sheep: the dog is not allowed inside it (it would
 * scatter the flock it just gathered). Push the dog out through the nearest
 * wall. Returns the escape normal, or null when the dog is outside.
 */
export function resolvePenForDog(world, p, r) {
  const pen = world.pen;
  const pad = r;
  if (
    p.x < pen.x - pad ||
    p.x > pen.x + pen.w + pad ||
    p.y < pen.y - pad ||
    p.y > pen.y + pen.h + pad
  ) {
    return null;
  }
  // distances to each wall (how far the dog would have to travel to get out)
  const left = p.x - (pen.x - pad);
  const right = pen.x + pen.w + pad - p.x;
  const top = p.y - (pen.y - pad);
  const bottom = pen.y + pen.h + pad - p.y;
  const m = Math.min(left, right, top, bottom);
  if (m === left) {
    p.x = pen.x - pad;
    return { x: -1, y: 0 };
  }
  if (m === right) {
    p.x = pen.x + pen.w + pad;
    return { x: 1, y: 0 };
  }
  if (m === top) {
    p.y = pen.y - pad;
    return { x: 0, y: -1 };
  }
  p.y = pen.y + pen.h + pad;
  return { x: 0, y: 1 };
}
