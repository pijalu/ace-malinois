# ACE: Malinois — Implementation Plan

HTML5 2.5D sheep-herding game. You control a Belgian Malinois herding dog; a flock of
sheep simulated with a boids-family model (see *Model* below) must be driven into a pen.
Sheep fear the dog; a **bark** temporarily enlarges the fear radius and must recharge.

---

## 1. Reference model (validated against source, not memory)

Source: Loboda & Plestenjak, *Simulation of the collective behaviour of flocking sheep to
a herding dog* (BM-CB FRIteza 2025/26, Group A), which re-implements Jadhav et al. (2024),
*Collective responses of flocking sheep (Ovis aries) to a herding dog (border collie)*,
Commun. Biol. 7:1543. PDF text extracted locally (`/tmp/research/sheep.txt`).

**Sheep heading update** (their notation):

```
U_i^{n+1} = α·e(φ_i^n) + S_i,social + R_i,Dog + ε·N_i^n
r_i^{n+1} = r_i^n + l·e(φ_i^{n+1})
```

**Social term** uses only `k` nearest neighbours, and only a random subset of them:

```
S_Att = (wAtt / nAtt) · Σ_{nAtt random of k nearest} unit(r_j - r_i)
S_Ali = (wAli / nAli) · Σ_{nAli random of those nAtt}      e_j
S_Rep = -(wRep / nRep) · Σ_{all j with |r_j - r_i| < dRep}  unit(r_j - r_i)
```

**Dog repulsion** (fear radius `R_D`):

```
R_Dog = -wDog · unit(r_Dog - r_i)      when |r_Dog - r_i| < R_D
```

**Dog drive point** (herding heuristic — used for the level-solvability test and for an
optional "hint"/assist marker):

```
Pdrive = r_B - ldrive · unit(r_T - r_B)        (flock barycenter r_B, target r_T)
       = r_i* - ldrive · unit(r_B - r_i*)      if |r_i* - r_B| > lsep (stray recovery)
```

**Flock metrics** (rendered in the dev HUD, and asserted in tests):

```
C(t) = (1/N) Σ d(r_i, r_B)            cohesion
P(t) = |(1/N) Σ unit(v_i)|            polarization  (0..1)
```

**Gameplay extensions (documented deviations):**

1. `R_D` and `wDog` are modulated by a **bark** (radius ×2.6, weight ×1.8, decaying over
   0.9 s) with a per-level cooldown (`barkCooldown`) — the "fear area can be extended with
   a bark" requirement.
2. **Panic field** `p_i ∈ [0,1]` per sheep: rises inside the fear radius, spreads to
   neighbours within `2·dRep`, decays. Panic raises speed, raises noise, and lowers
   attraction weight → the flock behaves like an agitated liquid (splits, flows around
   obstacles) instead of a rigid blob. This is the "particle liquid" requirement.
3. **Soft-body pressure**: overlap resolution at `d < 2r` (positional push, capped) gives
   incompressibility — sheep cannot stack.
4. **Terrain**: mud regions scale speed (viscosity); wind adds a constant + gust force.
5. **Fences**: pen walls are hard barriers for sheep *and* dog, with a gate gap; penned
   sheep are calmed (low noise, speed cap) and settle toward the pen centre (`wPen`);
   penned sheep interact only with penned sheep and are immune to the dog.
6. **Always-on long-range attraction** (`wLong` beyond `longRange`): the flock
   re-consolidates after a scatter instead of drifting apart; suppressed by panic. When
   only one free sheep remains it is pulled directly to the gate.
7. **Boundary handling**: `edgeMargin`/`wWall` wall avoidance inside the world bounds; the
   gate-side fence segments apply a **funnel** tangent (`fenceFunnel` band, oriented
   toward the gate) so a straggler slides along the fence to the gap instead of pinning.
