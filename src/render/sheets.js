// Sprite sheet table: which sheets exist per animal/pose/view, how many frames
// they hold, how fast they play and how tall they stand in world units.
//
// Kept as data so the asset manifest (sprites.js), the renderer and the browser
// tests all agree on the same names, and so tools/process_sprites.py stays in
// step with what the game expects to load.

import { SECTOR_VIEWS } from '../anim/direction.js';

/**
 * Per animal: poses → views available, frames per pose, frames per second per
 * pose, sheet cell height in world units, the speed that means "full stride"
 * (for gait rate scaling) and the run bob height.
 */
export const ANIM = {
  dog: {
    coats: [''],
    poses: {
      run: ['side', 'fq', 'front', 'bq', 'back'],
      stand: ['side'],
      sit: ['side', 'fq', 'front'],
      look: ['side'],
      lie: ['side'],
      sleep: ['side'],
      sleep2: ['side'],
      clean: ['side'],
      scratch: ['side'],
      sniff: ['side'],
      bark: ['side'],
    },
    frames: { run: 6, stand: 4, sit: 4, look: 4, lie: 4, sleep: 4, sleep2: 4, clean: 4, scratch: 4, sniff: 4, bark: 3 },
    fps: { run: 18, stand: 2.4, sit: 3.2, look: 3.2, lie: 2.4, sleep: 2.0, sleep2: 2.0, clean: 2.8, scratch: 7, sniff: 5, bark: 9 },
    height: 88,
    // Cell heights preserve the original drawn scale, which the sprite pipeline
    // normalizes per sheet (content into a 192px-tall cell): standing/sitting
    // poses draw at ~77-78 world units against the sheep's ~56, run strides at
    // ~80, folded poses lower (alert lie 61, grooming 61). The curled sleeps
    // and the sniff are calibrated by the skeleton audit (tools/
    // measure_pose_skeleton.py) against the run sheet's head alone: sleep/sleep2
    // draw the same skull as run (a tight curl ~35 tall, ~60 wide; the doze
    // with a hind foot in the air ~40 tall), and sniff is the standing dog
    // posed head-down at the standing dog's own scale (51: its hunched
    // silhouette is the withers, ~45 tall).
    heights: {
      run: 88,
      stand: 84,
      look: 84,
      bark: 84,
      sit: { side: 84, fq: 84, front: 83.1 },
      lie: 71,
      sleep: 40,
      sleep2: 46,
      clean: 69,
      scratch: 79.6,
      sniff: 51,
    },
    ref: 235,
    bob: 3.2,
  },
  sheep: {
    coats: ['', '_grey', '_brown'],
    poses: {
      run: ['side', 'fq', 'front', 'bq', 'back'],
      graze: ['side', 'fq'],
      look: ['side'],
      lie: ['side'],
    },
    frames: { run: 6, graze: 4, look: 4, lie: 4 },
    fps: { run: 10, graze: 2.2, look: 2.4, lie: 1.6 },
    height: 60,
    ref: 80,
    bob: 2.0,
  },
};

/** Ambient critters: single-pose 4-frame loops. */
export const CRITTERS = {
  bird_fly: { frames: 4, fps: 12, height: 26 },
  mouse_run: { frames: 4, fps: 10, height: 13 },
  butterfly_fly: { frames: 4, fps: 9, height: 12 },
};

/** Poses that use the locomotion cycle (gait rate scales with speed). */
export const LOCOMOTION = new Set(['run']);

/**
 * Which sheet to draw when the exact view was not drawn. Four of the five views
 * exist only for `run` (the busiest pose); the idle poses were drawn in profile
 * and (for sitting/grazing) three-quarter, so fall back to the closest one that
 * does exist instead of showing nothing.
 */
const VIEW_FALLBACK = {
  side: ['side'],
  fq: ['fq', 'side', 'front'],
  front: ['front', 'fq', 'side'],
  bq: ['bq', 'side', 'back'],
  back: ['back', 'bq', 'side'],
};

/** The view sheet actually drawn for (kind, pose, wanted view). */
export function resolveView(kind, pose, view) {
  const available = ANIM[kind].poses[pose] || ANIM[kind].poses.run;
  for (const candidate of VIEW_FALLBACK[view] || ['side']) {
    if (available.includes(candidate)) return candidate;
  }
  return available[0];
}

/**
 * Cell height (world units) for a pose. A pose may be one sheet (`lie`) or one
 * sheet per view (`run`, `sit`) whose silhouettes differ, so heights hold either
 * a number or a per-view map; `view` must already be resolved to an existing
 * sheet (resolveView). Falls back to the pose's first view, then cfg.height.
 */
export function poseHeight(cfg, pose, view) {
  const h = cfg.heights ? cfg.heights[pose] : undefined;
  if (typeof h === 'number') return h;
  if (h) return h[view] !== undefined ? h[view] : h[Object.keys(h)[0]];
  return cfg.height;
}

/** Asset-manifest key for a sheet. */
export function sheetKey(kind, pose, view, coat = '') {
  return `${kind}${coat}_${pose}_${view}`;
}

/** Sprite path for a sheet key. */
export function sheetPath(key) {
  return `assets/sprites/${key}.png`;
}

/** Every character sheet the game can draw: [{ key, path }]. */
export function characterSheets() {
  const out = [];
  for (const [kind, cfg] of Object.entries(ANIM)) {
    for (const coat of cfg.coats) {
      for (const [pose, views] of Object.entries(cfg.poses)) {
        for (const view of views) {
          const key = sheetKey(kind, pose, view, coat);
          out.push({ key, path: sheetPath(key) });
        }
      }
    }
  }
  return out;
}

/** Every ambient critter sheet: [{ key, path }]. */
export function critterSheets() {
  return Object.keys(CRITTERS).map((key) => ({ key, path: sheetPath(key) }));
}

/** The five heading views, re-exported for callers that size their own art. */
export const HEADING_VIEWS = SECTOR_VIEWS;
