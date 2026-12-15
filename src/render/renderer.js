// 2.5D canvas renderer.
//
// The ground is a flat world plane projected obliquely (see camera.js): the
// terrain is drawn as rows of mirror-repeated tiles (one row per z band, so the
// perspective scaling is constant within a row and seams stay invisible), then
// sprites are drawn as ground-plane billboards sorted back-to-front.
//
// Visual-only particles live here (bark shockwave, dust, panic flecks); the
// simulation never reads them.

import { clamp, TAU, makeRng, pointInRect } from '../core/vec2.js';
import { Camera } from './camera.js';

const GRASS_TILE_WORLD = 150;
const PEN_TILE_WORLD = 74;
const MUD_TILE_WORLD = 86;

// Animated billboards. Each sheet is a 6-frame horizontal strip whose frames are
// normalised to one cell with the feet on the bottom edge, so the renderer can
// stand the frame's bottom-centre on the projected ground point. Three views
// per character: front / back / side (profile facing right; mirrored for left).
const ANIM_FRAMES = 6;
const BILLBOARD = {
  dog: { front: 'dog_front', back: 'dog_back', side: 'dog_side', height: 88, fps: 11, ref: 235, bob: 3.2 },
  sheep: { front: 'sheep_front', back: 'sheep_back', side: 'sheep_side', height: 60, fps: 6.5, ref: 80, bob: 2.0 },
};

// How far (radians) the heading may wobble past a sector boundary before the
// view switches, and how far from vertical the mirror flag is allowed to flip —
// both stop boids heading noise from flickering the sprite.
const VIEW_MARGIN = 0.22;
const FLIP_MARGIN = 0.2;

// static props (upright, single frame)
const PROP_SIZE = {
  rock: 92,
  tree: 138,
};

// sheep coat variants: cream (most common), grey, toffee-brown
const SHEEP_COATS = [
  { front: 'sheep_front', back: 'sheep_back', side: 'sheep_side' },
  { front: 'sheep_front', back: 'sheep_back', side: 'sheep_side' },
  { front: 'sheep_grey_front', back: 'sheep_grey_back', side: 'sheep_grey_side' },
  { front: 'sheep_brown_front', back: 'sheep_brown_back', side: 'sheep_brown_side' },
];