8. **Calm grazing**: without dog pressure sheep amble at `calmSpeed` with extra milling
   noise (`calmWander`); the dog is barred from entering the pen (`resolvePenForDog`).

## 2. Stack & constraints

* No build step, no bundler, no runtime dependency. ES modules + Canvas 2D.
* Pure simulation layer (`src/sim/**`) imports nothing from the DOM → runs in Node for
  headless tests.
* 2.5D renderer: oblique/perspective projection of a flat world plane
  (`sy` squashed by `PITCH`, mild perspective `1/(1-dz·K)`), ground drawn as perspective
  bands of **seamless non-mirrored** generated terrain tiles, entities drawn as **upright
  animated billboards** whose bottom-centre (the feet) stands on the projected ground
  point, soft ground shadows, height/depth sort, scattered meadow decor.
* Assets from `generate_image` → `tools/process_sprites.py` (chroma key, 6-frame strip
  slicing + feet-baseline normalisation, seamless tile blend).
* Input: pointer events (click/tap to move, drag to steer), keyboard (WASD/arrows, Space,
  R/P/M/Esc), touch bark button, pinch/wheel zoom. Camera follows dog.

## 3. File layout

```
index.html
css/style.css
src/core/vec2.js        vector helpers, clamp, lerp, smoothstep
src/sim/params.js       tuning constants + derived per-level params
src/sim/spatial.js      uniform grid (k-nearest / radius queries)
src/sim/world.js        bounds, obstacles, mud regions, pen rect + fence segments, wind
src/sim/sheep.js        sheep state factory (pos, heading, panic, penned)
src/sim/flock.js        the model above, one fixed step
src/sim/dog.js          dog kinematics, target seeking, bark + cooldown
src/sim/metrics.js      cohesion / polarization / elongation / inPen count
src/sim/levels.js       5 levels (flock size, layout, obstacles, pen, timer, bark cd)
src/sim/game.js         Game aggregate: fixed-step update, win/lose, level flow (headless)
src/render/sprites.js   asset loading + registry
src/render/camera.js    projection, follow, zoom, world<->screen
src/render/renderer.js  terrain bands, pen, fences, shadows, entities, particles
src/ui/input.js         pointer/touch/keyboard/wheel + bark button
src/ui/hud.js           DOM HUD: level, counter, timer, bark meter, metrics, overlays
src/ui/audio.js         WebAudio synth (bark, sheep bleat, win chime) — no audio assets
src/main.js             bootstrap, fixed-step loop, glue
tests/sim.test.mjs      headless sim + level-solvability assertions
tests/render.test.mjs   browser smoke test via agent-browser + screenshots
tools/process_sprites.py
assets/raw/*            generated art
assets/sprites/*        web-ready sprites + terrain tiles
screenshots/            validation screenshots
```

## 4. Model parameters (tuned, then locked by tests)

| param | value | meaning |
|---|---|---|
| `perception` | 145 | neighbour query radius |
| `k` | 7 | nearest neighbours considered |
| `nAtt` / `wAtt` | 3 / 1.0 | attraction count / weight |
| `nAli` / `wAli` | 2 / 0.6 | alignment count / weight |
| `dRep` / `wRep` | 34 / 0.95 | personal space radius / weight |
| `α` | 0.55 | heading inertia (previous heading) |
| `ε` | 0.12 | additive noise |
| `fearRadius` `R_D` | 95 (88 on Storm) | base fear radius |
| `wDog` | 1.35 | dog repulsion weight |
| `barkRadiusMul` / `barkWeightMul` | 2.6 / 1.8 | bark boost |
| `barkDecay` | 0.9 s | how long the bark boost fades |
| `barkCooldown` | 2.2–3.0 s (per level) | recharge |
| `speedSheep` → `speedSheepPanic` | 78 → 132 u/s | calm amble → panic run |
| `calmSpeed` / `calmWander` | 0.3 / 1.8 | grazing factor / calm milling noise |
| `panicGain` / `panicDecay` / `panicSpread` | 2.6 / 0.85 / 1.7 | liquid fear waves |
| `panicSpeed` / `panicNoise` / `panicCohesionLoss` | 0.75 / 0.9 / 0.45 | panic effects |
| `wLong` / `longRange` | 0.55 / 105 | always-on flock re-consolidation pull |
| `edgeMargin` / `wWall` | 95 / 2.2 | world-edge avoidance band / weight |
| `fenceFunnel` | 16 | gate-seeking tangent band around the pen fence |
| `pressure` | 0.55 | positional overlap resolution (incompressibility) |
| `speedDog` / `dogResponse` / `dogArrive` | 238 / 11 / 46 | dog kinematics |
| `rSheep` / `rDog` | 13 / 17 | collision radii |
| `wPen` | 0.7 | pen-centre settling pull for penned sheep |
| `holdTime` | 1.2 s | time the required count must stay in the pen |

