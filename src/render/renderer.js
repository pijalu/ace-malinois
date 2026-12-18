const DOG_CANONICAL_WIDTH_RATIO = 1.291;
// 2.5D canvas renderer.
//
// The ground is a flat world plane projected obliquely (see camera.js): terrain
// is drawn as perspective bands of tiles (terrain.js), then sprites are drawn as
// ground-plane billboards sorted back-to-front (actors.js). Ambient critters
// (ambient.js) ride in the same sorted list so a mouse can pass behind a sheep.
//
// Visual-only particles live here (bark shockwave, dust, panic flecks); the
// simulation never reads them.

import { TAU, makeRng, pointInRect } from '../core/vec2.js';
import { Camera } from './camera.js';
import { drawTerrain, drawFence } from './terrain.js';
import { drawMinimap } from './minimap.js';
import {
  ActorArt,
  DECOR,
  drawBillboard,
  drawGroundRing,
  drawProp,
  drawShadow,
} from './actors.js';
import { Ambient } from './ambient.js';
import { ANIM } from './sheets.js';

/** Static props (upright, single frame). */
const PROP_SIZE = { rock: 92, tree: 138 };

/** Cream is twice as likely as grey or toffee-brown. */
const COAT_INDEX = [0, 0, 1, 2];

/** Short, readable mud feedback: a fading contact mark plus two droplets. */
const MUD_FEEDBACK = { splatLife: 1.15, dropLife: 0.55, drops: 2, spread: 46, lift: 18 };

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.cam = new Camera();
    this.assets = null;
    this.dpr = 1;
    this.w = 0;
    this.h = 0;
    this.particles = [];
    this.time = 0;
    this.actors = new ActorArt();
    this.ambient = new Ambient();
    this.showAssist = false;
  }

  setAssets(assets) {
    this.assets = assets;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = this.canvas.clientWidth || window.innerWidth;
    const cssH = this.canvas.clientHeight || window.innerHeight;
    this.dpr = dpr;
    this.w = cssW;
    this.h = cssH;
    this.canvas.width = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);
    if (this.worldDims) this.cam.resize(cssW, cssH, this.worldDims);
    return { w: cssW, h: cssH };
  }

  resizeIfNeeded(world) {
    this.worldDims = world;
    const cssW = this.canvas.clientWidth || window.innerWidth;
    const cssH = this.canvas.clientHeight || window.innerHeight;
    const sizeChanged = cssW !== this.w || cssH !== this.h;
    const worldChanged = this.cam.world.w !== world.w || this.cam.world.h !== world.h;
    if (sizeChanged) this.resize();
    if (sizeChanged || worldChanged) this.cam.resize(this.w, this.h, world);
  }

  /**
   * Per-world render-only dressing (never touches the simulation): obstacle
   * sprite variants and the scattered meadow decor that breaks up the tiling.
   */
  prepareWorld(world) {
    if (this.dressWorld === world) return;
    this.dressWorld = world;

    this.obstacleLook = new Map();
    world.obstacles.forEach((o, i) => {
      if (o.type === 'tree') {
        const small = o.r < 40;
        this.obstacleLook.set(o, small ? { key: 'bush', size: 104 } : { key: 'tree', size: PROP_SIZE.tree });
      } else {
        this.obstacleLook.set(o, i % 2 === 1 ? { key: 'rock2', size: 104 } : { key: 'rock', size: PROP_SIZE.rock });
      }
    });
    this.decor = scatterDecor(world);
  }

  // ---------------------------------------------------------------- particles
  spawnBark(x, y, radius) {
    this.particles.push({ type: 'bark', x, y, r0: 18, r1: radius, t: 0, life: 0.65 });
  }

  /** Bark bookkeeping: shockwave particle, flushed critters, dog bark pose. */
  onBark(dog, x, y, radius) {
    this.spawnBark(x, y, radius);
    this.ambient.scare(x, y, radius);
    if (dog) this.actors.lifeOf(dog, 'dog').bark();
  }

  spawnDust(x, y) {
    this.particles.push({
      type: 'dust',
      x: x + (Math.random() - 0.5) * 8,
      y: y + (Math.random() - 0.5) * 8,
      t: 0,
      life: 0.5,
      size: 0.5 + Math.random() * 0.7,
    });
  }

  spawnMud(x, y) {
    this.particles.push({
      type: 'mudSplat', x, y, t: 0, life: MUD_FEEDBACK.splatLife,
      size: 0.8 + Math.random() * 0.5,
    });
    for (let i = 0; i < MUD_FEEDBACK.drops; i++) {
      this.particles.push({
        type: 'mud', x, y, t: 0, life: MUD_FEEDBACK.dropLife,
        vx: (Math.random() - 0.5) * MUD_FEEDBACK.spread,
        vy: (Math.random() - 0.5) * MUD_FEEDBACK.spread,
        size: 0.7 + Math.random() * 0.7,
      });
    }
  }

  spawnFleck(x, y) {
    this.particles.push({
      type: 'fleck',
      x,
      y,
      t: 0,
      life: 0.55,
      vx: (Math.random() - 0.5) * 30,
      vy: (Math.random() - 0.5) * 30,
      size: 0.5 + Math.random(),
    });
  }

  updateParticles(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.t += dt;
      if (p.type === 'fleck' || p.type === 'mud') {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
      if (p.t >= p.life) this.particles.splice(i, 1);
    }
  }

  drawGroundParticles() {
    const ctx = this.ctx;
    const cam = this.cam;
    for (const p of this.particles) {
      const k = p.t / p.life;
      if (p.type === 'bark') {
        const r = p.r0 + (p.r1 - p.r0) * (1 - (1 - k) * (1 - k));
        drawGroundRing(ctx, cam, { x: p.x, z: p.y, radius: r, stroke: '#ffe9a8', width: Math.max(2, 5 * (1 - k) * cam.zoom), alpha: 0.75 * (1 - k) });
        drawGroundRing(ctx, cam, { x: p.x, z: p.y, radius: r * 0.72, stroke: '#ffd166', width: Math.max(1, 3 * (1 - k) * cam.zoom), alpha: 0.45 * (1 - k) });
      } else if (p.type === 'dust' || p.type === 'mudSplat') {
        const mud = p.type === 'mudSplat';
        const proj = cam.project(p.x, p.y);
        const r = (mud ? 9 + 13 * k : 10 + 26 * k) * p.size * proj.scale * 0.5;
        ctx.save();
        ctx.globalAlpha = (mud ? 0.55 : 0.35) * (1 - k);
        ctx.fillStyle = mud ? '#302516' : '#d8c9a8';
        ctx.beginPath();
        ctx.ellipse(proj.sx, proj.sy, r, r * cam.pitch, 0, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  drawSpriteParticles() {
    const ctx = this.ctx;
    const cam = this.cam;
    for (const p of this.particles) {
      if (p.type !== 'fleck' && p.type !== 'mud') continue;
      const mud = p.type === 'mud';
      const k = p.t / p.life;
      const proj = cam.project(p.x, p.y);
      const r = (mud ? 3.4 : 4) * p.size * proj.scale * 0.5;
      const lift = mud ? Math.sin(Math.PI * k) * MUD_FEEDBACK.lift : 10 + 26 * k;
      ctx.save();
      ctx.globalAlpha = 0.85 * (1 - k);
      ctx.fillStyle = mud ? '#4a321b' : '#fff7e2';
      ctx.beginPath();
      ctx.arc(proj.sx, proj.sy - lift * proj.scale * 0.5, r, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
  }

  // ---------------------------------------------------------------- overlays
  /** Ground-plane indicators: fear radius, move target, assist hint. */
  drawIndicators(game, ui) {
    const ctx = this.ctx;
    const cam = this.cam;
    const dog = game.dog;

    if (ui.showFearRing !== false) {
      const r = game.params.fearRadius * (1 + (game.params.barkRadiusMul - 1) * dog.barkBoost);
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 6);
      drawGroundRing(ctx, cam, {
        x: dog.x,
        z: dog.y,
        radius: r,
        stroke: '#ffd166',
        width: Math.max(1.5, 3 * cam.zoom),
        alpha: 0.3 + 0.4 * dog.barkBoost + 0.05 * pulse,
      });
      drawGroundRing(ctx, cam, {
        x: dog.x,
        z: dog.y,
        radius: game.params.fearRadius,
        stroke: '#ffffff',
        width: Math.max(1, 1.5 * cam.zoom),
        alpha: 0.16,
      });
    }

    if (dog.target) this.drawTargetMarker(dog);
    if (this.showAssist && ui.hint) this.drawAssistHint(ui.hint);
  }

  /** Pulsing ring on the ground where the player last tapped. */
  drawTargetMarker(dog) {
    const ctx = this.ctx;
    const cam = this.cam;
    const t = dog.target;
    if (Math.hypot(t.x - dog.x, t.y - dog.y) <= 12) return;
    const proj = cam.project(t.x, t.y);
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 7);
    ctx.save();
    ctx.globalAlpha = 0.55 + 0.25 * pulse;
    ctx.strokeStyle = '#ffe9a8';
    ctx.lineWidth = Math.max(1.5, 2.5 * cam.zoom);
    ctx.beginPath();
    const r = (12 + 4 * pulse) * proj.scale;
    ctx.ellipse(proj.sx, proj.sy, r, r * cam.pitch, 0, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  /** Assist mode: the paper's Pdrive marker as a crosshair. */
  drawAssistHint(hint) {
    const ctx = this.ctx;
    const cam = this.cam;
    const proj = cam.project(hint.x, hint.y);
    const s = 16 * proj.scale;
    ctx.save();
    ctx.globalAlpha = 0.75;
    ctx.strokeStyle = '#7fe3ff';
    ctx.lineWidth = Math.max(2, 3 * cam.zoom);
    ctx.beginPath();
    ctx.moveTo(proj.sx - s, proj.sy);
    ctx.lineTo(proj.sx + s, proj.sy);
    ctx.moveTo(proj.sx, proj.sy - s * cam.pitch);
    ctx.lineTo(proj.sx, proj.sy + s * cam.pitch);
    ctx.stroke();
    ctx.restore();
  }

  /** Warm top light + vignette, drawn over the scene for depth. */
  drawLighting() {
    const ctx = this.ctx;
    const w = this.w;
    const h = this.h;
    const lin = ctx.createLinearGradient(0, 0, 0, h);
    lin.addColorStop(0, 'rgba(255, 244, 200, 0.10)');
    lin.addColorStop(0.5, 'rgba(255, 255, 255, 0)');
    lin.addColorStop(1, 'rgba(6, 14, 4, 0.26)');
    ctx.fillStyle = lin;
    ctx.fillRect(0, 0, w, h);
    const r0 = Math.min(w, h) * 0.42;
    const rad = ctx.createRadialGradient(w / 2, h * 0.48, r0, w / 2, h * 0.5, Math.max(w, h) * 0.72);
    rad.addColorStop(0, 'rgba(0,0,0,0)');
    rad.addColorStop(1, 'rgba(0,0,0,0.44)');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, w, h);
  }

  // ---------------------------------------------------------------- entities
  /** Depth-sorted draw of props, decor, critters, sheep and the dog. */
  drawEntities(game, dt) {
    const world = game.world;
    const list = [];
    for (const o of world.obstacles) list.push({ z: o.y, kind: 'obstacle', ref: o });
    for (const d of this.decor) list.push({ z: d.y, kind: 'decor', ref: d });
    this.ambient.entries(list);
    for (const s of game.sheep) list.push({ z: s.y, kind: 'sheep', ref: s });
    list.push({ z: game.dog.y, kind: 'dog', ref: game.dog });
    list.sort((a, b) => a.z - b.z);

    for (const e of list) {
      if (e.kind === 'decor') this.drawDecor(e.ref);
      else if (e.kind === 'obstacle') this.drawObstacle(e.ref);
      else if (e.kind === 'critter') this.ambient.draw(this.ctx, this.cam, this.assets, e.ref);
      else if (e.kind === 'sheep') this.drawSheep(e.ref, game, dt);
      else this.drawDog(e.ref, dt);
    }
  }

  drawDecor(d) {
    drawProp(this.ctx, this.cam, this.assets[d.key], { height: d.size, x: d.x, z: d.y, alpha: 0.96 });
  }

  drawObstacle(o) {
    const look = this.obstacleLook.get(o) || { key: o.type === 'tree' ? 'tree' : 'rock', size: 92 };
    const worldSize = Math.max(look.size, o.r * (o.type === 'tree' ? 2.8 : 2.2));
    const tree = o.type === 'tree';
    drawShadow(this.ctx, this.cam, o.x + (tree ? 8 : 4), o.y + (tree ? 10 : 5), o.r * 1.05, tree ? 0.3 : 0.22);
    drawProp(this.ctx, this.cam, this.assets[look.key], { height: worldSize, x: o.x, z: o.y });
  }

  drawSheep(s, game, dt) {
    const ctx = this.ctx;
    const cam = this.cam;
    const speed = s.moveSpeed;
    if (!s.penned && Math.hypot(game.dog.x - s.x, game.dog.y - s.y) < game.params.fearRadius * 1.7) {
      this.actors.lifeOf(s, 'sheep').disturbed();
    }
    drawShadow(ctx, cam, s.x + 2, s.y + 4, 13, 0.13 + 0.07 * s.panic);
    if (s.panic > 0.55) this.drawPanicHalo(s);
    const fr = this.actors.frameOf(s, 'sheep', {
      dt,
      speed,
      panic: s.panic,
      coat: ANIM.sheep.coats[COAT_INDEX[s.id % COAT_INDEX.length]],
      assets: this.assets,
    });
    const lamb = s.id % 7 === 3 ? 0.8 : 1; // every 7th sheep is a smaller lamb
    const hop = s.panic > 0.15 ? Math.abs(Math.sin(this.time * 14 + s.id * 1.7)) * 4 * s.panic : 0;
    const scale = cam.project(s.x, s.y).scale;
    drawBillboard(ctx, cam, fr.img, {
      height: fr.height * lamb,
      x: s.x,
      z: s.y,
      flip: fr.flip,
      frame: fr.frame,
      frames: fr.frames,
      elevPx: (hop + fr.bobWorld) * scale,
    });
  }

  drawPanicHalo(s) {
    const ctx = this.ctx;
    const cam = this.cam;
    const proj = cam.project(s.x, s.y);
    ctx.save();
    ctx.globalAlpha = 0.22 * (s.panic - 0.55) * 2.2;
    ctx.fillStyle = '#ff7a4d';
    ctx.beginPath();
    ctx.ellipse(proj.sx, proj.sy - 2, 20 * proj.scale, 20 * proj.scale * cam.pitch, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  drawDog(d, dt) {
    const ctx = this.ctx;
    const cam = this.cam;
    drawShadow(ctx, cam, d.x + 3, d.y + 5, 17, 0.18);
    const fr = this.actors.frameOf(d, 'dog', {
      dt,
      speed: d.speed,
      assets: this.assets,
    });
    drawBillboard(ctx, cam, fr.img, {
      height: fr.height,
      x: d.x,
      z: d.y,
      flip: fr.flip,
      frame: fr.frame,
      frames: fr.frames,
      widthWorld: DOG_CANONICAL_WIDTH_RATIO * ANIM.dog.height,
      elevPx: fr.bobWorld * cam.project(d.x, d.y).scale,
    });
  }

  // --------------------------------------------------------------- main frame
  render(game, dt, ui = {}) {
    const cam = this.cam;
    const ctx = this.ctx;
    const world = game.world;

    this.time += dt;
    this.resizeIfNeeded(world);
    cam.zoom = cam.baseZoom * cam.userZoom;

    // camera follows the dog with a little lookahead
    cam.follow(game.dog.x + game.dog.vx * 0.2, game.dog.y + game.dog.vy * 0.2, dt, ui.snapCamera);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this.updateParticles(dt);
    this.ambient.update(dt, game);

    drawTerrain(ctx, cam, this.assets, world);
    this.drawIndicators(game, ui);
    this.drawGroundParticles();
    drawFence(ctx, cam, world);

    this.prepareWorld(world);
    this.drawEntities(game, dt);

    this.drawSpriteParticles();
    this.drawLighting();
    drawMinimap({ ctx, cam, w: this.w, h: this.h, game, ui });
  }
}

/** Scatter meadow decor deterministically from the world size. */
function scatterDecor(world) {
  const rng = makeRng((world.w * 73856093) ^ (world.h * 19349663) ^ 0x9e37);
  const count = Math.min(90, Math.round((world.w * world.h) / 20000));
  const penPad = {
    x: world.pen.x - 16,
    y: world.pen.y - 16,
    w: world.pen.w + 32,
    h: world.pen.h + 32,
  };
  const decor = [];
  for (let i = 0; i < count; i++) {
    const x = 26 + rng() * (world.w - 52);
    const y = 26 + rng() * (world.h - 52);
    if (pointInRect(x, y, penPad) || blockedForDecor(world, x, y)) continue;
    const [key, base] = DECOR[rng.int(DECOR.length)];
    decor.push({ x, y, key, size: base * (0.78 + rng() * 0.5) });
  }
  return decor;
}

/** True when a decor tuft would sit inside an obstacle or a mud pond. */
function blockedForDecor(world, x, y) {
  for (const o of world.obstacles) {
    if (Math.hypot(o.x - x, o.y - y) < o.r + 24) return true;
  }
  for (const m of world.mud) {
    const dx = (x - m.cx) / (m.rx * 1.15);
    const dy = (y - m.cy) / (m.ry * 1.15);
    if (dx * dx + dy * dy < 1) return true;
  }
  return false;
}