// ground decor keys with their base world height (sheep are ~60 units tall)
const DECOR = [
  ['decor_grass', 26],
  ['decor_grass', 26],
  ['decor_daisy', 26],
  ['decor_dandelion', 28],
  ['decor_pebbles', 20],
  ['decor_grass', 30],
];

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
    this.anim = new WeakMap();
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

  // ------------------------------------------------------------------ helpers
  /** Mirror-repeated tile blit (mirroring hides tile seams completely). */
  tileImage(img, x, y, w, h, flipX, flipY) {
    const ctx = this.ctx;
    const cx = x + w / 2;
    const cy = y + h / 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
    ctx.restore();
  }

  /**
   * Draw a rectangular ground region as perspective bands of tiles, clipped to
   * the region's projected quad.
   */
  drawGroundRect(img, tileWorld, rect, clipRect) {
    const ctx = this.ctx;
    const cam = this.cam;
    const clip = clipRect || rect;

    ctx.save();
    // clip to the projected quad of the region
    ctx.beginPath();
    const corners = [
      [clip.x, clip.y],
      [clip.x + clip.w, clip.y],
      [clip.x + clip.w, clip.y + clip.h],
      [clip.x, clip.y + clip.h],
    ];
    corners.forEach(([cx, cz], i) => {
      const p = cam.project(cx, cz);
      if (i === 0) ctx.moveTo(p.sx, p.sy);
      else ctx.lineTo(p.sx, p.sy);
    });
    ctx.closePath();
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
      const za = Math.max(rect.y, band * tileWorld);
      const zb = Math.min(rect.y + rect.h, (band + 1) * tileWorld);
      if (zb <= za) continue;
      const pa = cam.project(rect.x, za);
      const pb = cam.project(rect.x, zb);
      const syA = pa.sy;
      const syB = pb.sy;
      if (syB < -30 || syA > cam.h + 30) continue;
      const pm = cam.project(rect.x, (za + zb) / 2);
      const sxScale = cam.zoom * pm.persp;
      const tw = tileWorld * sxScale;
      const firstTile = Math.floor(rect.x / tileWorld) - 2;
      const lastTile = Math.ceil((rect.x + rect.w) / tileWorld) + 2;
      for (let i = firstTile; i < lastTile; i++) {
        const tx0 = cam.w / 2 + (i * tileWorld - cam.x) * sxScale;
        const tx1 = tx0 + tw;
        if (tx1 < -8 || tx0 > cam.w + 8) continue;
        // the region bounds are enforced by the clip path, so tiles are drawn
        // whole (clamping them here would staircase the world edge)
        this.tileImage(img, tx0 - 0.5, syA - 0.5, tw + 1, syB - syA + 1, false, false);
      }
    }
    ctx.restore();
  }

  /**
   * Upright billboard sprite: the frame's bottom-centre (the feet) is planted on
   * the projected ground point, and the sprite is scaled by the camera's
   * perspective factor so it honours the 2.5D view instead of lying flat.
   * `frameT` is a float frame counter; the frame is mirrored for leftward travel.
   */
  drawBillboard(img, worldHeight, x, z, flip, frameT, elevPx = 0, alpha = 1) {
    const ctx = this.ctx;
    const cam = this.cam;
    const p = cam.project(x, z);
    const fw = img.width / ANIM_FRAMES;
    const fh = img.height;
    const hpx = worldHeight * p.scale;
    const wpx = hpx * (fw / fh);
    const top = p.sy - hpx - elevPx;
    if (p.sx + wpx / 2 < -4 || p.sx - wpx / 2 > cam.w + 4 || top > cam.h + 4 || top + hpx < -4) return;
    const t = ((frameT % ANIM_FRAMES) + ANIM_FRAMES) % ANIM_FRAMES;
    const frame = Math.floor(t);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(p.sx, top + hpx);
    if (flip) ctx.scale(-1, 1);
    // One clean frame per interval (classic sprite stepping). The frames are
    // coherent 6-frame walk/run drawings, so stepping reads as animation; an
    // alpha dissolve between two independently drawn poses double-exposed the
    // silhouette instead of smoothing it.
    ctx.drawImage(img, frame * fw, 0, fw, fh, -wpx / 2, -hpx, wpx, hpx);
    ctx.restore();
  }

  /** Single-frame upright prop (rock / tree), bottom-centre anchored. */
  drawProp(img, worldHeight, x, z, alpha = 1) {
    const ctx = this.ctx;
    const cam = this.cam;
    const p = cam.project(x, z);
    const hpx = worldHeight * p.scale;
    const wpx = hpx * (img.width / img.height);
    const top = p.sy - hpx;
    if (p.sx + wpx / 2 < -4 || p.sx - wpx / 2 > cam.w + 4 || top > cam.h + 4 || top + hpx < -4) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.drawImage(img, p.sx - wpx / 2, top, wpx, hpx);
    ctx.restore();
  }

  /**
   * Heading sector -> view name. The art is drawn as simplified 3/4 or profile
   * views: heading 0 (+x, right) is the side profile, +y (toward the viewer) the
   * front sheet and -y (away) the back sheet; the diagonal quadrants belong to
   * front/back since those sheets were drawn at a 3/4 angle.
   */
  viewOf(heading) {
    const a = Math.atan2(Math.sin(heading), Math.cos(heading));
    const q = Math.PI / 4;
    if (a > q && a < 3 * q) return 'front';
    if (a < -q && a > -3 * q) return 'back';
    return 'side';
  }

  /**
   * Stateful view choice with hysteresis: the heading has to push VIEW_MARGIN past
   * the sector boundary before the sheet changes, so a jittering boids heading
   * cannot strobe the sprite between two views. The switch itself is immediate —
   * dissolving between two differently drawn views double-exposed the silhouette.
   */
  viewFor(st, heading) {
    const a = Math.atan2(Math.sin(heading), Math.cos(heading));
    const base = this.viewOf(heading);
    const q = Math.PI / 4;
    const m = VIEW_MARGIN;
    if (st.view === null) {
      st.view = base;
    } else if (base !== st.view) {
      const keep =
        st.view === 'front'
          ? a > q - m && a < 3 * q + m
          : st.view === 'back'
            ? a > -3 * q - m && a < -q + m
            : Math.abs(a) < q + m || Math.abs(a) > 3 * q - m;
      if (!keep) st.view = base;
    }
    return st.view;
  }

  /** Mirror flag for the current view, with hysteresis near vertical travel. */
  flipForState(st, heading, viewChanged) {
    const c = Math.cos(heading);
    const want = st.view === 'back' ? c > 0 : c < 0;
    if (viewChanged || Math.abs(c) > FLIP_MARGIN) st.flip = want;
    return st.flip;
  }

  animSheet(kind, heading, coat) {
    const cfg = coat || BILLBOARD[kind];
    return this.assets[cfg[this.viewOf(heading)]];
  }

  usesBack(heading) {
    return this.viewOf(heading) === 'back';
  }

  flipFor(heading) {
    return this.usesBack(heading) ? Math.cos(heading) > 0 : Math.cos(heading) < 0;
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

    const rng = makeRng((world.w * 73856093) ^ (world.h * 19349663) ^ 0x9e37);
    const count = Math.min(90, Math.round((world.w * world.h) / 20000));
    const penPad = {
      x: world.pen.x - 16,
      y: world.pen.y - 16,
      w: world.pen.w + 32,
      h: world.pen.h + 32,
    };
    this.decor = [];
    for (let i = 0; i < count; i++) {
      const x = 26 + rng() * (world.w - 52);
      const y = 26 + rng() * (world.h - 52);
      if (pointInRect(x, y, penPad)) continue;
      let blocked = false;
      for (const o of world.obstacles) {
        if (Math.hypot(o.x - x, o.y - y) < o.r + 24) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      for (const m of world.mud) {
        const dx = (x - m.cx) / (m.rx * 1.15);
        const dy = (y - m.cy) / (m.ry * 1.15);
        if (dx * dx + dy * dy < 1) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      const [key, base] = DECOR[rng.int(DECOR.length)];
      this.decor.push({ x, y, key, size: base * (0.78 + rng() * 0.5) });
    }
  }

  /** Per-entity animation + view state. */
  animState(entity) {
    let st = this.anim.get(entity);
    if (!st) {
      st = { phase: 0, rate: 0, view: null, flip: false };
      this.anim.set(entity, st);
    }
    return st;
  }

  /**
   * Advance the gait phase. The gait rate is eased (exponential smoothing) so a
   * speed dip does not jump the cycle, and the phase is continuous — it is never
   * snapped back to frame 0, so a slowing animal simply comes to rest in the
   * pose it was already in. Returns the entity's animation state.
   */
  advanceAnim(entity, kind, speed, dt) {
    const cfg = BILLBOARD[kind];
    const st = this.animState(entity);
    const want = clamp(speed / cfg.ref, 0, 1.6);
    st.rate += (want - st.rate) * (1 - Math.exp(-dt * 6));
    if (st.rate < 0.015) st.rate = 0;
    if (st.rate === 0) {
      // idle: ease onto the nearest whole frame so the standing animal is one
      // clean drawing rather than a blend of two walk poses
      const target = Math.round(st.phase);
      st.phase += (target - st.phase) * (1 - Math.exp(-dt * 9));
      if (Math.abs(target - st.phase) < 0.01) st.phase = target;
    } else {
      st.phase += dt * cfg.fps * Math.min(1.5, st.rate);
    }
    return st;
  }

  /**
   * Draw an animated billboard for an entity: gait phase + gait-synced bob +
   * hysteresis view choice.
   */
  drawAnimated(entity, kind, x, z, worldHeight, coat, dt, speed, elevPx = 0) {
    const cfg = BILLBOARD[kind];
    const st = this.advanceAnim(entity, kind, speed, dt);
    const before = st.view;
    const view = this.viewFor(st, entity.h);
    const flip = this.flipForState(st, entity.h, view !== before);
    const skin = coat || cfg;
    const img = this.assets[skin[view]];
    // two soft bounces per 6-frame stride, scaled by how fast it is moving
    const bob = cfg.bob * st.rate * (0.5 - 0.5 * Math.cos((st.phase * TAU * 2) / ANIM_FRAMES));
    const bobPx = bob * this.cam.project(x, z).scale;
    this.drawBillboard(img, worldHeight, x, z, flip, st.phase, elevPx + bobPx, 1);
    return st;
  }

  /** Soft contact shadow on the ground plane. */
  drawShadow(x, z, radiusWorld, alpha = 0.22) {
    const ctx = this.ctx;
    const cam = this.cam;
    const p = cam.project(x, z);
    const r = radiusWorld * p.scale;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#0b1a08';
    ctx.translate(p.sx, p.sy);
    ctx.scale(1, cam.pitch);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  /** Ground-plane circle (ellipse on screen) stroke, used for ranges. */
  drawGroundRing(x, z, radiusWorld, stroke, width, alpha) {
    const ctx = this.ctx;
    const cam = this.cam;
    const p = cam.project(x, z);
    const r = radiusWorld * p.scale;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.ellipse(p.sx, p.sy, r, r * cam.pitch, 0, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  // ------------------------------------------------------------------ terrain
  drawTerrain(world) {
    const ctx = this.ctx;
    const cam = this.cam;
    ctx.fillStyle = '#16240f';
    ctx.fillRect(0, 0, cam.w, cam.h);

    // The grass runs past the playfield so the player never sees the void;
    // the field limit is then marked with a soft hedge line.
    const pad = 300;
    this.drawGroundRect(this.assets.grass, GRASS_TILE_WORLD, {
      x: -pad,
      y: -pad,
      w: world.w + pad * 2,
      h: world.h + pad * 2,
    });

    // mud / creek (ellipse clip)
    for (const m of world.mud) {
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
      this.drawGroundRect(
        this.assets.mud,
        MUD_TILE_WORLD,
        { x: cx - rx, y: cy - ry, w: rx * 2, h: ry * 2 },
        { x: cx - rx - 10, y: cy - ry - 10, w: rx * 2 + 20, h: ry * 2 + 20 },
      );
      ctx.restore();
    }

    // pen floor
    this.drawGroundRect(this.assets.pen, PEN_TILE_WORLD, world.pen, world.pen);

    // field limit: soft hedge line
    ctx.save();
    ctx.beginPath();
    const c = [
      [0, 0],
      [world.w, 0],
      [world.w, world.h],
      [0, world.h],
    ];
    c.forEach(([x0, z0], i) => {
      const p = cam.project(x0, z0);
      if (i === 0) ctx.moveTo(p.sx, p.sy);
      else ctx.lineTo(p.sx, p.sy);
    });
    ctx.closePath();
    ctx.strokeStyle = 'rgba(9, 20, 7, 0.35)';
    ctx.lineWidth = Math.max(6, 16 * cam.zoom);
    ctx.stroke();
    ctx.restore();
  }

  /** Warm top light + vignette, drawn over the scene for depth. */
  drawAmbience() {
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

  /** Fences: rails + posts, drawn on the ground plane with a little height. */
  drawFence(world) {
    const ctx = this.ctx;
    const cam = this.cam;
    const railH = 46;
    for (const seg of world.fence) {
      const dx = seg.x2 - seg.x1;
      const dy = seg.y2 - seg.y1;
      const len = Math.hypot(dx, dy) || 1;
      const steps = Math.max(2, Math.round(len / 26));
      // rail: two passes (dark outline, then wood)
      for (let pass = 0; pass < 2; pass++) {
        ctx.beginPath();
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const wx = seg.x1 + dx * t;
          const wz = seg.y1 + dy * t;
          const p = cam.project(wx, wz);
          const lift = railH * p.scale * 0.55;
          if (i === 0) ctx.moveTo(p.sx, p.sy - lift);
          else ctx.lineTo(p.sx, p.sy - lift);
        }
        ctx.lineWidth = pass === 0 ? Math.max(4, 7 * cam.zoom) : Math.max(2, 4 * cam.zoom);
        ctx.strokeStyle = pass === 0 ? 'rgba(40,26,14,0.85)' : '#b08046';
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();
      }
      // posts
      for (let i = 0; i <= steps; i += 1) {
        const t = i / steps;
        const wx = seg.x1 + dx * t;
        const wz = seg.y1 + dy * t;
        const p = cam.project(wx, wz);
        const ph = 58 * p.scale;
        const pw = Math.max(2.5, 6 * p.scale);
        ctx.fillStyle = 'rgba(24,15,8,0.45)';
        ctx.fillRect(p.sx - pw / 2 - 1, p.sy - ph * 0.93, pw + 2, ph * 0.95);
        ctx.fillStyle = '#8a6039';
        ctx.fillRect(p.sx - pw / 2, p.sy - ph, pw, ph);
        ctx.fillStyle = '#c79a63';
        ctx.fillRect(p.sx - pw / 2, p.sy - ph, pw, Math.max(1.5, ph * 0.16));
      }
    }
    // gate markers: two flags at the gap edges
    const gate = world.pen.gate;
    if (gate && world.gatePoint) {
      const g = world.gatePoint;
      const half = (gate.width || 110) / 2;
      const posts =
        gate.side === 'left' || gate.side === 'right'
          ? [
              [g.x, g.y - half],
              [g.x, g.y + half],
            ]
          : [
              [g.x - half, g.y],
              [g.x + half, g.y],
            ];
      ctx.save();
      for (const [px, pz] of posts) {
        const p = cam.project(px, pz);
        const ph = 72 * p.scale;
        const pw = Math.max(3, 7 * p.scale);
        ctx.fillStyle = '#8a6039';
        ctx.fillRect(p.sx - pw / 2, p.sy - ph, pw, ph);
        // little pennant
        ctx.fillStyle = '#e2553c';
        ctx.beginPath();
        ctx.moveTo(p.sx + pw / 2, p.sy - ph);
        ctx.lineTo(p.sx + pw / 2 + 16 * p.scale, p.sy - ph + 6 * p.scale);
        ctx.lineTo(p.sx + pw / 2, p.sy - ph + 12 * p.scale);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // ---------------------------------------------------------------- particles
  spawnBark(x, y, radius) {
    this.particles.push({ type: 'bark', x, y, r0: 18, r1: radius, t: 0, life: 0.65 });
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
      if (p.type === 'fleck') {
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
        this.drawGroundRing(p.x, p.y, r, '#ffe9a8', Math.max(2, 5 * (1 - k) * cam.zoom), 0.75 * (1 - k));
        this.drawGroundRing(p.x, p.y, r * 0.72, '#ffd166', Math.max(1, 3 * (1 - k) * cam.zoom), 0.45 * (1 - k));
      } else if (p.type === 'dust') {
        const proj = cam.project(p.x, p.y);
        const r = (10 + 26 * k) * p.size * proj.scale * 0.5;
        ctx.save();
        ctx.globalAlpha = 0.35 * (1 - k);
        ctx.fillStyle = '#d8c9a8';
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
      if (p.type !== 'fleck') continue;
      const k = p.t / p.life;
      const proj = cam.project(p.x, p.y);
      const r = 4 * p.size * proj.scale * 0.5;
      ctx.save();
      ctx.globalAlpha = 0.85 * (1 - k);
      ctx.fillStyle = '#fff7e2';
      ctx.beginPath();
      ctx.arc(proj.sx, proj.sy - (10 + 26 * k) * proj.scale * 0.5, r, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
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
    const lead = 0.2;
    cam.follow(game.dog.x + game.dog.vx * lead, game.dog.y + game.dog.vy * lead, dt, ui.snapCamera);

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this.updateParticles(dt);

    // ---- terrain ----
    this.drawTerrain(world);

    // ---- ground indicators ----
    if (ui.showFearRing !== false) {
      const r = game.params.fearRadius * (1 + (game.params.barkRadiusMul - 1) * game.dog.barkBoost);
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 6);
      this.drawGroundRing(game.dog.x, game.dog.y, r, '#ffd166', Math.max(1.5, 3 * cam.zoom), 0.3 + 0.4 * game.dog.barkBoost + 0.05 * pulse);
      this.drawGroundRing(game.dog.x, game.dog.y, game.params.fearRadius, '#ffffff', Math.max(1, 1.5 * cam.zoom), 0.16);
    }
    // bark shockwave already in particles; draw them under the sprites
    this.drawGroundParticles();

    // dog move target marker
    if (game.dog.target) {
      const t = game.dog.target;
      const d = Math.hypot(t.x - game.dog.x, t.y - game.dog.y);
      if (d > 12) {
        const proj = cam.project(t.x, t.y);
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 7);
        ctx.save();
        ctx.globalAlpha = 0.55 + 0.25 * pulse;
        ctx.strokeStyle = '#ffe9a8';
        ctx.lineWidth = Math.max(1.5, 2.5 * cam.zoom);
        ctx.beginPath();
        ctx.ellipse(proj.sx, proj.sy, (12 + 4 * pulse) * proj.scale, (12 + 4 * pulse) * proj.scale * cam.pitch, 0, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }
    }

    // assist hint: the paper's Pdrive marker
    if (this.showAssist && ui.hint) {
      const h = ui.hint;
      const proj = cam.project(h.x, h.y);
      ctx.save();
      ctx.globalAlpha = 0.75;
      ctx.strokeStyle = '#7fe3ff';
      ctx.lineWidth = Math.max(2, 3 * cam.zoom);
      const s = 16 * proj.scale;
      ctx.beginPath();
      ctx.moveTo(proj.sx - s, proj.sy);
      ctx.lineTo(proj.sx + s, proj.sy);
      ctx.moveTo(proj.sx, proj.sy - s * cam.pitch);
      ctx.lineTo(proj.sx, proj.sy + s * cam.pitch);
      ctx.stroke();
      ctx.restore();
    }

    this.drawFence(world);

    // ---- depth-sorted entities ----
    this.prepareWorld(world);
    const list = [];
    for (const o of world.obstacles) list.push({ z: o.y, kind: 'obstacle', ref: o });
    for (const d of this.decor) list.push({ z: d.y, kind: 'decor', ref: d });
    for (const s of game.sheep) list.push({ z: s.y, kind: 'sheep', ref: s });
    list.push({ z: game.dog.y, kind: 'dog', ref: game.dog });
    list.sort((a, b) => a.z - b.z);

    const A = this.assets;
    for (const e of list) {
      if (e.kind === 'decor') {
        const d = e.ref;
        this.drawProp(A[d.key], d.size, d.x, d.y, 0.96);
      } else if (e.kind === 'obstacle') {
        const o = e.ref;
        const look = this.obstacleLook.get(o) || { key: o.type === 'tree' ? 'tree' : 'rock', size: 92 };
        const worldSize = Math.max(look.size, o.r * (o.type === 'tree' ? 2.8 : 2.2));
        this.drawShadow(o.x + (o.type === 'tree' ? 8 : 4), o.y + (o.type === 'tree' ? 10 : 5), o.r * 1.05, o.type === 'tree' ? 0.3 : 0.22);
        this.drawProp(A[look.key], worldSize, o.x, o.y);
      } else if (e.kind === 'sheep') {
        const s = e.ref;
        const speed = Math.hypot(s.vx, s.vy);
        // hop animation while panicking
        const hop = s.panic > 0.15 ? Math.abs(Math.sin(this.time * 14 + s.id * 1.7)) * 4 * s.panic : 0;
        this.drawShadow(s.x + 2, s.y + 4, 13, 0.13 + 0.07 * s.panic);
        // panicked sheep get a slight red tint via a coloured halo
        if (s.panic > 0.55) {
          const proj = cam.project(s.x, s.y);
          ctx.save();
          ctx.globalAlpha = 0.22 * (s.panic - 0.55) * 2.2;
          ctx.fillStyle = '#ff7a4d';
          ctx.beginPath();
          ctx.ellipse(proj.sx, proj.sy - 2, 20 * proj.scale, 20 * proj.scale * cam.pitch, 0, 0, TAU);
          ctx.fill();
          ctx.restore();
        }
        const coat = SHEEP_COATS[s.id % SHEEP_COATS.length];
        const lamb = s.id % 7 === 3 ? 0.8 : 1; // every 7th sheep is a smaller lamb
        this.drawAnimated(s, 'sheep', s.x, s.y, BILLBOARD.sheep.height * lamb, coat, dt, speed, hop * cam.zoom);
      } else {
        const d = e.ref;
        this.drawShadow(d.x + 3, d.y + 5, 17, 0.18);
        this.drawAnimated(d, 'dog', d.x, d.y, BILLBOARD.dog.height, null, dt, d.speed);
      }
    }

    this.drawSpriteParticles();
    this.drawAmbience();
    this.drawMinimap(game, ui);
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

  /** Optional debug overlay: flock metrics (cohesion / polarization). */
  drawMetrics(game) {
    const ctx = this.ctx;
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

  drawMinimap(game, ui) {
    if (ui && ui.showMetrics) this.drawMetrics(game);
    const ctx = this.ctx;
    const world = game.world;
    const maxW = this.w < 560 ? 96 : 168;
    const scale = maxW / world.w;
    const mw = world.w * scale;
    const mh = world.h * scale;
    const ox = 14;
    const oy = this.h - mh - 14;
    ctx.save();
    ctx.globalAlpha = 0.86;
    ctx.fillStyle = 'rgba(10,18,10,0.66)';
    ctx.beginPath();
    ctx.roundRect(ox - 4, oy - 4, mw + 8, mh + 8, 8);
    ctx.fill();
    // pen
    const pen = world.pen;
    ctx.fillStyle = 'rgba(226,178,110,0.85)';
    ctx.fillRect(ox + pen.x * scale, oy + pen.y * scale, pen.w * scale, pen.h * scale);
    // mud
    ctx.fillStyle = 'rgba(90,80,50,0.7)';
    for (const m of world.mud) {
      const rx = (m.rx || m.w / 2) * scale;
      const ry = (m.ry || m.h / 2) * scale;
      const cx = ox + (m.cx !== undefined ? m.cx : m.x + rx / scale) * scale;
      const cy = oy + (m.cy !== undefined ? m.cy : m.y + ry / scale) * scale;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU);
      ctx.fill();
    }
    // obstacles
    ctx.fillStyle = 'rgba(30,60,26,0.95)';
    for (const o of world.obstacles) {
      ctx.beginPath();
      ctx.arc(ox + o.x * scale, oy + o.y * scale, Math.max(1.5, o.r * scale), 0, TAU);
      ctx.fill();
    }
    // sheep
    for (const s of game.sheep) {
      ctx.fillStyle = s.penned ? '#8ff2a5' : s.panic > 0.5 ? '#ffb27a' : '#f7f1e2';
      ctx.beginPath();
      ctx.arc(ox + s.x * scale, oy + s.y * scale, this.w < 560 ? 1.4 : 1.9, 0, TAU);
      ctx.fill();
    }
    // dog
    ctx.fillStyle = '#ffb300';
    ctx.beginPath();
    ctx.arc(ox + game.dog.x * scale, oy + game.dog.y * scale, this.w < 560 ? 2.6 : 3.2, 0, TAU);
    ctx.fill();
    // camera view rectangle
    const cam = this.cam;
    const halfW = cam.w / (2 * cam.zoom);
    const halfH = cam.h / (2 * cam.zoom * cam.pitch);
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 1;
    ctx.strokeRect(
      ox + clamp(cam.x - halfW, 0, world.w) * scale,
      oy + clamp(cam.y - halfH, 0, world.h) * scale,
      Math.min(halfW * 2, world.w) * scale,
      Math.min(halfH * 2, world.h) * scale,
    );
    ctx.restore();
  }
}
