// Input: pointer/touch (click-to-move, drag to steer, pinch to zoom), keyboard
// (WASD/arrows, Space, R, P, M, Esc) and the on-screen bark button.
// Exposes a small per-frame input state for the simulation.

import { clamp } from '../core/vec2.js';

export class Input {
  constructor(canvas, camera) {
    this.canvas = canvas;
    this.camera = camera;
    this.keys = new Set();
    this.pointers = new Map();
    this.dragPointer = null;
    this.target = null; // world position the dog should run to
    this.barkQueued = false;
    this.actions = []; // one-shot UI actions: 'restart', 'pause', 'metrics', 'assist'
    this.cheat = ''; // last few letter keys, for the 'ooo' pose-tour easter egg
    this.userZoom = 1;
    this.pinchStart = 0;
    this.pinchZoomStart = 1;
    this.tapped = 0;

    this._bind();
  }

  _bind() {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this.onDown(e));
    c.addEventListener('pointermove', (e) => this.onMove(e));
    c.addEventListener('pointerup', (e) => this.onUp(e));
    c.addEventListener('pointercancel', (e) => this.onUp(e));
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.setZoom(this.userZoom * (e.deltaY > 0 ? 0.92 : 1.08));
      },
      { passive: false },
    );
    window.addEventListener('keydown', (e) => this.onKey(e, true));
    window.addEventListener('keyup', (e) => this.onKey(e, false));
    window.addEventListener('blur', () => this.keys.clear());
  }

  setZoom(z) {
    this.userZoom = clamp(z, 0.6, 1.5);
    this.camera.setUserZoom(this.userZoom);
  }

  screenPos(e) {
    const r = this.canvas.getBoundingClientRect();
    return { sx: e.clientX - r.left, sy: e.clientY - r.top };
  }

  onDown(e) {
    this.canvas.focus?.();
    const pos = this.screenPos(e);
    this.pointers.set(e.pointerId, pos);
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.pinchStart = Math.hypot(a.sx - b.sx, a.sy - b.sy);
      this.pinchZoomStart = this.userZoom;
      this.dragPointer = null;
      return;
    }
    this.dragPointer = e.pointerId;
    this.tapped++;
    this.setTargetFromScreen(pos.sx, pos.sy);
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (e.pointerType === 'mouse' && e.button === 2) this.barkQueued = true;
  }

  onMove(e) {
    const pos = this.screenPos(e);
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.set(e.pointerId, pos);
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a.sx - b.sx, a.sy - b.sy);
      if (this.pinchStart > 0) {
        this.setZoom(this.pinchZoomStart * (d / this.pinchStart));
      }
      return;
    }
    if (this.dragPointer === e.pointerId) {
      this.setTargetFromScreen(pos.sx, pos.sy);
    }
  }

  onUp(e) {
    this.pointers.delete(e.pointerId);
    if (this.dragPointer === e.pointerId) this.dragPointer = null;
    if (this.pointers.size < 2) this.pinchStart = 0;
  }

  setTargetFromScreen(sx, sy) {
    const w = this.camera.unproject(sx, sy);
    this.target = { x: w.x, y: w.y };
  }

  onKey(e, down) {
    const k = e.key.toLowerCase();
    if (down) {
      if (k === ' ' || k === 'enter') {
        e.preventDefault();
        this.barkQueued = true;
        return;
      }
      if (k === 'r') this.actions.push('restart');
      else if (k === 'p' || k === 'escape') this.actions.push('pause');
      else if (k === 'm') this.actions.push('metrics');
      else if (k === 'h') this.actions.push('assist');
      else {
        this.keys.add(k);
        this.cheat = (this.cheat + k).slice(-3);
        if (this.cheat === 'ooo') {
          this.cheat = '';
          this.actions.push('showcase');
        }
        // Direct steering replaces pointer navigation; resuming it on keyup pulls the dog back.
        if (this.direction()) this.clearTarget();
      }
    } else {
      this.keys.delete(k);
    }
  }

  /** Keyboard direction as a unit-ish vector, or null. */
  direction() {
    let x = 0;
    let y = 0;
    if (this.keys.has('a') || this.keys.has('arrowleft')) x -= 1;
    if (this.keys.has('d') || this.keys.has('arrowright')) x += 1;
    if (this.keys.has('w') || this.keys.has('arrowup')) y -= 1;
    if (this.keys.has('s') || this.keys.has('arrowdown')) y += 1;
    if (x === 0 && y === 0) return null;
    const m = Math.hypot(x, y) || 1;
    return { x: x / m, y: y / m };
  }

  /** Per-frame simulation input. Consumes the edge-triggered bark. */
  sample() {
    const dir = this.direction();
    const out = { target: this.target, dir, bark: false };
    if (this.barkQueued) {
      out.bark = true;
      this.barkQueued = false;
    }
    return out;
  }

  /** Queue a bark from the on-screen button. */
  requestBark() {
    this.barkQueued = true;
  }

  clearTarget() {
    this.target = null;
  }

  takeActions() {
    const a = this.actions;
    this.actions = [];
    return a;
  }
}
