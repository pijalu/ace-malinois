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
   sheep are immune to the dog and walk calmly toward separate rest slots. They stop in a
   clear local spot after settling, never inside the gate-clearance lane, and arriving
   sheep can wake/jostle a rester so the gateway cannot deadlock. Actual post-collision
   translation (`moveSpeed`) drives pose selection, so lying art is stationary.
6. **Always-on long-range attraction** (`wLong` beyond `longRange`): the flock
   re-consolidates after a scatter instead of drifting apart; suppressed by panic. When
   only one free sheep remains it is pulled directly to the gate.
7. **Boundary handling**: `edgeMargin`/`wWall` wall avoidance inside the world bounds; the
   gate-side fence segments apply a **funnel** tangent (`fenceFunnel` band, oriented
   toward the gate) so a straggler slides along the fence to the gap instead of pinning.
8. **Calm grazing**: without dog pressure sheep amble at `calmSpeed` with extra milling
   noise (`calmWander`); the dog is barred from entering the pen (`resolvePenForDog`).
9. **Configurable cohesion**: `cohesion` in [0,1] derives local attraction, long-range
   regrouping strength and regrouping range. Campaign levels reduce it as flock size
   rises; Free Roam exposes it directly.
10. **Local gate invitation**: recently panicked sheep within `penAttractRadius` of an
   open gate aim just inside it. The panic threshold and short range prevent an
   untouched idle flock from completing a level on its own.
11. **Pressure-gated entry**: the gate itself only admits sheep under dog pressure
   (`penEntryPanic`, with `penEntryGrace` as a short memory after the panic decays);
   the funnel tangent steers only pressured sheep. A calm flock brushing the fence
   is no longer walked to the opening and self-penned (measured on Long Meadow).
12. **Obstacle steering**: the dog's course bends around obstacles, fence and bounds
   before contact (`dogAvoidAhead`/`dogAvoidWeight`), and a stuck watchdog
   (`dogStuckTime`) slides it along the nearest block's tangent when push-outs still
   eat the movement — flipping sides when a slide stays blocked and pausing after
   repeated failures on an unreachable course. Sheep pre-steer around obstacles
   (`wObst`/`obstBand`) so a driven flock flows around rocks instead of grinding
   against them while the dog pushes from the far side.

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
src/sim/levels.js       7 levels (flock size, cohesion, layout, pen, timer, bark cd)
src/sim/modes.js        normalized Free Roam / Zen configuration + open level factory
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
| `nAtt` / `wAtt` | 3 / 1.0 base | attraction count / base weight |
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
| `cohesion` | 0.85 default; 1.0 → 0.4 campaign | configurable social cohesion |
| derived attraction | `wAtt × (0.65 + 0.85c)` | nearby social pull |
| `wLong` / `longRange` | 0.55 / 105 base | base long-range regrouping pull / range |
| derived regrouping | `wLong × (0.35 + 1.65c)` / `longRange × (1.3 − 0.6c)` | cohesion-scaled pull / range |
| `penAttraction` / `penAttractRadius` | 1.6 / 150 | local open-gate invitation / radius |
| `penEntryPanic` / `penEntryDepth` | 0.04 / 36 | recent-pressure threshold / inside-gate target |
| `edgeMargin` / `wWall` | 95 / 2.2 | world-edge avoidance band / weight |
| `wObst` / `obstBand` | 1.1 / 34 | sheep obstacle pre-steer weight / band off the surface |
| `fenceFunnel` | 16 | gate-seeking tangent band around the pen fence |
| `pressure` | 0.55 | positional overlap resolution (incompressibility) |
| `speedDog` / `dogResponse` / `dogArrive` | 238 / 11 / 46 | dog kinematics |
| `dogAvoidAhead` / `dogAvoidWeight` | 120 / 1.35 | dog steer band beyond clearance / course-bend strength |
| `dogStuckTime` | 0.5 s | grinding before the watchdog slide starts |
| `rSheep` / `rDog` | 13 / 17 | collision radii |
| `penSpeed` / `penArrive` | 0.55 / 48 | calm pen-walk factor / arrival easing distance |
| `penRestRadius` / `penSettleTime` | 4.5 / 4 s | rest capture / bounded settling time |
| `penGateClearance` / `penSpacing` | 65 / 27 | open gate lane / pressure-safe slot spacing |
| `holdTime` | 1.2 s | time the required count must stay in the pen |

