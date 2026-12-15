// Flock metrics from the paper (PLAN.md §1):
//   C(t) = (1/N) Σ |r_i - r_B|        cohesion (mean distance to barycenter)
//   P(t) = |(1/N) Σ unit(v_i)|        polarization (0..1)
// plus elongation (minor/major axis of the flock cloud) and pen counting.

import { inPen } from './world.js';

export function computeMetrics(sheep, pen) {
  const n = sheep.length;
  if (n === 0) {
    return { cohesion: 0, polarization: 0, elongation: 1, inPen: 0, barycentre: { x: 0, y: 0 } };
  }
  let bx = 0;
  let by = 0;
  for (const s of sheep) {
    bx += s.x;
    by += s.y;
  }
  bx /= n;
  by /= n;

  let cohesion = 0;
  let px = 0;
  let py = 0;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  let penned = 0;
  for (const s of sheep) {
    const dx = s.x - bx;
    const dy = s.y - by;
    cohesion += Math.hypot(dx, dy);
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
    const sp = Math.hypot(s.vx, s.vy);
    if (sp > 0.0001) {
      px += s.vx / sp;
      py += s.vy / sp;
    }
    if (pen && inPen(pen, s.x, s.y)) penned++;
  }
  cohesion /= n;
  const polarization = Math.hypot(px / n, py / n);

  // Principal axes of the cloud -> elongation (minor / major).
  const trace = sxx + syy;
  const det = sxx * syy - sxy * sxy;
  const disc = Math.sqrt(Math.max(0, (trace * trace) / 4 - det));
  const l1 = trace / 2 + disc;
  const l2 = Math.max(1e-6, trace / 2 - disc);
  const elongation = Math.sqrt(l2 / l1);

  return {
    cohesion,
    polarization,
    elongation,
    inPen: penned,
    barycentre: { x: bx, y: by },
  };
}
