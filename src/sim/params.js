// Tuning constants for the flock model.
// Values follow the notation of Loboda & Plestenjak (2025) / Jadhav et al. (2024);
// see PLAN.md §1 and §4 for the mapping and the documented gameplay extensions.

import { clamp } from '../core/vec2.js';

export const DEFAULTS = {
  // --- sheep boids (paper) ---
  perception: 145, // radius used to gather candidate neighbours
  k: 7, // nearest neighbours considered
  nAtt: 3, // how many of the k nearest attract
  wAtt: 1.0,
  nAli: 2, // how many of the attracting ones align
  wAli: 0.6,
  dRep: 34, // personal space (repulsion radius)
  wRep: 0.95,
  alpha: 0.55, // heading inertia (previous heading weight)
  noise: 0.12, // epsilon
  maxTurnRate: 9.0, // rad/s, smooths heading integration

  // --- dog fear (paper R_Dog) ---
  fearRadius: 95,
  wDog: 1.35,
  barkRadiusMul: 2.6,
  barkWeightMul: 1.8,
  barkDecay: 0.9, // seconds for the bark boost to fade
  barkCooldown: 2.4, // seconds to recharge (per level)

  // --- liquid / panic extensions ---
  panicGain: 2.6,
  panicDecay: 0.85,
  panicSpread: 1.7,
  panicSpeed: 0.75, // speed multiplier added at panic = 1
  panicNoise: 0.9, // extra noise at panic = 1
  panicCohesionLoss: 0.45, // attraction weight lost at panic = 1
  calmSpeed: 0.3, // speed factor when no dog pressure (grazing amble)
  calmWander: 1.8, // extra noise when calm (milling / grazing)
  cohesion: 0.85, // 0..1; derives social attraction and regrouping range
  wLong: 0.55, // long-range attraction beyond `longRange` (deviation)
  longRange: 105, // distance beyond which the long-range pull starts
  edgeMargin: 95, // wall-avoidance band in world units
  wWall: 2.2, // wall-avoidance weight
  fenceFunnel: 16, // extra radius where the gate-funnel tangent kicks in
  wObst: 1.1, // sheep obstacle-avoidance weight (tuned: pre-steer around rocks)
  obstBand: 34, // sheep steer this far off a rock surface before contact
  penAttraction: 1.6, // local invitation through an open gate; no global self-penning
  penAttractRadius: 150,
  penEntryPanic: 0.04, // recent dog pressure required; calm flocks never self-pen
  penEntryDepth: 36, // target just inside the gate, beyond the collision inset
  penEntryGrace: 1.2, // seconds the gate stays open for a sheep already crossing
  pressure: 0.55, // positional overlap resolution strength

  // --- kinematics ---
  speedSheep: 78,
  speedSheepPanic: 132,
  rSheep: 13,
  speedDog: 238,
  rDog: 17,
  dogResponse: 11, // velocity smoothing rate (1/s)
  dogArrive: 46, // arrival slowdown radius
  dogAvoidAhead: 120, // dog steer band beyond contact clearance (tuned)
  dogAvoidWeight: 1.35, // how hard avoidance bends the dog's course
  dogStuckTime: 0.5, // seconds of grinding before the dog slides along a block

  // --- pen settling ---
  penSpeed: 0.55, // calm-amble factor while walking to a rest slot
  penArrive: 48, // easing distance in world units; avoids overshooting a slot
  penRestRadius: 4.5, // capture before neighbours' pressure can cause sliding
  penSettleTime: 4, // stop near a clear spot instead of deadlocking behind resters
  penGateClearance: 65, // five sheep radii; resters may never plug the gateway
  penSpacing: 27, // just above the 26.65-unit pairwise pressure diameter

  // --- level rules ---
  holdTime: 1.2,
  sheepStartRadius: 110,
};

/** Merge level overrides and derive the configurable cohesion forces. */
export function makeParams(overrides = {}) {
  const raw = overrides.cohesion === undefined ? DEFAULTS.cohesion : overrides.cohesion;
  const cohesion = clamp(Number.isFinite(raw) ? raw : DEFAULTS.cohesion, 0, 1);
  const params = { ...DEFAULTS, ...overrides, cohesion };
  // Cohesion scales both nearby social attraction and long-range regrouping.
  // Explicit force overrides remain available to focused physics regressions.
  if (overrides.wAtt === undefined) params.wAtt = DEFAULTS.wAtt * (0.65 + 0.85 * cohesion);
  if (overrides.wLong === undefined) params.wLong = DEFAULTS.wLong * (0.35 + 1.65 * cohesion);
  if (overrides.longRange === undefined) params.longRange = DEFAULTS.longRange * (1.3 - 0.6 * cohesion);
  return params;
}
