// Terrain, pen floor and fences: everything drawn flat on the ground plane
// before the actors. Split out of the renderer so the projection code lives in
// one place and the main loop stays readable.

import { TAU } from '../core/vec2.js';

const GRASS_TILE_WORLD = 150;
const PEN_TILE_WORLD = 74;
const MUD_TILE_WORLD = 86;
/** The grass runs past the playfield so the player never sees the void. */
const GRASS_PAD = 300;

const RAIL_HEIGHT = 46;
const POST_HEIGHT = 58;
const FLAG_HEIGHT = 72;

/**
 * Blit a tile, mirrored on alternate rows/columns so a repeating tile cannot
 * show a seam. Kept as one helper so the mirroring transform stays in one place.
 */
export function tileImage(ctx, img, r, mirror = 0) {
  ctx.save();
  ctx.translate(r.x + r.w / 2, r.y + r.h / 2);
  ctx.scale(mirror & 1 ? -1 : 1, mirror & 2 ? -1 : 1);
  ctx.drawImage(img, -r.w / 2, -r.h / 2, r.w, r.h);
  ctx.restore();
}

/** Project a ground rectangle into a path on the canvas (used for clipping). */
function groundPath(ctx, cam, rect) {
  const corners = [
    [rect.x, rect.y],
    [rect.x + rect.w, rect.y],
    [rect.x + rect.w, rect.y + rect.h],
    [rect.x, rect.y + rect.h],
  ];
  ctx.beginPath();
  corners.forEach(([cx, cz], i) => {
    const p = cam.project(cx, cz);
    if (i === 0) ctx.moveTo(p.sx, p.sy);
    else ctx.lineTo(p.sx, p.sy);
  });
  ctx.closePath();
}

/**
 * Draw a rectangular ground region as perspective bands of tiles, clipped to the
 * region's projected quad. Bands are aligned to the tile grid so the perspective
 * scale is constant inside a band (rows never show a seam), and the region
 * bounds are enforced by the clip path — the tiles themselves are drawn whole.
 */
export function drawGroundRect(ctx, cam, img, tileWorld, rect, clipRect) {
  const clip = clipRect || rect;
  ctx.save();
  groundPath(ctx, cam, clip);
  ctx.clip();

  const zTop = Math.max(rect.y, cam.unprojectZ(-40));
  const zBottom = Math.min(rect.y + rect.h, cam.unprojectZ(cam.h + 40));
  if (zBottom <= zTop) {
    ctx.restore();
    return;
  }
  const firstBand = Math.floor(zTop / tileWorld);
  const lastBand = Math.ceil(zBottom / tileWorld);
  for (let band = firstBand; band < lastBand; band++) {
    drawTileBand(ctx, cam, img, tileWorld, rect, band);
  }
  ctx.restore();
}

/** One z band of a ground region: the tile row across it. */
function drawTileBand(ctx, cam, img, tileWorld, rect, band) {
  const za = Math.max(rect.y, band * tileWorld);
  const zb = Math.min(rect.y + rect.h, (band + 1) * tileWorld);
  if (zb <= za) return;
  const syA = cam.project(rect.x, za).sy;
  const syB = cam.project(rect.x, zb).sy;
  if (syB < -30 || syA > cam.h + 30) return;

  const sxScale = cam.zoom * cam.project(rect.x, (za + zb) / 2).persp;
  const tw = tileWorld * sxScale;
  const firstTile = Math.floor(rect.x / tileWorld) - 2;
  const lastTile = Math.ceil((rect.x + rect.w) / tileWorld) + 2;
  for (let i = firstTile; i < lastTile; i++) {
    const tx0 = cam.w / 2 + (i * tileWorld - cam.x) * sxScale;
    if (tx0 + tw < -8 || tx0 > cam.w + 8) continue;
    tileImage(ctx, img, { x: tx0 - 0.5, y: syA - 0.5, w: tw + 1, h: syB - syA + 1 });
  }
}

/** Grass, mud ponds, pen floor and the soft hedge line that marks the field. */
export function drawTerrain(ctx, cam, assets, world) {
  ctx.fillStyle = '#16240f';
  ctx.fillRect(0, 0, cam.w, cam.h);

  drawGroundRect(ctx, cam, assets.grass, GRASS_TILE_WORLD, {
    x: -GRASS_PAD,
    y: -GRASS_PAD,
    w: world.w + GRASS_PAD * 2,
    h: world.h + GRASS_PAD * 2,
  });

  for (const m of world.mud) drawMud(ctx, cam, assets, m);
  drawGroundRect(ctx, cam, assets.pen, PEN_TILE_WORLD, world.pen, world.pen);
  drawFieldEdge(ctx, cam, world);
}

