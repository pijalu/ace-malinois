// Heading -> view selection, shared by the renderer and the tests.
//
// Eight heading sectors of 45° each, drawn from five sheets per pose: `side`
// (profile facing right), `fq` (front three-quarter), `front` (head-on), `bq`
// (back three-quarter) and `back` (from behind). The four leftward sectors reuse
// `side`, `fq` and `bq` mirrored horizontally, so one art set covers every
// direction the flock can face.
//
// Smoothness: the sector only changes once the heading clears the boundary by
// `margin` radians (hysteresis), so boids heading noise cannot strobe the sheet,
// and the flip flag is a property of the sector rather than of a separate
// test — a sector change can never disagree with its mirror state.

export const SECTOR_ARC = Math.PI / 4;
export const SECTOR_COUNT = 8;

/** Sheet name per sector (0 = +x/right, π/2 = +y/toward the viewer). */
export const SECTOR_VIEWS = ['side', 'fq', 'front', 'fq', 'side', 'bq', 'back', 'bq'];

/** Mirror flag per sector: the leftward half flips the right-facing sheets. */
export const SECTOR_FLIPS = [false, false, false, true, true, true, false, false];

/** Default hysteresis half-band (radians) around a sector boundary. */
export const VIEW_MARGIN = 0.18;

/** Wrap an angle into [-π, π). */
export function wrapAngle(a) {
  let x = a;
  while (x >= Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

/** Sector index 0..7 for a heading in radians. */
export function sectorOf(heading) {
  const k = Math.round(heading / SECTOR_ARC);
  return ((k % SECTOR_COUNT) + SECTOR_COUNT) % SECTOR_COUNT;
}

/** Stateless direction for a heading: { sector, view, flip }. */
export function directionOf(heading) {
  const sector = sectorOf(heading);
  return { sector, view: SECTOR_VIEWS[sector], flip: SECTOR_FLIPS[sector] };
}

/**
 * Stateful direction with hysteresis. `state` keeps the sector it settled on;
 * the heading has to push `margin` past the boundary before it switches.
 * Returns { sector, view, flip } (the state object itself).
 */
export function stepDirection(state, heading, margin = VIEW_MARGIN) {
  const k = sectorOf(heading);
  if (state.sector === null || state.sector === undefined) {
    state.sector = k;
  } else if (k !== state.sector) {
    // angular distance of the heading from the centre of the current sector
    const off = Math.abs(wrapAngle(heading - state.sector * SECTOR_ARC));
    if (off > SECTOR_ARC / 2 + margin) state.sector = k;
  }
  state.view = SECTOR_VIEWS[state.sector];
  state.flip = SECTOR_FLIPS[state.sector];
  return state;
}
