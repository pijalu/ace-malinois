// The herding dog: kinematics, target seeking, bark + recharge.
// Pure simulation; the input shape is {dir?: {x,y}, target?: {x,y}, bark?: bool}.

import { angleDelta, clamp, dist2 } from '../core/vec2.js';
import { clampToBounds, resolveFence, resolveObstacles, resolvePenForDog, terrainFactor } from './world.js';

// Extra clearance the dog keeps off a block while steering (tuned: keeps the
// billboard from visually clipping rocks/fence).
const DOG_CLEAR = 10;
// Obstacle counts as "behind us" below this projection; beside/behind blocks
// are not worth swerving for.
const BEHIND_DOT = 0.12;
// Fraction of expected movement below which the dog counts as grinding.
const STUCK_RATIO = 0.35;
// A slide releases once the dog moves freely *and* makes goal progress again.
const RELEASE_RATIO = 0.55;
const RELEASE_PROGRESS = 0.3;
// A sidestep that stays blocked this long hands over to the opposite side.
const SLIDE_MAX_MUL = 1.6;
// Failed sidesteps before the dog gives up on this course for a moment.
const SLIDE_FAILS = 4;
const BLOCKED_HOLD = 2;

export function createDog(x, y) {
  return {
    x,
    y,
    vx: 0,
    vy: 0,
    h: Math.PI / 2, // facing down the field initially
    speed: 0,
    target: null, // click/tap destination
    dir: null, // keyboard direction override
    barkBoost: 0, // 0..1 decaying bark boost (drives fear radius)
    cooldown: 0, // seconds until the next bark is allowed
    cooldownMax: 2.4,
    barkCount: 0,
    barkJustFired: false, // one-frame flag consumed by the renderer/audio
    barkX: 0,
    barkY: 0,
    dustTimer: 0,
    mudFactor: 1, // terrain viscosity at the dog; also drives splash feedback
    stuckTime: 0, // seconds spent grinding against a block
    slide: null, // watchdog sidestep course {x, y} (unit) while escaping
    slideAge: 0, // seconds the current sidestep has run
    slideRecover: 0, // seconds of free movement on the current sidestep
    slideTry: 1, // which side of the course the sidestep takes (+1/-1)
    slideFails: 0, // consecutive blocked sidesteps
    blockedHold: 0, // seconds left of the pause after an unreachable course
    blockedU: { x: 0, y: -1 }, // intent direction that triggered the pause
    wantU: null, // unit intent direction this frame (pre-avoidance)
  };
}

/** Queue a bark. Returns true when the bark actually fired. */
export function tryBark(dog) {
  if (dog.cooldown > 0) return false;
  dog.cooldown = dog.cooldownMax;
  dog.barkBoost = 1;
  dog.barkCount++;
  dog.barkX = dog.x;
  dog.barkY = dog.y;
  dog.barkJustFired = true;
  return true;
}

/**
 * Velocity the dog wants right now: keyboard/touch direction wins over the
 * pointer target, and the pointer target eases in over `dogArrive` units so the
 * dog does not overshoot on a tap.
 */
function desiredVelocity(dog, params, input) {
  const maxSpeed = params.speedDog;
  const dir = input.dir || dog.dir;
  const target = input.target !== undefined ? input.target : dog.target;
  if (dir && (dir.x !== 0 || dir.y !== 0)) {
    const m = Math.hypot(dir.x, dir.y) || 1;
    return { x: (dir.x / m) * maxSpeed, y: (dir.y / m) * maxSpeed };
  }
  if (!target) return { x: 0, y: 0 };
  const dx = target.x - dog.x;
  const dy = target.y - dog.y;
  const d = Math.hypot(dx, dy);
  if (d <= 4) return { x: 0, y: 0 };
  const arrive = clamp(d / params.dogArrive, 0.25, 1);
  return { x: (dx / d) * maxSpeed * arrive, y: (dy / d) * maxSpeed * arrive };
}

/**
 * Steer the desired course around obstacles, fence and bounds *before* contact:
 * tangential slide along the block plus a soft push-out, weighted by proximity.
 * The magnitude of the desired velocity is preserved — only the course bends.
 */
function steerAround(world, dog, desired, params) {
  const speed = Math.hypot(desired.x, desired.y);
  if (speed < 1) return desired;
  const ux = desired.x / speed;
  const uy = desired.y / speed;
  const circles = avoidCircles(world, dog, ux, uy, params);
  const segs = avoidSegments(world, dog, ux, uy, params);
  const ax = circles.x + segs.x;
  const ay = circles.y + segs.y;
  if (ax === 0 && ay === 0) return desired;
  const bx = ux + ax * params.dogAvoidWeight;
  const by = uy + ay * params.dogAvoidWeight;
  const m = Math.hypot(bx, by) || 1;
  return { x: (bx / m) * speed, y: (by / m) * speed };
}

