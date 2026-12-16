// The herding dog: kinematics, target seeking, bark + recharge.
// Pure simulation; the input shape is {dir?: {x,y}, target?: {x,y}, bark?: bool}.

import { angleDelta, clamp, dist2 } from '../core/vec2.js';
import { clampToBounds, resolveFence, resolveObstacles, resolvePenForDog, terrainFactor } from './world.js';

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

export function stepDog(dog, world, params, dt, input = {}) {
  // One-frame event flag: reset first so it stays readable by the caller.
  dog.barkJustFired = false;
  if (input.bark) tryBark(dog);

  // Resolve the desired velocity.
  const maxSpeed = params.speedDog;
  const { x: desiredX, y: desiredY } = desiredVelocity(dog, params, input);

  // Exponential velocity smoothing (responsive but not instant).
  const k = 1 - Math.exp(-params.dogResponse * dt);
  dog.mudFactor = terrainFactor(world, dog.x, dog.y);
  dog.vx += (desiredX * dog.mudFactor - dog.vx) * k;
  dog.vy += (desiredY * dog.mudFactor - dog.vy) * k;

  dog.x += dog.vx * dt;
  dog.y += dog.vy * dt;

  // Heading follows velocity, with a small turn limit.
  const speed = Math.hypot(dog.vx, dog.vy);
  dog.speed = speed;
  if (speed > 4) {
    const want = Math.atan2(dog.vy, dog.vx);
    dog.h += clamp(angleDelta(want, dog.h), -params.maxTurnRate * dt, params.maxTurnRate * dt);
  }

  // Collision: rocks/trees/fence/bounds; the pen itself is a no-dog zone.
  resolveObstacles(world, dog, params.rDog);
  resolveFence(world, dog, params.rDog);
  resolvePenForDog(world, dog, params.rDog);
  clampToBounds(world, dog, params.rDog);

  // Bark timers.
  if (dog.barkBoost > 0) dog.barkBoost = Math.max(0, dog.barkBoost - dt / params.barkDecay);
  if (dog.cooldown > 0) dog.cooldown = Math.max(0, dog.cooldown - dt);

  // Ground-contact effects use the slowed speed too, otherwise mud suppresses
  // its own splashes by keeping the dog below the grass-dust threshold.
  dog.dustTimer -= dt;
  if (speed > maxSpeed * dog.mudFactor * 0.55 && dog.dustTimer <= 0) dog.dustTimer = 0.06;
  return dog;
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
