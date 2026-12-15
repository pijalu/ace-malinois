// 2.5D camera: oblique projection of the flat world plane with a mild
// perspective term. `pitch` (< 1) squashes world-Z on screen, which is what
// gives the top-down-with-depth look; `k` adds distance-based scaling.

import { clamp } from '../core/vec2.js';

export const PITCH_LANDSCAPE = 0.62;
export const PITCH_PORTRAIT = 0.86;

export class Camera {
  constructor() {
    this.x = 0;
    this.y = 0;
    this.zoom = 1;
    this.baseZoom = 1;
    this.userZoom = 1;
    this.pitch = PITCH_LANDSCAPE;
    this.k = 0.00042; // perspective strength (1/world units)
    this.w = 1; // viewport, CSS pixels
    this.h = 1;
    this.world = { w: 1300, h: 820 };
    this.portrait = false;
  }

  /** Fit the world to the viewport; portrait screens get a flatter, taller view. */
  resize(w, h, world) {
    this.w = w;
    this.h = h;
    if (world) this.world = world;
    this.portrait = h > w * 1.05;
    this.pitch = this.portrait ? PITCH_PORTRAIT : PITCH_LANDSCAPE;
    const zW = w / (world.w * 0.92);
    const zH = h / (world.h * this.pitch * 0.98);
    this.baseZoom = clamp(Math.max(zW, zH), 0.3, 2.1);
    this.zoom = this.baseZoom * this.userZoom;
  }

  setUserZoom(f) {
    this.userZoom = clamp(f, 0.6, 1.5);
    this.zoom = this.baseZoom * this.userZoom;
  }

  /** Perspective factor for a world z (nearer = larger). */
  persp(z) {
    const dz = z - this.y;
    return 1 / (1 - clamp(dz * this.k, -0.85, 0.75));
  }

  /** World (x, z) -> screen (sx, sy) plus the local perspective factor. */
  project(x, z) {
    const dz = z - this.y;
    const p = 1 / (1 - clamp(dz * this.k, -0.85, 0.75));
    const s = this.zoom * p;
    return {
      sx: this.w / 2 + (x - this.x) * s,
      sy: this.h / 2 + dz * s * this.pitch,
      persp: p,
      scale: s,
    };
  }

  /** Screen sy -> world z (a few fixed-point iterations). */
  unprojectZ(sy) {
    let z = this.y + (sy - this.h / 2) / (this.zoom * this.pitch);
    for (let i = 0; i < 4; i++) {
      const p = this.persp(z);
      z = this.y + (sy - this.h / 2) / (this.zoom * this.pitch * p);
    }
    return z;
  }

  /** Screen (sx, sy) -> world (x, z). */
  unproject(sx, sy) {
    const z = this.unprojectZ(sy);
    const p = this.persp(z);
    return { x: this.x + (sx - this.w / 2) / (this.zoom * p), y: z };
  }

  /** Smoothly follow a point, keeping the view inside the world. */
  follow(tx, ty, dt, snap = false) {
    const k = snap ? 1 : 1 - Math.exp(-5.0 * dt);
    this.x += (tx - this.x) * k;
    this.y += (ty - this.y) * k;
    this.clampToWorld();
  }

  clampToWorld() {
    const halfW = this.w / (2 * this.zoom);
    const halfH = this.h / (2 * this.zoom * this.pitch);
    const { w, h } = this.world;
    if (halfW * 2 >= w) this.x = w / 2;
    else this.x = clamp(this.x, halfW * 0.88, w - halfW * 0.88);
    if (halfH * 2 >= h) this.y = h / 2;
    else this.y = clamp(this.y, halfH * 0.72, h - halfH * 0.72);
  }
}