/** Tangential + radial steer from every obstacle inside the lookahead band. */
function avoidCircles(world, dog, ux, uy, params) {
  let ax = 0;
  let ay = 0;
  for (let i = 0; i < world.obstacles.length; i++) {
    const o = world.obstacles[i];
    const dx = dog.x - o.x;
    const dy = dog.y - o.y;
    const d = Math.hypot(dx, dy) || 0.0001;
    const surface = o.r + params.rDog + DOG_CLEAR;
    if (d >= surface + params.dogAvoidAhead) continue;
    const ahead = -(dx * ux + dy * uy) / d; // 1 = block straight ahead
    if (ahead <= BEHIND_DOT && d >= surface) continue;
    const w = 1 - Math.max(0, d - surface) / params.dogAvoidAhead;
    let tx = -dy / d;
    let ty = dx / d;
    if (tx * ux + ty * uy < 0) {
      tx = -tx;
      ty = -ty;
    }
    const s = (0.4 + ahead) * w;
    ax += tx * s + (dx / d) * 0.5 * w;
    ay += ty * s + (dy / d) * 0.5 * w;
  }
  return { x: ax, y: ay };
}

/** Steer along fence segments and world bounds instead of grinding into them. */
function avoidSegments(world, dog, ux, uy, params) {
  let ax = 0;
  let ay = 0;
  for (let i = 0; i < world.fence.length; i++) {
    const seg = world.fence[i];
    const steer = segmentSteer(seg, dog, ux, uy, params);
    ax += steer.x;
    ay += steer.y;
  }
  // bounds as implicit segments (no per-frame allocation beyond this literal)
  const bounds = [
    [0, 0, world.w, 0],
    [world.w, 0, world.w, world.h],
    [world.w, world.h, 0, world.h],
    [0, world.h, 0, 0],
  ];
  for (let i = 0; i < bounds.length; i++) {
    const b = bounds[i];
    const steer = segmentSteer({ x1: b[0], y1: b[1], x2: b[2], y2: b[3] }, dog, ux, uy, params);
    ax += steer.x;
    ay += steer.y;
  }
  return { x: ax, y: ay };
}

/** One segment's tangential/radial steer for the dog (shared fence/bounds). */
function segmentSteer(seg, dog, ux, uy, params) {
  const dx = seg.x2 - seg.x1;
  const dy = seg.y2 - seg.y1;
  const l2 = dx * dx + dy * dy || 1;
  let t = ((dog.x - seg.x1) * dx + (dog.y - seg.y1) * dy) / l2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = seg.x1 + dx * t;
  const cy = seg.y1 + dy * t;
  const nx = dog.x - cx;
  const ny = dog.y - cy;
  const d = Math.hypot(nx, ny) || 0.0001;
  const surface = params.rDog + DOG_CLEAR;
  if (d >= surface + params.dogAvoidAhead) return { x: 0, y: 0 };
  const ahead = -(nx * ux + ny * uy) / d;
  if (ahead <= BEHIND_DOT && d >= surface) return { x: 0, y: 0 };
  const w = 1 - Math.max(0, d - surface) / params.dogAvoidAhead;
  const m = Math.hypot(dx, dy) || 1;
  let tx = dx / m;
  let ty = dy / m;
  if (tx * ux + ty * uy < 0) {
    tx = -tx;
    ty = -ty;
  }
  const s = (0.4 + ahead) * w;
  return { x: tx * s + (nx / d) * 0.5 * w, y: ty * s + (ny / d) * 0.5 * w };
}

/**
 * Push the dog out of obstacles, fence, pen and bounds (order matches the
 * sheep's pass 2, so both actors resolve the same constraints the same way).
 */
function resolveConstraints(world, dog, r) {
  resolveObstacles(world, dog, r);
  resolveFence(world, dog, r);
  resolvePenForDog(world, dog, r);
  clampToBounds(world, dog, r);
}

/**
 * Stuck watchdog: when the dog wants to run but its course keeps being eaten by
 * push-outs (target behind a rock, or a dead zone between two blocks), it
 * sidesteps along the course's perpendicular until it moves freely again, and
 * after three blocked sidesteps pauses before retrying. Ratios are relative to
 * the movement one step at the current speed would produce: `moved` is raw
 * displacement, `progress` its component along the intent direction.
 */
