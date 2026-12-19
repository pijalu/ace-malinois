# ACE: Malinois

[![CI](https://github.com/pijalu/ace-malinois/actions/workflows/ci.yml/badge.svg)](https://github.com/pijalu/ace-malinois/actions/workflows/ci.yml)

An HTML5 2.5D sheep-herding game. You are a Belgian Malinois: flank the flock,
bark (with a recharging fear radius) and drive the sheep through the gate into
the pen. Boids-family flocking simulation, seven hand-authored levels plus an
endless seeded terrain generator, configurable Free Roam and timeless Zen modes,
an idle-life repertoire for every animal
(sit, look around, sniff, lie down, sleep, scratch, graze), eight-way animated
headings, ambient wildlife and a line of sheepdog jokes.

Play it: **https://pijalu.github.io/ace-malinois/**

Add `?seed=1234` to the URL to replay the same endless meadows.

## Controls

| Input | Action |
| --- | --- |
| Mouse move / drag | Herd the Malinois (click to steer to a point) |
| Touch drag (mobile) | Same, plus the on-screen **Bark** button |
| Arrows / WASD | Move the dog |
| Space | Bark |
| P / Esc | Pause |
| R | Restart the level |
| H | Autopilot assist (shows the drive point) |
| M | Flock metrics overlay |
| O O O | Hidden: Ace tours its whole idle repertoire |
| Speaker button | Mute/unmute all audio; remembered across visits |

## What is on the field

- **The Malinois** walks, runs, sits, looks around, sniffs, lies down, sleeps
  (twitching a paw), dozes with a hind foot in the air, grooms itself, scratches
  and barks — it decides on its own when nothing is asked of it, and reacts to
  the player.
- **The sheep** run, graze, look up from the grass and lie down only when stationary;
  free sheep get up when the dog comes close, while penned sheep settle and rest.
- **Field audio**: forest ambience, moving-flock and grass-step loops, individual baas
  and a real bark, all normalized and controlled by the speaker button.
- **Ambient life**: bird flocks cross overhead and flush on a bark, mice scurry
  and dive for cover, butterflies fly in, roam and leave the meadow naturally.
- **Jokes**: a quip now and then under the HUD, on its own cooldown.
- **Endless play**: level 8 onward is generated from the run seed, so the same
  seed always yields the same meadows.

## Game modes

- **Campaign**: seven authored drives grow from eight close, highly cohesive
  sheep to 52 more independent sheep. Later fields add obstacles, mud and wind;
  early clocks are deliberately generous. Winning unlocks the next drive.
- **Free Roam**: choose 4–60 sheep, 0–100% flock cohesion and a 0–600 second
  time limit. High cohesion regroups the flock faster. A zero-second limit is
  genuinely untimed, not an immediate loss. Custom drives do not alter campaign
  unlocks or best times.
- **Zen**: ten highly cohesive sheep, an open meadow and no countdown or timeout.
  Pen the flock at your own pace, replay, or simply keep herding.

Sheep near an open gate get local entry guidance only after recent dog pressure.
This makes the final approach forgiving without letting an untouched idle flock
complete a drive.

## Stack

- No build step, no bundler, no runtime dependencies — plain ES modules + Canvas 2D.
- `src/sim/**` is a pure simulation layer (flock boids, fear radius, panic,
  fences/gate, pen settling) that runs headless in Node; `src/sim/generator.js`
  derives endless levels from a seed.
- `src/anim/**` holds the headless behaviour state: the 8-sector heading table
  with hysteresis (`direction.js`) and the animal life state machines (`life.js`).
- `src/render/**` is the 2.5D renderer: oblique projection, upright animated
  billboards, perspective bands of seamless tiles, depth sorting, ambient
  critters, pose sheets per heading sector.
- Art pipeline: generated sheets in `assets/raw/` (untracked) →
  `tools/process_sprites.py` (chroma key, frame slicing, coat grading) →
  6-frame locomotion / 4-frame idle strips in `assets/sprites/`, driven by the
  manifest in `src/render/sheets.js`. Dog gait keys exchange near/far leads in
  the opposite half-cycle, and pose heights are calibrated to a shared anatomical
  head size rather than normalizing every posture to the same visible height.
- Audio pipeline: supplied recordings (kept local) → `tools/process_sounds.py`
  (two-pass loudness normalization with ffmpeg) → small MP3s in `assets/sounds/`.

## Local development

```sh
node tools/serve.mjs 8080   # then open http://localhost:8080/
npm ci                      # eslint + globals (dev only)
npm run check               # lint + both test suites
```

## Tests

```sh
npm run lint                 # ESLint: layer boundaries, size caps, correctness
node tests/sim.test.mjs      # 32 headless simulation/behaviour checks
node tests/render.test.mjs   # 32 real browser checks (needs the agent-browser CLI)
```

The browser suite drives the page in Chrome via `agent-browser`, asserts the
asset manifest and frame counts, pointer/keyboard steering, recorded bark and mute,
movement-driven audio loops, the 8-sector view table, bilateral gait geometry,
per-frame and cross-pose anatomical scale, the pose repertoire,
pen resting, mud splashes, endless generation, free-roam configuration, Zen's
infinite clock, tile seams and the mobile layout, and writes ignored screenshots to
`screenshots/review/`.

Working rules (architecture boundaries, size caps, art pipeline, PR workflow) are
in [AGENTS.md](AGENTS.md).

## CI/CD

`.github/workflows/ci.yml` runs both suites on every push and pull request, and
on `main` builds the static site with `node tools/build-site.mjs` and deploys it
to GitHub Pages.

## Design notes

See [PLAN.md](PLAN.md) for the model, the level list, the renderer contract and
the test plan. [Creative options](docs/CREATIVE_OPTIONS.md) reviews scoped
follow-ups, larger prototypes and deliberately deferred ideas.