## 5. Levels

| # | name | sheep / cohesion | required | time | twist |
|---|---|---|---|---|---|
| 1 | First Drive | 8 / 1.0 | 100% | 120 s | close flock, open field, widest gate |
| 2 | Narrow Gate | 14 / 0.9 | 90% | 180 s | 6 rock/tree obstacles squeeze the lane |
| 3 | The Creek | 20 / 0.8 | 90% | 220 s | mud band (viscosity) crosses the drive line |
| 4 | Scatter | 28 / 0.7 | 92% | 300 s | 3 groups and 9 obstacles |
| 5 | Storm | 36 / 0.6 | 95% | 250 s | wind + gusts, smaller fear radius |
| 6 | Long Meadow | 44 / 0.5 | 92% | 320 s | 2 groups, longer drive, mud |
| 7 | Grand Drive | 52 / 0.4 | 95% | 360 s | largest authored flock, mud + wind |

Levels unlock sequentially; selection screen shows lock state; progress persisted in
`localStorage` (`ace.malinois.progress.v1`).

Solvability (seeded auto-dog, `tests/sim.test.mjs`): all seven levels win on seeds
2024 and 7. Current worst observed times are 9.3 / 18.2 / 17.3 / 24.9 / 26.0 /
35.3 / 29.4 seconds against limits 120 / 180 / 220 / 300 / 250 / 320 / 360.

## 6. Win / lose flow

* Win: `inPen >= required` continuously for `holdTime` → overlay, unlock next, stars by
  remaining time.
* Lose: a finite timer reaches 0 → overlay with retry. A zero-duration custom mode is
  timeless (`timeLeft = null`), never an immediate loss. Zen is always timeless.
* Custom-mode completion does not change campaign unlocks or best-time records.

## 7. Asset pipeline

`generate_image` (openai-codex/gpt-6-luna) → `tools/process_sprites.py`
(`/tmp/venv-img/bin/python tools/process_sprites.py`):

* **Perspective-correct art**: every sprite is drawn from a slightly elevated 3/4 view
  matching the 2.5D camera (no top-down art), so it can be drawn upright as a billboard.
  The dog (Ace) is a **Belgian Malinois** (short fawn-tan coat, black mask, black erect
  ears, black-tipped tail — no German Shepherd saddle), generated against a real breed
  photo as the reference image.
* **Animation**: dog and sheep are **6-frame** horizontal strips (run cycle / walk cycle)
  in five views — front, back, side and front/back three-quarter; the four leftward
  sectors reuse the side/three-quarter drawings mirrored. The pipeline slices a
  sheet into exactly 6 frames by alpha column clusters (and fails loudly if the count is
  wrong), normalises all frames into one cell with a shared ground baseline, and
  writes a uniform strip. Idle poses share a foot baseline; run poses preserve the source
  sheet's airborne vertical offsets (flattening them caused a measured 48px head bounce).
  The regenerated Malinois keeps one head/torso scale through each gait: frames 4–6
  exchange the near/far shaded leads of frames 1–3, rear support swaps left/right, and
  the gathered frames retain low airborne paw clearance. Idle cell heights are
  calibrated by the skeleton audit (`tools/measure_pose_skeleton.py`, the same
  arithmetic as the browser check): the skull (the upright head+neck block
  for the standing-family poses; for the curled sleeps and the head-down sniff
  the skull length — ear tips to chin / nose — against the run sheet's head
  alone, ±10%) and the ribcage (largest disc inscribed in the silhouette,
  ±15% of run for the upright poses, of stand for the sniff) keep one animal
  across poses, and the curled sleeps must fit in 80% of the standing dog's
  body span. Sitting, lying and sleeping are therefore lower through anatomy
  rather than by shrinking the dog. The sniff, sleep and sleep2 sheets are
  reference edits (`generate_image` with the stand sheet / the previous sleep
  sheet and the anatomy board as inputs) rather than free generations: free
  sniff generations came back with a +27-42% torso, and a programmatically
  composed sniff (head disc on a synthetic neck) read as a detached head.
  The old 4-drawing sheets had large pose deltas between frames
  (legs swinging across big angles) and the renderer snapped the phase back to frame 0
  whenever a sheep slowed — together with unstabilised view/mirror switching that was the
  flicker this replaces. Motion smoothness in the renderer:
  * the gait phase is continuous and never snapped back to frame 0; the gait rate is
    exponentially eased from the entity's speed, so speed dips slow the cycle instead of
    jumping it (standing entities ease onto the nearest whole frame);
  * frames are stepped cleanly (one drawing per interval) and the body gets a
    gait-synced vertical bob — an alpha cross-dissolve between two independently drawn
    poses double-exposed the silhouette (ghosting) instead of smoothing it, so it was
    dropped; smoothness comes from the coherent 6-frame cycle + eased rate, played
    at 18 fps (dog) and 10 fps (sheep) at their reference speeds. Ambient strips
    likewise advance by `fps / frameCount`, keeping their measured cadence equal
    to the declared cadence;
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

