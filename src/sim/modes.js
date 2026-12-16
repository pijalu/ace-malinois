// Alternative game modes share the campaign simulation and world contract.
// A zero-second clock means timeless; it is never converted into an immediate loss.

import { clamp } from '../core/vec2.js';

export const MODE_LIMITS = {
  sheepMin: 4,
  sheepMax: 60,
  timeMax: 600,
};

export const MODE_DEFAULTS = {
  freeRoam: { sheepCount: 12, cohesion: 0.85, timeLimit: 180 },
  zen: { sheepCount: 10, cohesion: 1, timeLimit: 0 },
};

// Tuned so a small custom flock starts close while large/loose flocks have room.
const CUSTOM_SPAWN = {
  base: 42,
  countScale: 6,
  cohesionBase: 1.2,
  cohesionEffect: 0.35,
  min: 50,
  max: 105,
};
const CUSTOM_BARK_COOLDOWN = 2;

function finiteOr(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

/** Clamp player-controlled settings so URL/debug input cannot break the sim. */
export function normalizeModeConfig(options = {}) {
  const zen = options.mode === 'zen';
  const defaults = zen ? MODE_DEFAULTS.zen : MODE_DEFAULTS.freeRoam;
  return {
    mode: zen ? 'zen' : 'free-roam',
    sheepCount: Math.round(clamp(
      finiteOr(options.sheepCount, defaults.sheepCount),
      MODE_LIMITS.sheepMin,
      MODE_LIMITS.sheepMax,
    )),
    cohesion: clamp(finiteOr(options.cohesion, defaults.cohesion), 0, 1),
    timeLimit: zen ? 0 : Math.round(clamp(
      finiteOr(options.timeLimit, defaults.timeLimit),
      0,
      MODE_LIMITS.timeMax,
    )),
  };
}

/** Build an open, hazard-free level with the same shape as a campaign level. */
export function createModeLevel(options = {}) {
  const config = normalizeModeConfig(options);
  const zen = config.mode === 'zen';
  const spread = CUSTOM_SPAWN.cohesionBase - config.cohesion * CUSTOM_SPAWN.cohesionEffect;
  const radius = clamp(
    CUSTOM_SPAWN.base + Math.sqrt(config.sheepCount) * CUSTOM_SPAWN.countScale * spread,
    CUSTOM_SPAWN.min,
    CUSTOM_SPAWN.max,
  );
  return {
    id: zen ? -2 : -1,
    mode: config.mode,
    name: zen ? 'Zen Meadow' : 'Free Roam',
    hint: zen
      ? 'No clock, no pressure. Herd for as long as you like.'
      : config.timeLimit === 0 ? 'Your flock, your rules, no clock. Enjoy the open meadow.' : 'Your flock, your rules. Pen them before the clock runs out.',
    world: { w: 1300, h: 820 },
    clusters: [{ x: 260, y: 410, r: Math.round(radius), n: config.sheepCount }],
    dogStart: { x: 140, y: 620 },
    pen: { x: 1030, y: 295, w: 240, h: 230, gate: { side: 'left', width: 170 } },
    obstacles: [],
    mud: [],
    wind: null,
    requiredPct: 1,
    time: config.timeLimit,
    timeless: config.timeLimit === 0,
    barkCooldown: CUSTOM_BARK_COOLDOWN,
    params: { cohesion: config.cohesion },
  };
}
