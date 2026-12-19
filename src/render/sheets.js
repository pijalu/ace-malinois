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
    // Cell heights, re-derived for the redrawn sheets. The pipeline scales every
    // sheet's content to a 192px-tall cell, so the dog's drawn size is
    // cellHeight × (content_h/192); each sheet's content height and aspect were
    // measured, and the cell heights below were solved so every pose lands on
    // its anatomical target: standing ≈ 46 world units, a touch below the
    // sheep's 56. Run and sit compress per view (a profile stride is a low,
    // long silhouette; head-on is tall); lie/sleep fold down; the grooming and
    // sniffing poses keep the torso span.
    heights: {
      run: { side: 37.5, fq: 45.6, front: 51.8, bq: 45.3, back: 53.9 },
      stand: 50.2,
      look: 50.2,
      bark: 54.2,
      sit: { side: 34.5, fq: 36.7, front: 38.4 },
      lie: 27.3,
      sleep: 19.4,
      sleep2: 25.4,
      clean: 28.1,
      scratch: 34.1,
      sniff: 29.5,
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