1. `node tests/sim.test.mjs` (headless, deterministic seeded RNG, 32 checks)
   * stability: no NaN/Inf, all sheep in bounds, 30 s sim
   * fear response: dog in range → radial separation grows; outside range → no effect
   * bark: displacement with bark > displacement without bark; cooldown blocks re-bark
   * flock metrics: cohesive + polarised during a drive (C small, P > 0.6)
   * no stacking (positional pressure)
   * fence/gate: sheep cannot cross pen fence except through the gate
   * level solvability: seeded auto-dog (`computeAutoInput`, paper `Pdrive`) wins all 7
     levels within their time limit
   * configurable cohesion regroups a split flock; recent-pressure gate invitation enters
   * seven-level count/cohesion scaling; Free Roam settings and Zen's lack of timeout
   * idle checks: idle dog times out, idle flock never self-pens on any level
   * pen hold time, required-fraction rule
2. `node tests/render.test.mjs` (static server on an ephemeral port + `agent-browser`
   in a dedicated session, 32 checks; exits 0/1)
   * boots with zero page errors; title screen; every asset in the manifest has pixels
   * flock drifts; a real pointer tap sets a steering target and the dog closes on it
   * animation advances for the moving dog; every animation strip holds 6 separate frame
     clusters (alpha column runs) — guards against merged frames; view/mirror choice per
     heading including the pure-horizontal side view; view hysteresis (a heading
     wobbling across a sector boundary causes 0 view switches); coat variants selectable
   * dog gait: head line ≤10px, paw travel ≥8px, upper-body area variation ≤10%,
     visible-height variation ≤25%; opposite-phase side silhouettes overlap ≥70% while
     exchanging shaded leads, rear mirrored overlap ≥80%; anatomical head scale differs
     ≤5% across idle poses and ≤10% between frames of any one pose
   * `#bark-btn` click fires a bark, starts the cooldown, widens the fear radius then decays
   * terrain tiles: wrap seam ≤ interior variation (no seam) and `mirror` diff > 4
     (not mirror-repeated)
   * level switch loads the next world; autopilot wins level 1 (pen screenshot)
   * mobile 390×844 portrait: no overflow, canvas fills screen, bark button reachable;
     landscape 844×390
   * Free Roam sliders configure count, cohesion and time; Zen shows ∞ and cannot time out
   * writes `screenshots/review/00-title.png`, `01-desktop.png`, `02-pen.png`, `03-mobile.png`,
     `04-mobile-land.png`, `08-free-roam.png`, `09-zen.png`, `10-mobile-free-roam.png`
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
8. living world: idle repertoire, 8 directions, sheep heads, ambient critters,
   seeded terrain generator, endless play (v2 — see §10)

## 10. Living world plan (v2)

### 10.0 Issue log

| # | Issue | Fix |
| --- | --- | --- |
| I-1 | Malinois only ever shows the run cycle — no waiting pose, no sitting, no
  looking around | idle pose repertoire + FSM (§10.2) |
| I-2 | Malinois has only front/back/side: a 90° sector snap, turning pops | 8 heading
  sectors from 5 mirrored sheets (§10.1) |
| I-3 | Sheep heads read as a beak/trunk blob, not a sheep face | all sheep sheets
  regenerated with a proper dark muzzle, nostrils, eyes and ears (§10.6) |
| I-4 | Sheep have no idle repertoire (no grazing, chewing, resting) | sheep FSM
  (§10.2) |
| I-5 | Nothing ambient or funny on the field | birds, mice, butterflies, quips
  (§10.3) |
