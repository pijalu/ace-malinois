// Minimap + optional flock-metrics overlay. Reads the game state only.

import { TAU, clamp } from '../core/vec2.js';

/** Draw the minimap (bottom-left) and, when enabled, the metrics readout. */
export function drawMinimap(view) {
  const { ctx, cam, w, h, game, ui } = view;
  if (ui && ui.showMetrics) drawMetrics(ctx, game);
  const world = game.world;
  const maxW = w < 560 ? 96 : 168;
  const scale = maxW / world.w;
  const mw = world.w * scale;
  const mh = world.h * scale;
  const ox = 14;
  const oy = h - mh - 14;

  ctx.save();
  ctx.globalAlpha = 0.86;
  ctx.fillStyle = 'rgba(10,18,10,0.66)';
  ctx.beginPath();
  ctx.roundRect(ox - 4, oy - 4, mw + 8, mh + 8, 8);
  ctx.fill();
  drawMinimapTerrain(ctx, world, { ox, oy, scale });
  const dotR = w < 560 ? 1.4 : 1.9;
  for (const s of game.sheep) {
    ctx.fillStyle = s.penned ? '#8ff2a5' : s.panic > 0.5 ? '#ffb27a' : '#f7f1e2';
    ctx.beginPath();
    ctx.arc(ox + s.x * scale, oy + s.y * scale, dotR, 0, TAU);
    ctx.fill();
  }
  ctx.fillStyle = '#ffb300';
  ctx.beginPath();
  ctx.arc(ox + game.dog.x * scale, oy + game.dog.y * scale, dotR * 1.7, 0, TAU);
  ctx.fill();
  drawCameraBox(ctx, cam, world, { ox, oy, scale });
  ctx.restore();
}

/** Static minimap layers: pen, mud ponds and obstacles. */
function drawMinimapTerrain(ctx, world, m) {
  const pen = world.pen;
  ctx.fillStyle = 'rgba(226,178,110,0.85)';
  ctx.fillRect(m.ox + pen.x * m.scale, m.oy + pen.y * m.scale, pen.w * m.scale, pen.h * m.scale);
  ctx.fillStyle = 'rgba(90,80,50,0.7)';
  for (const mud of world.mud) {
    const rx = (mud.rx || mud.w / 2) * m.scale;
    const ry = (mud.ry || mud.h / 2) * m.scale;
    const cx = m.ox + (mud.cx !== undefined ? mud.cx : mud.x + rx / m.scale) * m.scale;
    const cy = m.oy + (mud.cy !== undefined ? mud.cy : mud.y + ry / m.scale) * m.scale;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(30,60,26,0.95)';
  for (const o of world.obstacles) {
    ctx.beginPath();
    ctx.arc(m.ox + o.x * m.scale, m.oy + o.y * m.scale, Math.max(1.5, o.r * m.scale), 0, TAU);
    ctx.fill();
  }
}

/** White box showing the part of the field the camera is looking at. */
function drawCameraBox(ctx, cam, world, m) {
  const halfW = cam.w / (2 * cam.zoom);
  const halfH = cam.h / (2 * cam.zoom * cam.pitch);
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.lineWidth = 1;
  ctx.strokeRect(
    m.ox + clamp(cam.x - halfW, 0, world.w) * m.scale,
    m.oy + clamp(cam.y - halfH, 0, world.h) * m.scale,
    Math.min(halfW * 2, world.w) * m.scale,
    Math.min(halfH * 2, world.h) * m.scale,
  );
}

/** Optional debug overlay: flock metrics (cohesion / polarization). */
function drawMetrics(ctx, game) {
  ctx.save();
  ctx.font = '600 13px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillRect(12, 84, 214, 74);
  ctx.fillStyle = '#d8f5c0';
  ctx.fillText(`C ${game.metrics.cohesion.toFixed(1)}`, 22, 104);
  ctx.fillText(`P ${game.metrics.polarization.toFixed(2)}`, 112, 104);
  ctx.fillText(`E ${game.metrics.elongation.toFixed(2)}`, 22, 124);
  ctx.fillText(`inPen ${game.metrics.inPen}/${game.required}`, 112, 124);
  ctx.fillText(`c ${Math.round(game.dog.cooldown * 10) / 10}`, 22, 144);
  ctx.restore();
}
