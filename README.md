# ACE: Malinois

[![CI](https://github.com/pijalu/ace-malinois/actions/workflows/ci.yml/badge.svg)](https://github.com/pijalu/ace-malinois/actions/workflows/ci.yml)

An HTML5 2.5D sheep-herding game. You are a Belgian Malinois: flank the flock,
bark (with a recharging fear radius) and drive the sheep through the gate into
the pen. Boids-family flocking simulation, multi-level progression, and every
sprite generated procedurally through a small art pipeline.

Play it: **https://pijalu.github.io/ace-malinois/**

## Controls

| Input | Action |
| --- | --- |
| Mouse move / drag | Herd the Malinois (click to steer to a point) |
| Touch drag (mobile) | Same, plus the on-screen **Bark** button |
| Arrows / WASD | Move the dog |
| Space | Bark |

## Stack

- No build step, no bundler, no runtime dependencies — plain ES modules + Canvas 2D.
- `src/sim/**` is a pure simulation layer (flock boids, fear radius, panic,
  fences/gate, pen settling) that runs headless in Node.
- `src/render/**` is the 2.5D renderer: oblique projection, upright animated
  billboards, perspective bands of seamless tiles, depth sorting.
- Art pipeline: generated sheets in `assets/raw/` (untracked) →
  `tools/process_sprites.py` (chroma key, frame slicing, coat grading) →
  6-frame strips in `assets/sprites/`.

## Local development

```sh
node tools/serve.mjs 8080   # then open http://localhost:8080/
```

## Tests

```sh
node tests/sim.test.mjs      # headless simulation checks
node tests/render.test.mjs   # real browser checks (needs the agent-browser CLI)
```

The browser suite drives the page in Chrome via `agent-browser`, asserts the
asset manifest, pointer/keyboard steering, bark, animation contract, view
selection, tile seams and the mobile layout, and writes screenshots to
`screenshots/`.

## CI/CD

`.github/workflows/ci.yml` runs both suites on every push and pull request, and
on `main` builds the static site with `node tools/build-site.mjs` and deploys it
to GitHub Pages.

## Design notes

See [PLAN.md](PLAN.md) for the model, the level list, the renderer contract and
the test plan.