## 5. Levels

| # | name | sheep | required | time | twist |
|---|---|---|---|---|---|
| 1 | First Drive | 14 | 100% | 90 s | open field, wide gate |
| 2 | Narrow Gate | 24 | 90% | 150 s | 6 rock/tree obstacles squeeze the lane |
| 3 | The Creek | 34 | 90% | 180 s | mud band (viscosity) crosses the drive line |
| 4 | Scatter | 44 | 92% | 280 s | 9 obstacles, densest field |
| 5 | Storm | 56 | 95% | 200 s | wind + gusts, small pen, smaller fear radius |

Levels unlock sequentially; selection screen shows lock state; progress persisted in
`localStorage` (`ace.malinois.progress.v1`).

Solvability (seeded auto-dog, `tests/sim.test.mjs`): every level is winnable on seeds
1 / 7 / 99 / 555 / 2024 / 31337; worst observed times 20 s / 87 s / 79 s / 176 s / 38 s
against limits 90 / 150 / 180 / 280 / 200.

## 6. Win / lose flow

* Win: `inPen >= required` continuously for `holdTime` → overlay, unlock next, stars by
  remaining time.
* Lose: timer reaches 0 → overlay with retry.

## 7. Asset pipeline

`generate_image` (openai-codex/gpt-6-luna) → `tools/process_sprites.py`
(`/tmp/venv-img/bin/python tools/process_sprites.py`):

* **Perspective-correct art**: every sprite is drawn from a slightly elevated 3/4 view
  matching the 2.5D camera (no top-down art), so it can be drawn upright as a billboard.
  The dog (Ace) is a **Belgian Malinois** (short fawn-tan coat, black mask, black erect
  ears, black-tipped tail — no German Shepherd saddle), generated against a real breed
  photo as the reference image.
* **Animation**: dog and sheep are **6-frame** horizontal strips (run cycle / walk cycle)
  in three views — front (moving toward the camera), back (moving away) and **side** (pure
  horizontal travel, profile facing right, mirrored for leftward). The pipeline slices a
  sheet into exactly 6 frames by alpha column clusters (and fails loudly if the count is
  wrong), normalises all frames into one cell with the feet on a shared baseline, and
  writes a uniform strip. The old 4-drawing sheets had large pose deltas between frames
  (legs swinging across big angles) and the renderer snapped the phase back to frame 0
  whenever a sheep slowed — together with unstabilised view/mirror switching that was the
  flicker this replaces. Motion smoothness in the renderer:
  * the gait phase is continuous and never snapped back to frame 0; the gait rate is
    exponentially eased from the entity's speed, so speed dips slow the cycle instead of
    jumping it (standing entities ease onto the nearest whole frame);
  * frames are stepped cleanly (one drawing per interval) and the body gets a
    gait-synced vertical bob — an alpha cross-dissolve between two independently drawn
    poses double-exposed the silhouette (ghosting) instead of smoothing it, so it was
    dropped; the smoothness comes from the coherent 6-frame cycle + eased rate;
  * the view is chosen per sector (`viewOf`: heading 0/+x → side, +y → front, −y → back,
    diagonals → front/back) with **hysteresis** (`VIEW_MARGIN` out of the boundary before
    it switches — the switch itself is immediate, since dissolving two differently drawn
    views double-exposed the silhouette); the mirror flag has its own hysteresis
    (`FLIP_MARGIN`) so a jittery boids heading cannot strobe the sprite.
  The sheep have three coat variants (cream, grey, toffee-brown) plus every 7th sheep
  rendered as a smaller lamb; grey and brown are per-channel graded copies of the cream
  strips (`tint_frames`) so all coats share one geometry and animation.