| I-6 | Five hand-authored levels and then nothing | seeded terrain generator +
  endless play with `?seed=` (§10.4) |

Key quality bars: **smooth** (no popping, no ghosting, no frame jump on pose
change), **life-like** (animals do believable things when nothing happens),
**funny** (jokes in the art, the quips and the ambient critters).

### 10.1 Direction system: 8 headings, 5 mirrored sheets, hysteresis

Sector `k = round(h / (π/4)) mod 8`. Per sector: one sheet plus a mirror flag.

| k | heading | sheet | flip | reads as |
| --- | --- | --- | --- | --- |
| 0 | 0 | `side` | no | profile, running right |
| 1 | π/4 | `fq` | no | front-quarter, down-right |
| 2 | π/2 | `front` | no | head-on, toward the viewer |
| 3 | 3π/4 | `fq` | yes | front-quarter, down-left |
| 4 | π | `side` | yes | profile, running left |
| 5 | 5π/4 | `bq` | yes | back-quarter, up-left |
| 6 | 3π/2 | `back` | no | straight from behind |
| 7 | 7π/4 | `bq` | no | back-quarter, up-right |

Five sheets per pose per animal; mirroring yields the other four directions.

Smoothness rules:

* 45° sectors instead of 90° → half the snap distance per view change.
* Hysteresis: the sector only switches once the heading clears the boundary by
  `VIEW_MARGIN` (0.18 rad), so boids heading noise cannot strobe the sheet.
* The flip flag flips only past `FLIP_MARGIN` at the mirror axis, and always
  re-derives on a sector change (a mirrored sheet switching sectors is coherent).
* No cross-dissolve between views or frames — that ghosted double exposures
  (measured in v1). One clean frame per interval, hard switch with hysteresis.
* A pose change never resets the gait phase: the phase is continuous and an
  idle pose eases onto its own frame, so the silhouette never jumps.
* Poses are chosen per entity and *held* for seconds with a seeded dwell time:
  the animal commits to what it is doing, like a real one.

### 10.2 Pose repertoire (pure, seeded, headless-testable)

`src/anim/life.js` — no DOM, no canvas, `update(dt, speed, panic)` → pose name.
Deterministic per entity seed, so tests can assert the repertoire is reached.

As built (sheet inventory, see `src/render/sheets.js` for the enforced table):

* Dog: `run` (side/fq/front/bq/back, 6 frames), `stand` (side, 4), `sit`
  (side/fq/front, 4), `look`, `lie`, `sleep`, `sleep2`, `clean`, `scratch`,
  `sniff` (side, 4 each), `bark` (side, 3). Missing views fall back to the nearest
  drawn one (`resolveView`), so an idle dog seen from behind still shows its
  profile sheet mirrored, never a blank. `look` uses standing head/ear art rather
  than a duplicate sit.
  Pose heights preserve the original drawn scale, re-solved per sheet for the
  redrawn art: the pipeline normalizes each sheet's content to a 192px cell, so
  the cell heights in `src/render/sheets.js` (`heights` + `poseHeight`) keep
  every pose at the size the shared table used to draw — standing/sitting ~77
  world units tall against the sheep's ~56, run strides ~79, folded poses lower
  (alert lie 61, grooming 61), the curled sleep 35 tall / 60 wide and the
  hind-foot-up doze 40 tall / 59 wide.
* Sheep: `run` (side/fq/front/bq/back, 6), `graze` (side/fq, 4), `look` (side, 4),
  `lie` (side, 4) — each in three coats.

Dog transitions:

```
moving ──speed>16──▶ run ──speed<9 for 0.22 s──▶ stand
stand  ──1.5-3.0 s──▶ sit | sniff | look
sit    ──4-9 s────▶ look (2-4 s) | lie (6-12 s) | clean (3-6 s) | scratch (2-3 s) | stand
look   ──2-4 s────▶ sit | stand | lie
lie    ──6-12 s───▶ sleep (6-14 s) | sleep2 (4-9 s) | stand
sleep  ──dwell────▶ sleep2 (shift position) | stand
sleep2 ──dwell────▶ sleep | stand
clean  ──3-6 s────▶ sit | stand
bark event ──0.32 s──▶ bark (overrides, then returns to the previous pose)
```