function updateStuck(dog, world, params, dt, move) {
  if (dog.blockedHold > 0) {
    dog.blockedHold -= dt;
    return;
  }
  if (!move.trying) {
    dog.stuckTime = Math.max(0, dog.stuckTime - dt * 4);
    return;
  }
  if (dog.slide) {
    slideUpdate(dog, params, dt, move.moved, move.progress);
    return;
  }
  if (move.progress < STUCK_RATIO) dog.stuckTime += dt;
  else dog.stuckTime = Math.max(0, dog.stuckTime - dt * 2);
  if (dog.stuckTime >= params.dogStuckTime && dog.wantU) {
    dog.slide = escapeTangent(world, dog);
    dog.slideAge = 0;
    dog.slideRecover = 0;
    dog.stuckTime = 0;
  }
}

/**
 * Escape course while stuck: tangent of the nearest binding block (obstacle,
 * fence or bound). Sliding along the block's surface is what walks the dog out
 * of a dead zone between two rocks, where a sidestep perpendicular to the goal
 * would only rub against the next block. Sign follows the goal; when the goal
 * is dead ahead behind the block, the current heading breaks the tie.
 */
function escapeTangent(world, dog) {
  const n = nearestBlockNormal(world, dog);
  let tx = n ? -n.y : -dog.wantU.y;
  let ty = n ? n.x : dog.wantU.x;
  const dWant = tx * dog.wantU.x + ty * dog.wantU.y;
  if (Math.abs(dWant) >= 0.2) {
    if (dWant < 0) {
      tx = -tx;
      ty = -ty;
    }
  } else if (tx * Math.cos(dog.h) + ty * Math.sin(dog.h) < 0) {
    tx = -tx;
    ty = -ty;
  }
  return { x: tx, y: ty };
}

/** Unit normal (dog − block) toward the nearest obstacle, fence or bound. */
function nearestBlockNormal(world, dog) {
  let best = null;
  let bestD = Infinity;
  for (let i = 0; i < world.obstacles.length; i++) {
    const o = world.obstacles[i];
    const dx = dog.x - o.x;
    const dy = dog.y - o.y;
    const d = Math.hypot(dx, dy) || 0.0001;
    if (d < bestD) {
      bestD = d;
      best = { x: dx / d, y: dy / d };
    }
  }
  for (let i = 0; i < world.fence.length; i++) {
    const seg = world.fence[i];
    const n = segmentNormal(seg.x1, seg.y1, seg.x2, seg.y2, dog);
    if (n && n.d < bestD) {
      bestD = n.d;
      best = n;
    }
  }
  const bounds = [
    [0, 0, world.w, 0],
    [world.w, 0, world.w, world.h],
    [world.w, world.h, 0, world.h],
    [0, world.h, 0, 0],
  ];
  for (let i = 0; i < bounds.length; i++) {
    const b = bounds[i];
    const n = segmentNormal(b[0], b[1], b[2], b[3], dog);
    if (n && n.d < bestD) {
      bestD = n.d;
      best = n;
    }
  }
  return best;
}

/** Unit normal of a segment pointing at the dog, with the distance. */
function segmentNormal(x1, y1, x2, y2, dog) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy || 1;
  let t = ((dog.x - x1) * dx + (dog.y - y1) * dy) / l2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const nx = dog.x - (x1 + dx * t);
  const ny = dog.y - (y1 + dy * t);
  const d = Math.hypot(nx, ny) || 0.0001;
  return { x: nx / d, y: ny / d, d };
}

/** Run one sidestep: release on free goal-ward movement, swap sides when blocked. */
function slideUpdate(dog, params, dt, moved, progress) {
  dog.slideAge += dt;
  if (moved > RELEASE_RATIO && progress > RELEASE_PROGRESS) {
    dog.slideRecover += dt;
    if (dog.slideRecover > 0.2) {
      dog.slide = null;
      dog.slideAge = 0;
      dog.slideRecover = 0;
      dog.slideFails = 0;
      dog.stuckTime = 0;
    }
    return;
  }
  dog.slideRecover = 0;
  if (dog.slideAge >= params.dogStuckTime * SLIDE_MAX_MUL) {
    dog.slideTry = -dog.slideTry;
    dog.slideAge = 0;
    dog.slideRecover = 0;
    dog.stuckTime = 0;
    dog.slideFails++;
    if (dog.slideFails >= SLIDE_FAILS) {
      // This course cannot be walked from here (target inside a block, or a
      // gap too narrow for the dog): pause instead of pacing forever.
      dog.slide = null;
      dog.blockedHold = BLOCKED_HOLD;
      dog.blockedU = dog.wantU || dog.blockedU;
      dog.slideFails = 0;
    }
  }
}

