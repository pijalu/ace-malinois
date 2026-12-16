// Level definitions. Each level raises flock size, lowers flock cohesion and
// adds obstacles / viscosity / wind while keeping a generous learning curve.
//
// Coordinates are world units. The pen gate always faces the flock start so the
// dog can herd "through" the gate. Levels past the authored set are generated
// (see generator.js): endless play seeded by the run seed.

import { generateLevel } from './generator.js';

export const LEVELS = [
  {
    id: 1,
    name: 'First Drive',
    hint: 'Tap the grass to lead Ace. Push the flock right, into the pen.',
    world: { w: 1300, h: 820 },
    clusters: [{ x: 250, y: 410, r: 70, n: 8 }],
    dogStart: { x: 140, y: 620 },
    pen: { x: 1040, y: 305, w: 230, h: 210, gate: { side: 'left', width: 170 } },
    obstacles: [],
    mud: [],
    wind: null,
    requiredPct: 1.0,
    time: 120,
    barkCooldown: 2.2,
    params: { cohesion: 1 },
  },
  {
    id: 2,
    name: 'Narrow Gate',
    hint: 'Rocks squeeze the field. Keep the flock together, then bark to shove them through.',
    world: { w: 1400, h: 860 },
    clusters: [{ x: 230, y: 430, r: 85, n: 14 }],
    dogStart: { x: 140, y: 700 },
    pen: { x: 1150, y: 330, w: 220, h: 200, gate: { side: 'left', width: 150 } },
    obstacles: [
      { x: 620, y: 250, r: 46, type: 'rock' },
      { x: 650, y: 640, r: 52, type: 'rock' },
      { x: 760, y: 130, r: 54, type: 'tree' },
      { x: 700, y: 790, r: 50, type: 'tree' },
      { x: 930, y: 200, r: 42, type: 'tree' },
      { x: 950, y: 700, r: 46, type: 'rock' },
    ],
    mud: [],
    wind: null,
    requiredPct: 0.9,
    time: 180,
    barkCooldown: 2.4,
    params: { cohesion: 0.9 },
  },
  {
    id: 3,
    name: 'The Creek',
    hint: 'Mud slows the flock down but also slows you. Cross where it is narrow.',
    world: { w: 1500, h: 900 },
    clusters: [{ x: 250, y: 450, r: 90, n: 20 }],
    dogStart: { x: 150, y: 740 },
    pen: { x: 1250, y: 350, w: 220, h: 200, gate: { side: 'left', width: 140 } },
    obstacles: [
      { x: 520, y: 170, r: 46, type: 'tree' },
      { x: 540, y: 760, r: 46, type: 'tree' },
      { x: 1010, y: 190, r: 42, type: 'rock' },
      { x: 990, y: 750, r: 44, type: 'rock' },
    ],
    mud: [{ cx: 760, cy: 450, rx: 175, ry: 330, slow: 0.55 }],
    wind: null,
    requiredPct: 0.9,
    time: 220,
    barkCooldown: 2.6,
    params: { cohesion: 0.8 },
  },
  {
    id: 4,
    name: 'Scatter',
    hint: 'Three scattered groups. Collect them first — use the bark to fetch strays.',
    world: { w: 1600, h: 950 },
    clusters: [
      { x: 230, y: 230, r: 65, n: 10 },
      { x: 210, y: 780, r: 65, n: 9 },
      { x: 430, y: 510, r: 60, n: 9 },
    ],
    dogStart: { x: 100, y: 100 },
    pen: { x: 1360, y: 380, w: 210, h: 190, gate: { side: 'left', width: 125 } },
    obstacles: [
      { x: 640, y: 200, r: 48, type: 'tree' },
      { x: 660, y: 360, r: 44, type: 'rock' },
      { x: 620, y: 620, r: 46, type: 'tree' },
      { x: 680, y: 800, r: 48, type: 'rock' },
      { x: 900, y: 130, r: 50, type: 'tree' },
      { x: 940, y: 500, r: 46, type: 'rock' },
      { x: 900, y: 840, r: 50, type: 'tree' },
      { x: 1120, y: 250, r: 44, type: 'tree' },
      { x: 1140, y: 730, r: 44, type: 'rock' },
    ],
    mud: [],
    wind: null,
    requiredPct: 0.92,
    time: 300,
    barkCooldown: 2.8,
    params: { cohesion: 0.7 },
  },
  {
    id: 5,
    name: 'Storm',
    hint: 'The storm front pushes the flock sideways. Small pen, tight clock.',
    world: { w: 1600, h: 950 },
    clusters: [{ x: 260, y: 480, r: 105, n: 36 }],
    dogStart: { x: 150, y: 800 },
    pen: { x: 1330, y: 390, w: 240, h: 200, gate: { side: 'left', width: 115 } },
    obstacles: [
      { x: 620, y: 220, r: 48, type: 'tree' },
      { x: 640, y: 760, r: 46, type: 'rock' },
      { x: 1020, y: 210, r: 44, type: 'tree' },
      { x: 1040, y: 780, r: 46, type: 'tree' },
    ],
    mud: [{ cx: 830, cy: 470, rx: 130, ry: 200, slow: 0.7 }],
    wind: { x: 0.09, y: 0.04, gust: 0.6, gustFreq: 0.55 },
    requiredPct: 0.95,
    time: 250,
    barkCooldown: 3.0,
    params: { cohesion: 0.6, fearRadius: 90 },
  },
  {
    id: 6,
    name: 'Long Meadow',
    hint: 'Two herds and a long drive. Gather each group before committing to the gate.',
    world: { w: 1700, h: 980 },
    clusters: [
      { x: 250, y: 300, r: 85, n: 24 },
      { x: 300, y: 710, r: 80, n: 20 },
    ],
    dogStart: { x: 150, y: 500 },
    pen: { x: 1440, y: 375, w: 230, h: 210, gate: { side: 'left', width: 120 } },
    obstacles: [
      { x: 650, y: 170, r: 48, type: 'tree' },
      { x: 690, y: 820, r: 48, type: 'rock' },
      { x: 940, y: 180, r: 46, type: 'rock' },
      { x: 970, y: 800, r: 50, type: 'tree' },
      { x: 1200, y: 210, r: 44, type: 'tree' },
      { x: 1220, y: 760, r: 44, type: 'rock' },
    ],
    mud: [{ cx: 850, cy: 490, rx: 130, ry: 190, slow: 0.65 }],
    wind: null,
    requiredPct: 0.92,
    time: 320,
    barkCooldown: 3.0,
    params: { cohesion: 0.5 },
  },
  {
    id: 7,
    name: 'Grand Drive',
    hint: 'The full flock is independent and the weather is rising. Stay patient and regroup.',
    world: { w: 1750, h: 1000 },
    clusters: [{ x: 280, y: 500, r: 120, n: 52 }],
    dogStart: { x: 150, y: 820 },
    pen: { x: 1470, y: 385, w: 250, h: 220, gate: { side: 'left', width: 115 } },
    obstacles: [
      { x: 650, y: 190, r: 50, type: 'tree' },
      { x: 680, y: 810, r: 48, type: 'rock' },
      { x: 960, y: 150, r: 46, type: 'rock' },
      { x: 1000, y: 850, r: 50, type: 'tree' },
      { x: 1260, y: 220, r: 46, type: 'tree' },
      { x: 1280, y: 780, r: 46, type: 'rock' },
    ],
    mud: [{ cx: 900, cy: 500, rx: 140, ry: 210, slow: 0.7 }],
    wind: { x: 0.06, y: 0.025, gust: 0.4, gustFreq: 0.55 },
    requiredPct: 0.95,
    time: 360,
    barkCooldown: 3.0,
    params: { cohesion: 0.4, fearRadius: 92 },
  },
];

/** Number of hand-authored levels; anything past this is generated. */
export const AUTHORED_LEVELS = LEVELS.length;

/**
 * Level for an index: the authored levels first, then endless generated ones.
 * The seed makes the endless fields reproducible.
 */
export function levelAt(index, seed = 1337) {
  if (index < LEVELS.length) return LEVELS[Math.max(0, index)];
  return generateLevel(index, seed);
}
