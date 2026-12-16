# AGENTS.md — working rules for ACE: Malinois

Rules for anyone (human or agent) changing this repository. They exist because
the project is a game: correctness is invisible until it flickers, pops, jitters
or stops being fun. Enforce them, don't just read them.

## 1. What this project is

HTML5 2.5D sheep-herding game. No build step, no bundler, **no runtime
dependencies** — plain ES modules in `src/`, Canvas 2D rendering, sprites
generated through `tools/process_sprites.py`. `PLAN.md` is the design contract;
this file is the code contract.

## 2. Architecture boundaries (hard rules, lint-enforced)

```
src/core/     pure math/helpers          (no DOM, no imports from the rest)
src/sim/      pure simulation            (no DOM, no canvas, no render imports)
src/anim/     pure behaviour/pose state  (no DOM, no canvas)
src/render/   canvas renderer            (may read sim, never mutate it)
src/input/    pointer/keyboard/touch     (no sim internals)
src/ui/       HUD, overlays, audio       (DOM allowed)
src/main.js   composition root           (the only place that wires it together)
tests/        node scripts, no test framework dependency
tools/        build/serve/sprite pipeline
```

* `src/sim/**` and `src/anim/**` must run headless in Node: no `window`,
  `document`, `requestAnimationFrame`, `Image`, `Audio`, timers, or `Date.now()`
  for behaviour. Time arrives as a `dt` argument. Randomness comes from a seeded
  PRNG passed in, never `Math.random()`.
* The renderer may read simulation state; it must never write it. Visual-only
  state (particles, ambient critters, pose timers that don't affect gameplay)
  lives in the renderer/anim layers.
* Cross-layer imports go one way only: `core ← sim ← anim ← render ← main`.
  `tests/` may import anything.

So they are chosen deliberately and commented. Tuning numbers belong in
`src/sim/params.js` or a named `const` at the top of the module.

## 2b. Naming and shape

* Files: lowercase, one concept per module (`flock.js`, `renderer.js`).
* Exported functions: verbs (`generateLevel`, `resolveFence`, `drawBillboard`).
* Pure helpers first, stateful class last. A module's public surface is its
  `export`s at the top of the file, not scattered through it.
* Booleans read as assertions (`penned`, `blocked`, `usesBack`), not `flag`.
* Avoid `any`-style grab bags: a function takes the fields it needs, not a
  kitchen-sink object.

## 3. Code rules

* ES modules only, `.js` extension in every relative import.
* 2-space indent, single quotes, semicolons, trailing commas in multiline
  literals. No formatter dependency: keep the style by hand, lint catches drift.
* Functions do one thing. Lint caps: cyclomatic complexity ≤ 12, ≤ 6 parameters,
  ≤ 60 lines per function, ≤ 500 lines per file. Hit a cap → extract a named
  helper instead of disabling the rule.
* `try/catch` only where a failure is genuinely recoverable (asset load, audio
  unlock, storage). Never swallow an error silently: log or convert to state.
* No dead code, no commented-out blocks, no `TODO` without an issue reference.
* No `console.log` in `src/` (the tests and tools may print).
* Comments explain **why** (a measured constraint, a paper reference, a bug that
  was fixed), never what the next line does.
* Magic numbers only if they are self-evident (`0`, `1`, `0.5`). Otherwise a
  named `const`, and if it came from tuning, say so.

## 4. Physics/behaviour rules

* Simulation is fixed-step and deterministic: same seed + same inputs → same
  state. Never use wall-clock time or unseeded randomness in behaviour.
* dt is seconds; clamp it at the integration site, not in the caller.
* Every per-frame update must be stable at 30–144 fps and at large `dt` spikes
  (tab switch): use exponential smoothing / clamping, never raw `+= dt * k`
  feedback that can explode.
* Animation: phases are continuous, never snapped back to frame 0. View and
  pose changes use hysteresis. Bleed-out cross-dissolves between differently
  drawn poses are forbidden — they double-expose the silhouette (measured).

## 5. Art pipeline rules

* Raw generated art lives in `assets/raw/` (untracked), processed output in
  `assets/sprites/` (tracked). Never hand-edit a processed sprite: fix the raw
  sheet or `tools/process_sprites.py`.
* Sheet naming: `assets/raw/<species>_<pose>_<view>_sheet.png` →
  `assets/sprites/<species>_<pose>_<view>.png`.
* `process_sprites.py` is manifest-driven and fails loudly when a sheet does not
  slice into exactly the expected number of frames.
* Every sheet must be magenta-keyed with the feet on a shared baseline; the
  renderer billboards bottom-centre.
* New art is not done until it has been looked at in a screenshot at desktop and
  mobile size.

## 6. Test rules

* `node tests/sim.test.mjs && node tests/render.test.mjs` is the gate. Both must
  pass before merge.
* Tests assert real behaviour (a command's exit code, a DOM/canvas value, a
  deterministic state transition). No test is allowed to be weakened, skipped or
  hard-coded to make a run green.
* A bug fix gets a regression test that fails without the fix.
* Headless tests cover math/sim/behaviour; browser tests cover the contract
  between the page, assets and canvas. Screenshots are reviewed, not just
  generated.

## 7. Static analysis

```sh
npm run lint         # eslint over src/, tests/, tools/
npm run lint:fix     # apply safe autofixes
npm run check        # lint + both test suites (the pre-push gate)
```

ESLint enforces: recommended rules, the layer boundaries above (`no-restricted-
imports` + `no-restricted-globals` for sim/anim), function/file size caps, no
unused code, no silent catch, no `console` in `src/`. Warnings count as failures
in CI (`--max-warnings 0`); do not silence a rule inline without a comment
explaining why the exception is correct.

## 8. Workflow

* One branch per change: `feat/...`, `fix/...`, `chore/...`. Never commit
  directly to `main`.
* Push the branch, open a PR, let CI run (`sim + browser tests`), merge through
  the PR. CI's deploy job publishes `main` to GitHub Pages — no manual deploy.
* Commit messages: imperative subject, ≤ 72 chars, then *why* in the body when
  the change is not obvious.
* Never force-push or rewrite history on `main`. Never commit
  `assets/raw/`, `_site/`, `screenshots/` (except intentional review shots) or
  secrets.
* Update `PLAN.md` when the design changes and `README.md` when the player-facing
  surface changes.
