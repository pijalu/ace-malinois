// Asset loading. All art is generated (see tools/process_sprites.py) and loaded
// once at boot; nothing here blocks the simulation.

export const ASSETS = {
  // 6-frame animation strips; the renderer picks front/back/side by heading
  // (side is the profile facing right) and mirrors horizontally for leftward
  // motion.
  dog_front: 'assets/sprites/dog_front.png',
  dog_back: 'assets/sprites/dog_back.png',
  dog_side: 'assets/sprites/dog_side.png',
  sheep_front: 'assets/sprites/sheep_front.png',
  sheep_back: 'assets/sprites/sheep_back.png',
  sheep_side: 'assets/sprites/sheep_side.png',
  // sheep coat variants (same 6-frame geometry, graded wool)
  sheep_grey_front: 'assets/sprites/sheep_grey_front.png',
  sheep_grey_back: 'assets/sprites/sheep_grey_back.png',
  sheep_grey_side: 'assets/sprites/sheep_grey_side.png',
  sheep_brown_front: 'assets/sprites/sheep_brown_front.png',
  sheep_brown_back: 'assets/sprites/sheep_brown_back.png',
  sheep_brown_side: 'assets/sprites/sheep_brown_side.png',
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