Typing `ooo` in game runs a pose tour: the dog walks its whole idle repertoire
(`startShowcase` in `DogLife`, 2.4 s per pose) and hands back to the normal FSM;
any real movement cancels the tour.

Sheep transitions: `run` while speed > 31 u/s or panic > 0.12 — note that a calm
flock still ambles at ≈23 u/s in the boids model, so the threshold sits above the
amble; otherwise a per-sheep dwell drives `graze` (5-12 s, head down chewing) →
`look` (2-4 s, head up) → `lie` (8-16 s, resting) → back to `graze`. A free lying
sheep gets up when the dog comes within 1.7 × fear radius (`disturbed()`);
penned sheep are not disturbed. Lying requires `moveSpeed <= 1 u/s`, including after
collision pressure, and that constraint is applied before a transition as well as on the
current pose. Penned sheep walk clear of the gate, then rest in their local space.

### 10.3 Ambient life and jokes

As built (`src/render/ambient.js`, `src/ui/quips.js`):

* **Birds**: a flock of 6-15 crosses the field from a random edge every 6-15 s,
  drawn elevated and depth-sorted. A bark inside the shockwave gives them an
  upward burst (`elevSpeed`) and a speed boost; they leave the map and the next
  flock follows on the timer.
* **Mice**: four residents scurry in short darts near a home point, dive for the
  hole when the dog comes within 78 units, and pop back out 2-5 s later.
* **Butterflies**: twelve staggered residents enter from outside an edge over
  four seconds, roam on Lissajous paths for 12-20 seconds, then leave over four
  seconds and respawn offscreen. Smoothstep blends meet the orbit with continuous
  position at every stage boundary; facing follows travel, and wing cadence comes
  from the flap sheet's declared fps. Purely visual.
* **Quips**: `src/ui/quips.js` holds four pools (`idle`, `bark`, `ambient`,
  `progress`) with per-kind cooldowns (14-26 s). The hint line is a single
  channel: a quip owns it for its TTL (`state.quipUntil`), then the level hint or
  the next quip takes it back, so jokes can never spam or fight the tutorial text.
* **Dropped**: ground-pecking birds. The art pass produced flying birds only, and
  a pecking bird rendered with a flight sheet reads as a glitch.

### 10.4 Seeded terrain generator + endless play

`src/sim/generator.js`: `generateLevel(index, seed)` returns a level object with
exactly the shape of the hand-authored `LEVELS` entries, so `createWorld`,
`Game`, the renderer and the tests need no new code path. `levelAt(index, seed)`
in `levels.js` serves authored levels 1-7 and generates everything past them.

* Deterministic PRNG seeded from `(seed >>> 0) + index * 7919`.
* Scales world size, flock size (56 → 64), cohesion (0.5 → 0.2), 1-2 start
  clusters, pen size/gate, obstacle count (4-6), an optional mud pond (every 3rd
  level), `requiredPct` (0.9, 0.92 from index 9) and the clock with the index.
* **Fairness by construction**: obstacles are rejection-sampled to stay out of
  the flock→gate corridor (clearance 260 + r), out of the pen and its apron, away
  from the field edge and from each other.
* **No wind in generated fields.** Measured: the wind term is added straight to
  the heading vector, and with it small flocks were blown off the drive — the
  autopilot stall was reproduced and then eliminated by removing wind.
* The clock retains the measured per-sheep margin, with the seven-authored-level
  offset: `time = 50 + 4.5 × sheep + 2 × (index-7)`, clamped to 90–420 seconds.
  Current regressions win generated indexes 7, 9 and 12 on seed 2024.
* `?seed=1234` replays the same endless meadows; the HUD shows the generated name
  (`Endless · <place>`). Endless levels never end the run: winning always offers
  `Next`.

### 10.5 Art pipeline (v2)

* Naming: `assets/raw/<species>_<pose>_<view>_sheet.png` →
  `assets/sprites/<species>_<pose>_<view>.png`; sheep coats are graded copies
  (`sheep_grey_*`, `sheep_brown_*`) of the same sheets so all coats share
  geometry and animation.
* `tools/process_sprites.py` becomes manifest-driven: per sheet the expected
  frame count (6 for locomotion, 4 for idle poses, 3 for bark, 4 for ambient)
  and the cell height; a sheet that does not slice into exactly that many frames
  fails loudly.
