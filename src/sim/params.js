// Tuning constants for the flock model.
// Values follow the notation of Loboda & Plestenjak (2025) / Jadhav et al. (2024);
// see PLAN.md §1 and §4 for the mapping and the documented gameplay extensions.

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
  wLong: 0.55, // long-range attraction beyond `longRange` (deviation)
  longRange: 105, // distance beyond which the long-range pull starts
  edgeMargin: 95, // wall-avoidance band in world units
  wWall: 2.2, // wall-avoidance weight
  fenceFunnel: 16, // extra radius where the gate-funnel tangent kicks in
  pressure: 0.55, // positional overlap resolution strength

  // --- kinematics ---
  speedSheep: 78,
  speedSheepPanic: 132,
  rSheep: 13,
  speedDog: 238,
  rDog: 17,
  dogResponse: 11, // velocity smoothing rate (1/s)
  dogArrive: 46, // arrival slowdown radius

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

/** Merge level overrides over the defaults, keeping all keys present. */
export function makeParams(overrides = {}) {
  return { ...DEFAULTS, ...overrides };
}
