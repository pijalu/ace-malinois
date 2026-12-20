// Ambient life: birds crossing the sky, mice scurrying at the field edge and
// butterflies over the meadow. Purely decorative — the simulation never reads
// these, and nothing here can affect the flock.
//
// The one interaction is a bark: birds inside the shockwave flush upward and
// away, mice dive for their hole and pop back out a few seconds later.

import { TAU, makeRng } from '../core/vec2.js';
import { CRITTERS } from './sheets.js';
import { drawBillboard } from './actors.js';

const FLOCK_MIN = 6;
const FLOCK_MAX = 15;
const BIRD_SPEED = 210;
const MOUSE_SPEED = 120;
const MOUSE_FEAR = 78;
const FLUSH_RADIUS = 520;
const BUTTERFLY_ENTER = 4;
const BUTTERFLY_EXIT = 4;
const BUTTERFLY_EDGE = 90;

/** A critter's frame from its own phase counter. */
function frameOf(c, frames) {
  return Math.floor((((c.phase % 1) + 1) % 1) * frames) % frames;
}

export class Ambient {
  constructor(seed = 5) {
    this.rng = makeRng(seed);
    this.world = null;
    this.critters = [];
    this.flockTimer = 3;
  }

  /** Build the resident critters for a world (idempotent per world object). */
  prepare(world) {
    if (this.world === world) return;
    this.world = world;
    this.critters = [];
    this.flockTimer = 2.5;
    this.spawnMice(world, 4);
    this.spawnButterflies(world, 12);
  }

  spawnMice(world, count) {
    for (let i = 0; i < count; i++) {
      const a = this.rng() * TAU;
      const x = world.w / 2 + Math.cos(a) * world.w * 0.4;
      const y = world.h / 2 + Math.sin(a) * world.h * 0.4;
      this.critters.push({
        type: 'mouse',
        x,
        y,
        home: { x, y },
        tx: x,
        ty: y,
        vx: 0,
        vy: 0,
        phase: this.rng(),
        moving: false,
        hidden: 0,
        think: this.rng.range(0.5, 2.5),
        dir: this.rng() < 0.5 ? -1 : 1,
      });
    }
  }

  spawnButterflies(world, count) {
    for (let i = 0; i < count; i++) {
      const c = {
        type: 'butterfly',
        elev: this.rng.range(18, 44),
        phase: this.rng(),
      };
      this.resetButterfly(c, world, true);
      this.critters.push(c);
      this.updateButterfly(c, 0);
    }
  }

  resetButterfly(c, world, scattered = false) {
    c.ax = 40 + this.rng() * (world.w - 80);
    c.ay = 40 + this.rng() * (world.h - 80);
    c.wob = this.rng.range(0.5, 1.4);
    c.t = this.rng() * TAU;
    c.radius = this.rng.range(40, 110);
    c.roamTime = this.rng.range(12, 20);
    const fromLeft = this.rng() < 0.5;
    c.startX = fromLeft ? -BUTTERFLY_EDGE : world.w + BUTTERFLY_EDGE;
    c.startY = 40 + this.rng() * (world.h - 80);
    c.exitX = fromLeft ? world.w + BUTTERFLY_EDGE : -BUTTERFLY_EDGE;
    c.exitY = 40 + this.rng() * (world.h - 80);
    c.dir = fromLeft ? 1 : -1;
    c.age = scattered ? this.rng() * (BUTTERFLY_ENTER + c.roamTime + BUTTERFLY_EXIT) : 0;
  }

  /** A flock of birds crosses the field from a random edge. */
  spawnFlock(world) {
    const fromLeft = this.rng() < 0.5;
    const count = FLOCK_MIN + this.rng.int(FLOCK_MAX - FLOCK_MIN);
    const baseZ = world.h * (0.2 + this.rng() * 0.6);
    const dir = fromLeft ? 1 : -1;
    for (let i = 0; i < count; i++) {
      this.critters.push({
        type: 'bird',
        x: fromLeft ? -60 - i * 26 : world.w + 60 + i * 26,
        y: baseZ + this.rng.range(-70, 70),
        vx: dir * BIRD_SPEED * this.rng.range(0.85, 1.15),
        vy: this.rng.range(-16, 16),
        elev: this.rng.range(58, 108),
        elevSpeed: 0,
        phase: this.rng(),
        dir,
      });
    }
  }

  /** Bark shockwave: birds flush, mice dive. */
  scare(x, y, radius) {
    const reach = Math.max(radius, FLUSH_RADIUS * 0.35);
    for (const c of this.critters) {
      const d = Math.hypot(c.x - x, c.y - y);
      if (d > reach) continue;
      if (c.type === 'bird') {
        c.elevSpeed = Math.max(c.elevSpeed, 150);
        c.vx *= 1.35;
        c.vy += (c.y - y > 0 ? 1 : -1) * 40;
      } else if (c.type === 'mouse') {
        c.hidden = this.rng.range(2.6, 5.2);
        c.tx = c.home.x;
        c.ty = c.home.y;
      }
    }
  }