* **Prop variants**: three rock silhouettes, two tree sizes (tree / bush); ground decor
  (grass tufts, daisies, dandelions, pebbles) is scattered deterministically per world by
  the renderer (render-only, never touches the sim).
* **Terrain tiles (non-mirrored seamless)**: the raw art is rolled by half in both axes and
  cross-faded with the original through a separable window that is 0 at the tile border
  and 1 from ~24 % inward (`make_seamless`). The original border seam is therefore never
  drawn (weight 0 there) and the rolled copy's seam cross sits where weight is 1, so the
  tile repeats with no visible seam and **no mirror symmetry** (asserted in the render
  test). `grass.jpg`, `pen.jpg` and `mud.jpg` (pen tile colour-graded) are 512².

## 8. Validation

1. `node tests/sim.test.mjs` (headless, deterministic seeded RNG, 13 checks)
   * stability: no NaN/Inf, all sheep in bounds, 30 s sim
   * fear response: dog in range → radial separation grows; outside range → no effect
   * bark: displacement with bark > displacement without bark; cooldown blocks re-bark
   * flock metrics: cohesive + polarised during a drive (C small, P > 0.6)
   * no stacking (positional pressure)
   * fence/gate: sheep cannot cross pen fence except through the gate
   * level solvability: seeded auto-dog (`computeAutoInput`, paper `Pdrive`) wins all 5
     levels within their time limit
   * idle checks: idle dog times out, idle flock never self-pens on any level
   * pen hold time, required-fraction rule
2. `node tests/render.test.mjs` (static server on an ephemeral port + `agent-browser`
   in a dedicated session, 16 checks; exits 0/1)
   * boots with zero page errors; title screen; every asset in the manifest has pixels
   * flock drifts; a real pointer tap sets a steering target and the dog closes on it
   * animation advances for the moving dog; every animation strip holds 6 separate frame
     clusters (alpha column runs) — guards against merged frames; view/mirror choice per
     heading including the pure-horizontal side view; view hysteresis (a heading
     wobbling across a sector boundary causes 0 view switches); coat variants selectable
   * `#bark-btn` click fires a bark, starts the cooldown, widens the fear radius then decays
   * terrain tiles: wrap seam ≤ interior variation (no seam) and `mirror` diff > 4
     (not mirror-repeated)
   * level switch loads the next world; autopilot wins level 1 (pen screenshot)
   * mobile 390×844 portrait: no overflow, canvas fills screen, bark button reachable;
     landscape 844×390
   * writes `screenshots/00-title.png`, `01-desktop.png`, `02-pen.png`, `03-mobile.png`,
     `04-mobile-land.png`
3. Manual visual review of screenshots (`read` with image) before sign-off.

## 9. Milestones

1. assets + pipeline ✅
2. pure sim + headless tests green ✅ (13/13)
3. renderer + camera, static screenshot review ✅
4. input + HUD + level flow + audio, browser test green ✅ (15/15)
5. mobile viewport pass, tuning, final screenshots ✅
6. perspective-correct animated billboards + variants + non-mirrored seamless tiles ✅
7. Malinois dog art, 6-frame strips, side-profile view, flicker-free animation
   (crossfade + eased gait + view hysteresis) ✅
