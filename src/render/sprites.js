// Asset loading. All art is generated (see tools/process_sprites.py) and loaded
// once at boot; nothing here blocks the simulation.

import { CRITTERS, characterSheets, critterSheets } from './sheets.js';

/** Static assets that are not animated character sheets. */
const STATIC_ASSETS = {
  // prop variants
  rock: 'assets/sprites/rock.png',
  rock2: 'assets/sprites/rock2.png',
  rock3: 'assets/sprites/rock3.png',
  tree: 'assets/sprites/tree.png',
  bush: 'assets/sprites/bush.png',
  // small ground decorations scattered over the meadow
  decor_grass: 'assets/sprites/decor_grass.png',
  decor_daisy: 'assets/sprites/decor_daisy.png',
  decor_dandelion: 'assets/sprites/decor_dandelion.png',
  decor_pebbles: 'assets/sprites/decor_pebbles.png',
  grass: 'assets/sprites/grass.jpg',
  pen: 'assets/sprites/pen.jpg',
  mud: 'assets/sprites/mud.jpg',
};

/**
 * Full manifest: static art plus every character pose/view sheet and every
 * ambient critter strip, generated from the tables in sheets.js so the game and
 * the sprite pipeline cannot drift apart.
 */
export const ASSETS = (() => {
  const out = { ...STATIC_ASSETS };
  for (const { key, path } of characterSheets()) out[key] = path;
  for (const { key, path } of critterSheets()) out[key] = path;
  return out;
})();

/** Number of frames in a critter strip. */
export const CRITTER_FRAMES = Object.fromEntries(
  Object.entries(CRITTERS).map(([key, cfg]) => [key, cfg.frames]),
);

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`failed to load ${src}`));
    img.src = src;
  });
}

export async function loadAssets(onProgress) {
  const keys = Object.keys(ASSETS);
  const out = {};
  let done = 0;
  await Promise.all(
    keys.map(async (k) => {
      out[k] = await loadImage(ASSETS[k]);
      done++;
      if (onProgress) onProgress(done / keys.length, k);
    }),
  );
  return out;
}