  update(dt, game) {
    this.prepare(game.world);
    this.flockTimer -= dt;
    if (this.flockTimer <= 0) {
      this.spawnFlock(game.world);
      this.flockTimer = this.rng.range(FLOCK_MIN, FLOCK_MAX);
    }
    for (const c of this.critters) {
      const cfg = CRITTERS[`${c.type}_${c.type === 'mouse' ? 'run' : 'fly'}`];
      // Mice own their phase in updateMouse: it only advances while they are
      // actually scurrying, never while paused at a target or hiding.
      if (c.type !== 'mouse') c.phase += dt * cfg.fps / cfg.frames;
      if (c.type === 'bird') this.updateBird(c, dt);
      else if (c.type === 'mouse') this.updateMouse(c, dt, game);
      else this.updateButterfly(c, dt);
    }
    const w = game.world;
    this.critters = this.critters.filter(
      (c) => !(c.type === 'bird' && (c.x < -400 || c.x > w.w + 400 || c.y < -300 || c.y > w.h + 300)),
    );
  }

  updateBird(c, dt) {
    c.x += c.vx * dt;
    c.y += c.vy * dt;
    c.elev += c.elevSpeed * dt;
    c.elevSpeed = Math.max(0, c.elevSpeed - dt * 60);
  }

  updateMouse(c, dt, game) {
    if (c.hidden > 0) {
      c.hidden -= dt;
      if (c.hidden <= 0) {
        c.x = c.home.x;
        c.y = c.home.y;
        c.tx = c.home.x;
        c.ty = c.home.y;
      }
      return;
    }
    const dDog = Math.hypot(game.dog.x - c.x, game.dog.y - c.y);
    if (dDog < MOUSE_FEAR) {
      c.hidden = this.rng.range(2.2, 4.4);
      return;
    }
    c.think -= dt;
    if (c.think <= 0) this.retargetMouse(c);
    const dx = c.tx - c.x;
    const dy = c.ty - c.y;
    const d = Math.hypot(dx, dy);
    const step = MOUSE_SPEED * dt;
    // Arrive instead of overshooting: without this the mouse ping-pongs
    // around its target, flipping left/right every tick without moving.
    if (d <= step) {
      c.x = c.tx;
      c.y = c.ty;
      c.vx = 0;
      c.vy = 0;
      c.moving = false;
      return;
    }
    c.dir = dx < 0 ? -1 : 1;
    c.moving = true;
    c.vx = (dx / d) * MOUSE_SPEED;
    c.vy = (dy / d) * MOUSE_SPEED;
    c.x += c.vx * dt;
    c.y += c.vy * dt;
    const cfg = CRITTERS.mouse_run;
    c.phase += dt * cfg.fps / cfg.frames;
  }

  retargetMouse(c) {
    const a = this.rng() * TAU;
    const r = this.rng.range(20, 90);
    c.tx = c.home.x + Math.cos(a) * r;
    c.ty = c.home.y + Math.sin(a) * r;
    c.think = this.rng.range(1.2, 3.4);
  }

  updateButterfly(c, dt) {
    const previousX = c.x;
    c.age += dt;
    c.t += dt * c.wob;
    const exitStart = BUTTERFLY_ENTER + c.roamTime;
    if (c.age >= exitStart + BUTTERFLY_EXIT) this.resetButterfly(c, this.world);
    const ox = c.ax + Math.cos(c.t) * c.radius;
    const oy = c.ay + Math.sin(c.t * 1.3) * c.radius * 0.6;
    if (c.age < BUTTERFLY_ENTER) {
      const u = c.age / BUTTERFLY_ENTER;
      const blend = u * u * (3 - 2 * u);
      c.stage = 'enter';
      c.x = c.startX + (ox - c.startX) * blend;
      c.y = c.startY + (oy - c.startY) * blend;
    } else if (c.age < exitStart) {
      c.stage = 'roam';
      c.x = ox;
      c.y = oy;
    } else {
      const u = (c.age - exitStart) / BUTTERFLY_EXIT;
      const blend = u * u * (3 - 2 * u);
      c.stage = 'exit';
      c.x = ox + (c.exitX - ox) * blend;
      c.y = oy + (c.exitY - oy) * blend;
    }
    if (Number.isFinite(previousX) && Math.abs(c.x - previousX) > 0.001) {
      c.dir = c.x < previousX ? -1 : 1;
    }
  }

  /** Push the critters into a depth-sorted draw list as { z, kind, ref }. */
  entries(list) {
    for (const c of this.critters) {
      if (c.type === 'mouse' && c.hidden > 0) continue;
      list.push({ z: c.y, kind: 'critter', ref: c });
    }
  }

  draw(ctx, cam, assets, c) {
    if (c.type === 'bird') {
      drawBillboard(ctx, cam, assets.bird_fly, {
        height: CRITTERS.bird_fly.height,
        x: c.x,
        z: c.y,
        flip: c.dir < 0,
        frame: frameOf(c, CRITTERS.bird_fly.frames),
        frames: CRITTERS.bird_fly.frames,
        elevPx: c.elev * cam.zoom,
      });
    } else if (c.type === 'mouse') {
      drawBillboard(ctx, cam, assets.mouse_run, {
        height: CRITTERS.mouse_run.height,
        x: c.x,
        z: c.y,
        flip: c.dir < 0,
        frame: frameOf(c, CRITTERS.mouse_run.frames),
        frames: CRITTERS.mouse_run.frames,
      });
    } else {
      const flap = 0.55 + 0.45 * Math.sin(c.t * 9);
      drawBillboard(ctx, cam, assets.butterfly_fly, {
        height: CRITTERS.butterfly_fly.height * flap,
        x: c.x,
        z: c.y,
        flip: c.dir < 0,
        frame: frameOf(c, CRITTERS.butterfly_fly.frames),
        frames: CRITTERS.butterfly_fly.frames,
        elevPx: c.elev * cam.zoom,
      });
    }
  }
}
