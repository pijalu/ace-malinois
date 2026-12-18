// Actors: billboards, shadows, ground rings, and the per-entity animation state
// (gait cycle, pose from the life FSM, heading sector and mirror flag).
//
// Everything here is presentation: the simulation never reads it, and resetting
// it (new level, new world) is a matter of dropping the WeakMaps.

import { TAU, clamp } from '../core/vec2.js';
import { stepDirection } from '../anim/direction.js';
import { DogLife, SheepLife } from '../anim/life.js';
import { ANIM, LOCOMOTION, resolveView, sheetKey } from './sheets.js';

/** Gain of the idle-pose flip hysteresis (radians past the sector boundary). */
const VIEW_MARGIN = 0.18;

export class ActorArt {
  constructor(seed = 21) {
    this.seed = seed;
    this.anim = new WeakMap();
    this.lives = new WeakMap();
  }

  /** Drop all per-entity state (used when a level is restarted). */
  reset() {
    this.anim = new WeakMap();
    this.lives = new WeakMap();
  }

  /** Animation state for an entity: { cycle, rate, dir, kind }. */
  stateOf(entity, kind) {
    let st = this.anim.get(entity);
    if (!st) {
      st = { cycle: 0, rate: 0, dir: { sector: null, view: 'side', flip: false }, kind };
      this.anim.set(entity, st);
    }
    return st;
  }

  /** Life FSM for an entity (created on first use, seeded per entity id). */
  lifeOf(entity, kind) {
    let life = this.lives.get(entity);
    if (!life) {
      const seed = (entity.id !== undefined ? entity.id : 0) * 977 + this.seed;
      life = kind === 'dog' ? new DogLife(seed) : new SheepLife(seed);
      this.lives.set(entity, life);
    }
    return life;
  }

  /** The pose an entity is in right now (after advancing its FSM). */
  poseOf(entity, kind, dt, speed, panic) {
    const life = this.lifeOf(entity, kind);
    return life.update(dt, speed, panic);
  }

  /**
   * Advance an entity's presentation state and return everything the draw call
   * needs: the sheet image, the frame index, the mirror flag and the run bob.
   */
  frameOf(entity, kind, o) {
    const cfg = ANIM[kind];
    const st = this.stateOf(entity, kind);
    const pose = this.poseOf(entity, kind, o.dt, o.speed, o.panic || 0);

    stepDirection(st.dir, entity.h, VIEW_MARGIN);
    // Sheep have no separate stand sheet: looking up is stationary art, unlike
    // the old fallback which played the run strip while the sheep stood still.
    const artPose = kind === 'sheep' && pose === 'stand' ? 'look' : pose;
    const view = resolveView(kind, artPose, st.dir.view);
    const img = o.assets[sheetKey(kind, artPose, view, o.coat || '')];
    const frames = cfg.frames[artPose] || cfg.frames.run;
    const fps = cfg.fps[artPose] || cfg.fps.run;
    const height = cfg.heights?.[artPose] || cfg.height;

    // The gait rate is eased so a speed dip does not jump the cycle; idle poses
    // play at their own fixed rate. The cycle stays continuous across pose
    // changes, which is what keeps a settling animal from snapping.
    const moving = LOCOMOTION.has(pose);
    if (moving) {
      const want = clamp(o.speed / cfg.ref, 0, 1.6);
      st.rate += (want - st.rate) * (1 - Math.exp(-o.dt * 6));
      if (st.rate < 0.015) st.rate = 0;
      st.cycle += o.dt * (fps / frames) * Math.min(1.5, st.rate);
    } else {
      st.rate += (0 - st.rate) * (1 - Math.exp(-o.dt * 8));
      st.cycle += o.dt * (fps / frames);
    }

    const phase = ((st.cycle % 1) + 1) % 1;
    const frame = Math.floor(phase * frames) % frames;
    // two soft bounces per stride, only while trotting
    const bobWorld = moving ? cfg.bob * st.rate * (0.5 - 0.5 * Math.cos(st.cycle * TAU * 2)) : 0;
    return { img, frame, frames, height, flip: st.dir.flip, bobWorld, pose, view, st };
  }
}

/** Mirror-repeated tile blit (mirroring hides tile seams completely). */
export function drawBillboard(ctx, cam, img, o) {
  const p = cam.project(o.x, o.z);
  if (!img) return;
  const fw = img.width / o.frames;
  const fh = img.height;
  const hpx = o.height * p.scale;
  const wpx = o.widthWorld ? o.widthWorld * p.scale : hpx * (fw / fh);
  const top = p.sy - hpx - (o.elevPx || 0);
  if (p.sx + wpx / 2 < -4 || p.sx - wpx / 2 > cam.w + 4 || top > cam.h + 4 || top + hpx < -4) return;
  ctx.save();
  ctx.globalAlpha = o.alpha === undefined ? 1 : o.alpha;
  ctx.translate(p.sx, top + hpx);
  if (o.flip) ctx.scale(-1, 1);
  ctx.drawImage(img, o.frame * fw, 0, fw, fh, -wpx / 2, -hpx, wpx, hpx);
  ctx.restore();
}

/** Single-frame upright prop (rock / tree), bottom-centre anchored. */
export function drawProp(ctx, cam, img, o) {
  const p = cam.project(o.x, o.z);
  if (!img) return;
  const hpx = o.height * p.scale;
  const wpx = hpx * (img.width / img.height);
  const top = p.sy - hpx;
  if (p.sx + wpx / 2 < -4 || p.sx - wpx / 2 > cam.w + 4 || top > cam.h + 4 || top + hpx < -4) return;
  ctx.save();
  ctx.globalAlpha = o.alpha === undefined ? 1 : o.alpha;
  ctx.drawImage(img, p.sx - wpx / 2, top, wpx, hpx);
  ctx.restore();
}

/** Soft contact shadow on the ground plane. */
export function drawShadow(ctx, cam, x, z, radiusWorld, alpha = 0.22) {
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

/** Ground-plane circle (ellipse on screen) stroke, used for range indicators. */
export function drawGroundRing(ctx, cam, o) {
  const p = cam.project(o.x, o.z);
  const r = o.radius * p.scale;
  ctx.save();
  ctx.globalAlpha = o.alpha === undefined ? 1 : o.alpha;
  ctx.strokeStyle = o.stroke;
  ctx.lineWidth = o.width;
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.ellipse(p.sx, p.sy, r, r * cam.pitch, 0, 0, TAU);
  ctx.stroke();
  ctx.restore();
}

/** Per-world render-only dressing: obstacle sprite variants and meadow decor. */
export const DECOR = [
  ['decor_grass', 26],
  ['decor_grass', 26],
  ['decor_daisy', 26],
  ['decor_dandelion', 28],
  ['decor_pebbles', 20],
  ['decor_grass', 30],
];