/** A mud pond: an elliptical patch of the mud tile, clipped to its own shape. */
function drawMud(ctx, cam, assets, m) {
  const rx = m.rx || m.w / 2;
  const ry = m.ry || m.h / 2;
  const cx = m.cx !== undefined ? m.cx : m.x + rx;
  const cy = m.cy !== undefined ? m.cy : m.y + ry;

  ctx.save();
  ctx.beginPath();
  const steps = 28;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * TAU;
    const p = cam.project(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry);
    if (i === 0) ctx.moveTo(p.sx, p.sy);
    else ctx.lineTo(p.sx, p.sy);
  }
  ctx.closePath();
  ctx.clip();
  drawGroundRect(
    ctx,
    cam,
    assets.mud,
    MUD_TILE_WORLD,
    { x: cx - rx, y: cy - ry, w: rx * 2, h: ry * 2 },
    { x: cx - rx - 10, y: cy - ry - 10, w: rx * 2 + 20, h: ry * 2 + 20 },
  );
  ctx.restore();
}

/** Field limit: a soft dark hedge line around the playable rectangle. */
function drawFieldEdge(ctx, cam, world) {
  ctx.save();
  groundPath(ctx, cam, { x: 0, y: 0, w: world.w, h: world.h });
  ctx.strokeStyle = 'rgba(9, 20, 7, 0.35)';
  ctx.lineWidth = Math.max(6, 16 * cam.zoom);
  ctx.stroke();
  ctx.restore();
}

/** Fences: rails + posts on the ground plane, plus the pennants at the gate. */
export function drawFence(ctx, cam, world) {
  for (const seg of world.fence) drawFenceSegment(ctx, cam, seg);
  const gate = world.pen.gate;
  if (gate && world.gatePoint) drawGateFlags(ctx, cam, gate, world.gatePoint);
}

function drawFenceSegment(ctx, cam, seg) {
  const dx = seg.x2 - seg.x1;
  const dy = seg.y2 - seg.y1;
  const len = Math.hypot(dx, dy) || 1;
  const steps = Math.max(2, Math.round(len / 26));

  // rail: two passes (dark outline, then wood)
  for (let pass = 0; pass < 2; pass++) drawRail(ctx, cam, seg, steps, pass);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    drawPost(ctx, cam, seg.x1 + dx * t, seg.y1 + dy * t);
  }
}

function drawRail(ctx, cam, seg, steps, pass) {
  const dx = seg.x2 - seg.x1;
  const dy = seg.y2 - seg.y1;
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const p = cam.project(seg.x1 + dx * t, seg.y1 + dy * t);
    const lift = RAIL_HEIGHT * p.scale * 0.55;
    if (i === 0) ctx.moveTo(p.sx, p.sy - lift);
    else ctx.lineTo(p.sx, p.sy - lift);
  }
  ctx.lineWidth = pass === 0 ? Math.max(4, 7 * cam.zoom) : Math.max(2, 4 * cam.zoom);
  ctx.strokeStyle = pass === 0 ? 'rgba(40,26,14,0.85)' : '#b08046';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();
}

function drawPost(ctx, cam, wx, wz) {
  const p = cam.project(wx, wz);
  const ph = POST_HEIGHT * p.scale;
  const pw = Math.max(2.5, 6 * p.scale);
  ctx.fillStyle = 'rgba(24,15,8,0.45)';
  ctx.fillRect(p.sx - pw / 2 - 1, p.sy - ph * 0.93, pw + 2, ph * 0.95);
  ctx.fillStyle = '#8a6039';
  ctx.fillRect(p.sx - pw / 2, p.sy - ph, pw, ph);
  ctx.fillStyle = '#c79a63';
  ctx.fillRect(p.sx - pw / 2, p.sy - ph, pw, Math.max(1.5, ph * 0.16));
}

/** Gate markers: two posts with little pennants at the gap edges. */
function drawGateFlags(ctx, cam, gate, g) {
  const half = (gate.width || 110) / 2;
  const vertical = gate.side === 'left' || gate.side === 'right';
  const posts = vertical
    ? [
        [g.x, g.y - half],
        [g.x, g.y + half],
      ]
    : [
        [g.x - half, g.y],
        [g.x + half, g.y],
      ];
  for (const [px, pz] of posts) {
    const p = cam.project(px, pz);
    const ph = FLAG_HEIGHT * p.scale;
    const pw = Math.max(3, 7 * p.scale);
    ctx.fillStyle = '#8a6039';
    ctx.fillRect(p.sx - pw / 2, p.sy - ph, pw, ph);
    ctx.fillStyle = '#e2553c';
    ctx.beginPath();
    ctx.moveTo(p.sx + pw / 2, p.sy - ph);
    ctx.lineTo(p.sx + pw / 2 + 16 * p.scale, p.sy - ph + 6 * p.scale);
    ctx.lineTo(p.sx + pw / 2, p.sy - ph + 12 * p.scale);
    ctx.closePath();
    ctx.fill();
  }
}