* The v1 sheets are kept in `assets/raw/v1_backup/` (untracked).

### 10.6 Validation (v2 additions)

Headless (`tests/sim.test.mjs`, 32 checks):

* direction table: every 45° heading → (sheet, flip); mirror symmetry; the
  hysteresis band holds 60 wobbling samples at the sector edge and a real turn
  still switches.
* life FSM: an undisturbed dog reaches `sit`, `look`, `lie`, `sleep`, `scratch`,
  `sniff`; moving cancels back to `run`; the bark event yields `bark` and returns
  to the previous pose; stationary sheep reach `graze`, `look`, `lie`; ambling,
  panic and sprinting forbid lying; `disturbed()` gets a free lying sheep up. A full
  flock clears the gate, avoids deep overlaps and remains stationary once rested.
* generator: same seed → identical level; different seeds differ; indexes 7-18 all
  have a left-facing gate, flock on the left, obstacles inside the field, clear
  of the pen and of the 260-unit corridor; the autopilot wins three of them.

Browser (`tests/render.test.mjs`, 32 checks):

* every pose/ambient sheet is in the manifest, loads, and slices into its
  declared frame count (alpha-column clusters counted in the page).
* 8-sector view selection: each sector picks the expected sheet + flip, and a
  heading wobbling across a boundary never switches.
* the dog changes pose on its own while the player is idle; sheep graze.
* ambient critters exist and a bark flushes the birds.
* a generated level (index 6) boots and renders; the quip channel reaches the hint
  line and clears itself afterwards.
* gait: steady head line plus preserved airborne/contact poses in all five run views.
* mud: dog viscosity plus visible ground marks and droplets; a full penned flock rests
  without lying sprites translating (`06-mud.png`, `07-pen-rest.png`).
* real recordings: forest/flock/footstep loops, random baa, bark, persisted mute.
* screenshots: desktop gameplay, pen, mobile, `05-endless.png`.

### 10.6b Sound pipeline

Supplied recordings are normalized by `tools/process_sounds.py` (two-pass -24 LUFS,
-2 dBTP; the sub-400ms bark is peak-normalized) into small MP3s in `assets/sounds/`.
Forest ambience, moving-flock and grass-step loops use `HTMLMediaElement.loop` with
exponential gain easing; individual baas are randomized 6-14 seconds apart. Playback
starts only after a user gesture. The HUD speaker button pauses every recording and
persists mute under `ace.malinois.muted.v1`; win/lose/click synth cues remain.

### 10.7 Execution order (todos)

1. generate + process all sheets (dog 5 views × poses, sheep 5 views × poses,
   ambient critters), sheep heads fixed
2. renderer: 8-sector direction table, pose sheets, pose switching
3. `src/anim/life.js`: dog + sheep FSM, wired into the renderer
4. ambient life + quips
5. seeded generator + endless play + `?seed=`
6. tests, screenshots, PLAN/README, PR → CI → merge to `main` (Pages deploy)

## 11. Flock reliability and game variety (v3)

The opening flock drops from 14 sheep at 90 seconds to eight sheep at 120 seconds,
with a tighter spawn and maximum cohesion. Seven authored levels then increase
count and reduce cohesion in measured steps; generated fields continue at 56–64
sheep. The same normalized configuration powers Free Roam and Zen, so custom
modes reuse the deterministic simulation rather than maintaining a second ruleset.

Free Roam exposes 4–60 sheep, cohesion from 0–1 and a 0–600 second timer. Zero
means `timeLeft = null` and disables timeout loss. Zen always uses that timeless
path with ten sheep and cohesion 1. Custom wins have their own completion overlay
and never mutate campaign unlocks or best times.

Regrouping scales nearby attraction and long-range pull. Gate entry gets a local
invitation only when a sheep is near the gate and retains recent panic, so the
last approach is forgiving while idle-flock regressions still prove that herding
is required. Scatter's dog starts away from the automatic drive line after a
measured idle self-penning failure.

The follow-up design review lives in [docs/CREATIVE_OPTIONS.md](docs/CREATIVE_OPTIONS.md).
It recommends a daily seeded drive, tutorial objectives, optional field
challenges and a readability pass; larger command, sorting and weather systems
require isolated spikes. Punitive survival systems, grind and backend-dependent
social features are explicitly deferred.