export function stepDog(dog, world, params, dt, input = {}) {
  // One-frame event flag: reset first so it stays readable by the caller.
  dog.barkJustFired = false;
  if (input.bark) tryBark(dog);

  // Resolve the desired velocity; record its direction for the watchdog.
  const maxSpeed = params.speedDog;
  let desired = desiredVelocity(dog, params, input);
  const want = Math.hypot(desired.x, desired.y);
  const ux = want > 1 ? desired.x / want : 0;
  const uy = want > 1 ? desired.y / want : 0;
  if (want > 1) dog.wantU = { x: ux, y: uy };

  // A redirect cancels the unreachable-course pause immediately.
  if (dog.blockedHold > 0 && ux * dog.blockedU.x + uy * dog.blockedU.y < 0.85) {
    dog.blockedHold = 0;
  }

  // Watchdog sidestep wins; otherwise avoidance bends the course before contact,
  // and while cooling down the dog simply stands (its course was unreachable).
  desired = resolveCourse(dog, world, desired, params);

  // Exponential velocity smoothing (responsive but not instant).
  const k = 1 - Math.exp(-params.dogResponse * dt);
  dog.mudFactor = terrainFactor(world, dog.x, dog.y);
  dog.vx += (desired.x * dog.mudFactor - dog.vx) * k;
  dog.vy += (desired.y * dog.mudFactor - dog.vy) * k;

  const startX = dog.x;
  const startY = dog.y;
  dog.x += dog.vx * dt;
  dog.y += dog.vy * dt;
  turnHeading(dog, params, dt);
  resolveConstraints(world, dog, params.rDog);

  // Watchdog: detect grinding against the constraints and escape along a
  // sidestep when it persists (ratios of one step's worth of movement).
  updateStuck(dog, world, params, dt, moveSense(dog, params, dt, startX, startY));

  // Bark timers.
  if (dog.barkBoost > 0) dog.barkBoost = Math.max(0, dog.barkBoost - dt / params.barkDecay);
  if (dog.cooldown > 0) dog.cooldown = Math.max(0, dog.cooldown - dt);

  // Ground-contact effects use the slowed speed too, otherwise mud suppresses
  // its own splashes by keeping the dog below the grass-dust threshold.
  dog.dustTimer -= dt;
  if (dog.speed > maxSpeed * dog.mudFactor * 0.55 && dog.dustTimer <= 0) dog.dustTimer = 0.06;
  return dog;
}

/** Which course the dog follows this step: slide, stand-off or avoidance. */
function resolveCourse(dog, world, desired, params) {
  if (dog.slide) return { x: dog.slide.x * params.speedDog, y: dog.slide.y * params.speedDog };
  if (dog.blockedHold > 0) return { x: 0, y: 0 };
  return steerAround(world, dog, desired, params);
}

/** Heading follows velocity, with a small turn limit. */
function turnHeading(dog, params, dt) {
  dog.speed = Math.hypot(dog.vx, dog.vy);
  if (dog.speed > 4) {
    const wantHeading = Math.atan2(dog.vy, dog.vx);
    dog.h += clamp(angleDelta(wantHeading, dog.h), -params.maxTurnRate * dt, params.maxTurnRate * dt);
  }
}

/** Movement ratios of this step, relative to one step at the current speed. */
function moveSense(dog, params, dt, startX, startY) {
  const expected = dog.speed * dt;
  const actual = Math.hypot(dog.x - startX, dog.y - startY);
  const u = dog.wantU || { x: 0, y: 0 };
  return {
    trying: dog.speed > params.speedDog * 0.45,
    moved: actual / Math.max(expected, 1e-6),
    progress: expected > 1e-6 ? ((dog.x - startX) * u.x + (dog.y - startY) * u.y) / expected : 1,
  };
}

/** Screenshot/debug helper: distance from the dog to the flock barycenter. */
export function dogToFlockCentre(dog, sheep) {
  if (!sheep.length) return Infinity;
  let x = 0;
  let y = 0;
  for (const s of sheep) {
    x += s.x;
    y += s.y;
  }
  x /= sheep.length;
  y /= sheep.length;
  return Math.sqrt(dist2(dog.x, dog.y, x, y));
}
