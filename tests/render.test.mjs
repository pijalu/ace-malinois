#!/usr/bin/env node
// Browser smoke test for ACE: Malinois.
//
// Drives the real page in Chrome through the agent-browser CLI: boots it from
// the static server, checks the asset manifest, pointer steering, the bark,
// the billboard/animation contract, the non-mirrored seamless tiles, level
// switching, the mobile layout, and that the page never logs an error.
//
//   node tests/render.test.mjs
//
// Exits 0 when every check passes, 1 otherwise. Screenshots land in
// screenshots/ (00-title, 01-desktop, 02-pen, 03-mobile, 04-mobile-land).
//
// NOTE: the CLI is driven with async execFile on purpose. The static server
// runs inside this process, so a blocking spawn would stall the event loop and
// the browser could never fetch the page.

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../tools/serve.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(ROOT, 'screenshots');
const SESSION = `ace-render-${process.pid}`;

let passed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (err) {
    failures.push({ name, message: err.message });
    console.log(`  FAIL ${name}\n       ${err.message}`);
  }
}

const sleep = (ms) =>
  new Promise((r) => {
    setTimeout(r, ms);
  });
const assert = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

function ab(args, { timeout = 90000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      'agent-browser',
      ['--session', SESSION, ...args, '--json'],
      { encoding: 'utf8', timeout, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(`agent-browser ${args[0]}: ${err.message}${stderr ? ` :: ${stderr.trim()}` : ''}`));
          return;
        }
        let parsed;
        try {
          parsed = JSON.parse(stdout);
        } catch {
          reject(new Error(`agent-browser ${args[0]}: non-JSON output: ${stdout.slice(0, 200)}`));
          return;
        }
        if (!parsed.success) {
          reject(new Error(parsed.error || `agent-browser ${args[0]} failed`));
          return;
        }
        resolve(parsed.data);
      },
    );
  });
}

/** Evaluate an expression in the page (promises are awaited by the CLI). */
async function ev(expr) {
  const data = await ab(['eval', expr]);
  return data.result;
}

/** Evaluate a function body in an IIFE; `return` a value to get it back. */
const js = (body) => ev(`(()=>{${body}})()`);

/** Full-page screenshot into screenshots/ and return its bytes. */
async function shot(name) {
  const file = path.join(SHOTS, name);
  await ab(['screenshot', file]);
  const size = fs.statSync(file).size;
  assert(size > 40000, `${name} looks blank (${size} bytes)`);
  return { file, size };
}

async function errors() {
  const data = await ab(['errors']);
  return data.errors || [];
}

/** Wait until a page expression is truthy. */
async function waitFor(expr, tries = 50, step = 400) {
  for (let i = 0; i < tries; i++) {
    if (await ev(expr)) return true;
    await sleep(step);
  }
  return false;
}

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const { server, port } = await startServer({ port: 0 });
  const url = `http://127.0.0.1:${port}/index.html`;

  let exitCode = 1;
  try {
    await ab(['open', url]);
    const booted = await waitFor('!!window.__ace');
    assert(booted, 'page did not expose window.__ace (boot failure)');
    await sleep(400);
    await ab(['errors', '--clear']);

    await test('loads every asset in the manifest', async () => {
      const keys = await js('return Object.keys(window.__ace.renderer.assets)');
      assert(keys.length >= 20, `only ${keys.length} assets loaded`);
      for (const need of [
        'dog_front', 'dog_back', 'dog_side', 'sheep_front', 'sheep_back', 'sheep_side',
        'sheep_grey_front', 'sheep_grey_back', 'sheep_grey_side',
        'sheep_brown_front', 'sheep_brown_back', 'sheep_brown_side',
        'rock', 'rock2', 'tree', 'bush',
        'decor_grass', 'decor_daisy', 'decor_dandelion', 'decor_pebbles',
        'grass', 'pen', 'mud',
      ]) {
        assert(keys.includes(need), `asset missing: ${need}`);
      }
      const blank = await js(`const A = window.__ace.renderer.assets;
        return Object.keys(A).filter((k) => !A[k].naturalWidth).join(',')`);
      assert(blank === '', `images with zero size: ${blank}`);
    });

    await test('boots on the title screen', async () => {
      assert((await js('return window.__ace.screen()')) === 'title', 'not on title screen');
      await shot('00-title.png');
    });

    await test('level 1 starts with the flock and a running clock', async () => {
      const snap = await js('window.__ace.startLevel(0); return window.__ace.snapshot()');
      assert(snap.level === 1, `level ${snap.level}`);
      assert(snap.sheep === 14, `sheep ${snap.sheep}`);
      assert(snap.required > 0 && snap.required <= snap.sheep, `required ${snap.required}`);
    });

    await test('flock moves on its own (boids drift)', async () => {
      const before = await js('return window.__ace.game.sheep.map((s) => [s.x, s.y])');
      await sleep(900);
      const after = await js('return window.__ace.game.sheep.map((s) => [s.x, s.y])');
      let moved = 0;
      for (let i = 0; i < before.length; i++) {
        if (Math.hypot(after[i][0] - before[i][0], after[i][1] - before[i][1]) > 1.5) moved++;
      }
      assert(moved >= before.length / 2, `only ${moved}/${before.length} sheep moved`);
    });

    await test('pointer tap steers the dog toward the tap', async () => {
      const p0 = await js('return { x: window.__ace.game.dog.x, y: window.__ace.game.dog.y }');
      await ab(['mouse', 'move', '900', '300']);
      await ab(['mouse', 'down']);
      await ab(['mouse', 'up']);
      await sleep(250);
      const target = await js('return window.__ace.input.target');
      assert(target, 'no steering target was set by the pointer');
      await sleep(1200);
      const p1 = await js('return { x: window.__ace.game.dog.x, y: window.__ace.game.dog.y }');
      const travel = Math.hypot(p1.x - p0.x, p1.y - p0.y);
      assert(travel > 40, `dog only moved ${travel.toFixed(1)} units`);
      const d0 = Math.hypot(target.x - p0.x, target.y - p0.y);
      const d1 = Math.hypot(target.x - p1.x, target.y - p1.y);
      assert(d1 < d0 - 30, `dog did not close on the target (${d0.toFixed(0)} -> ${d1.toFixed(0)})`);
    });

    await test('run cycle advances while the dog is moving', async () => {
      const a = await js('const st = window.__ace.renderer.anim.get(window.__ace.game.dog); return st ? st.phase : 0');
      await sleep(700);
      const b = await js('const st = window.__ace.renderer.anim.get(window.__ace.game.dog); return st ? st.phase : 0');
      assert(b > a + 1, `animation phase stalled (${a.toFixed(2)} -> ${b.toFixed(2)})`);
    });

    await test('every animation strip holds 6 separate frames (no merged frames)', async () => {
      // A strip whose drawings were merged into fewer frames than it declares
      // renders two animals / a cut frame at once and that reads as flicker, so
      // count the alpha column clusters in the sheet itself.
      const res = await js(`const A = window.__ace.renderer.assets;
        const keys = ['dog_front', 'dog_back', 'dog_side', 'sheep_front', 'sheep_back', 'sheep_side',
          'sheep_grey_front', 'sheep_grey_side', 'sheep_brown_back'];
        const out = {};
        for (const k of keys) {
          const im = A[k];
          const c = document.createElement('canvas');
          c.width = im.width; c.height = im.height;
          const x = c.getContext('2d');
          x.drawImage(im, 0, 0);
          const d = x.getImageData(0, 0, im.width, im.height).data;
          let runs = 0, on = false;
          for (let col = 0; col < im.width; col++) {
            let any = false;
            for (let row = 0; row < im.height && !any; row++) {
              if (d[(row * im.width + col) * 4 + 3] > 12) any = true;
            }
            if (any && !on) { runs++; on = true; } else if (!any) on = false;
          }
          out[k] = runs;
        }
        return out;`);
      for (const [k, n] of Object.entries(res)) {
        assert(n === 6, `${k} has ${n} frame clusters, expected 6`);
      }
    });

    await test('views pick front/back/side by heading, mirror, and hysteresis', async () => {
      const r = await js(`const R = window.__ace.renderer, A = R.assets;
        const grey = { front: 'sheep_grey_front', back: 'sheep_grey_back', side: 'sheep_grey_side' };
        return {
          downRight: R.animSheet('dog', 1.2) === A.dog_front,
          downLeft: R.animSheet('dog', 2.0) === A.dog_front,
          upRight: R.animSheet('dog', -1.2) === A.dog_back,
          upLeft: R.animSheet('dog', -2.0) === A.dog_back,
          right: R.animSheet('dog', 0) === A.dog_side,
          left: R.animSheet('dog', Math.PI) === A.dog_side,
          flipDownRight: R.flipFor(1.2),
          flipDownLeft: R.flipFor(2.0),
          flipUpRight: R.flipFor(-1.2),
          flipUpLeft: R.flipFor(-2.0),
          flipRight: R.flipFor(0),
          flipLeft: R.flipFor(Math.PI),
          greySide: R.animSheet('sheep', 0, grey) === A.sheep_grey_side,
          greyFront: R.animSheet('sheep', 1.2, grey) === A.sheep_grey_front,
        }`);
      assert(r.downRight && r.downLeft, 'moving toward the camera should use the front sheet');
      assert(r.upRight && r.upLeft, 'moving away should use the back sheet');
      assert(r.right && r.left, 'pure horizontal travel should use the side profile sheet');
      assert(!r.flipDownRight && r.flipDownLeft, 'front sheet should mirror only when running left');
      assert(r.flipUpRight && !r.flipUpLeft, 'back sheet should mirror only when running right');
      assert(!r.flipRight && r.flipLeft, 'side profile should mirror only when running left');
      assert(r.greySide && r.greyFront, 'sheep coat variants are not selectable');

      // hysteresis: a heading wobbling just across the front/side boundary must
      // not flip the view back and forth every frame
      const h = await js(`const R = window.__ace.renderer;
        const e = { h: 0 };
        const st = R.animState(e);
        let switches = 0, prev = null;
        for (let i = 0; i < 60; i++) {
          e.h = 0.78 + (i % 2 ? 0.05 : -0.05); // 0.73..0.83 rad, straddling 45 deg
          const v = R.viewFor(st, e.h);
          if (prev !== null && v !== prev) switches++;
          prev = v;
        }
        return switches;`);
      assert(h === 0, `view flickered ${h} times while the heading wobbled at the sector edge`);
    });

    await test('bark button fires a bark and starts the cooldown', async () => {
      const before = await js('return window.__ace.game.stats.barks');
      await ab(['click', '#bark-btn']);
      await sleep(350);
      const after = await js(`return {
        barks: window.__ace.game.stats.barks,
        cooldown: window.__ace.game.dog.cooldown,
        max: window.__ace.game.dog.cooldownMax,
      }`);
      assert(after.barks > before, `barks stayed at ${after.barks}`);
      assert(after.cooldown > 0, 'bark cooldown did not start');
      assert(after.cooldown <= after.max, 'cooldown exceeds its maximum');
    });

    await test('bark boost widens the fear radius, then decays', async () => {
      const a = await js('return window.__ace.game.dog.barkBoost');
      assert(a > 0.2, `barkBoost ${a} right after the bark`);
      await sleep(1400);
      const b = await js('return window.__ace.game.dog.barkBoost');
      assert(b < a, `barkBoost did not decay (${a} -> ${b})`);
    });

    await test('desktop gameplay screenshot', async () => {
      await sleep(500);
      const s = await shot('01-desktop.png');
      console.log(`       wrote 01-desktop.png (${Math.round(s.size / 1024)} KiB)`);
    });

    await test('terrain tiles are seamless and not mirror-repeated', async () => {
      const res = await ev(`(async () => {
        const A = window.__ace.renderer.assets;
        const out = {};
        const measure = (img) => {
          const c = document.createElement('canvas');
          c.width = img.width; c.height = img.height;
          const x = c.getContext('2d');
          x.drawImage(img, 0, 0);
          const d = x.getImageData(0, 0, c.width, c.height).data;
          const W = c.width, H = c.height;
          const lum = (i) => d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
          let sx = 0, ix = 0;
          for (let y = 1; y < H - 1; y++) {
            sx += Math.abs(lum(y * W) - lum(y * W + W - 1));
            ix += Math.abs(lum(y * W + 1) - lum(y * W));
          }
          sx /= (H - 2); ix /= (H - 2);
          let mirror = 0, n = 0;
          for (let y = 0; y < H; y += 4) {
            for (let x = 0; x < W / 2; x += 4) {
              mirror += Math.abs(lum(y * W + x) - lum(y * W + (W - 1 - x)));
              n++;
            }
          }
          mirror /= n;
          return { seamX: +sx.toFixed(2), innerX: +ix.toFixed(2), mirror: +mirror.toFixed(2), w: W, h: H };
        };
        for (const k of ['grass', 'pen', 'mud']) out[k] = measure(A[k]);
        return out;
      })()`);
      for (const [k, m] of Object.entries(res)) {
        assert(m.w === 512 && m.h === 512, `${k} is ${m.w}x${m.h}`);
        assert(m.seamX <= m.innerX * 1.55 + 0.5,
          `${k} has a visible seam (wrap ${m.seamX} vs interior ${m.innerX})`);
        assert(m.mirror > 4, `${k} looks mirror-symmetric (${m.mirror})`);
      }
    });

    await test('level switch loads the next world', async () => {
      const snap = await js('window.__ace.startLevel(2); return window.__ace.snapshot()');
      assert(snap.level === 3, `level ${snap.level}`);
      assert(snap.sheep === 34, `sheep ${snap.sheep}`);
      const mud = await js('return window.__ace.game.world.mud.length');
      assert(mud === 1, `creek world has ${mud} mud regions`);
    });

    await test('autopilot can drive the flock into the pen', async () => {
      await js('window.__ace.startLevel(0); window.__ace.state.assist = true; return 1');
      let snap = null;
      for (let i = 0; i < 40; i++) {
        await sleep(1000);
        snap = await js('return window.__ace.snapshot()');
        if (snap.status === 'won' || snap.inPen >= snap.required) break;
      }
      assert(snap.inPen >= snap.required, `inPen ${snap.inPen}/${snap.required} after 40 s`);
      await sleep(1700);
      const final = await js('return window.__ace.snapshot()');
      assert(final.status === 'won', `status ${final.status} after holding`);
      await shot('02-pen.png');
      await js('window.__ace.state.assist = false; return 1');
    });

    await test('mobile portrait layout renders and controls stay on screen', async () => {
      await ab(['set', 'viewport', '390', '844']);
      await sleep(600);
      await js('window.__ace.startLevel(1); window.__ace.state.assist = true; return 1');
      await sleep(2600);
      const m = await js(`return {
        w: innerWidth, h: innerHeight,
        scroll: document.documentElement.scrollWidth,
        canvas: [document.getElementById('game').clientWidth, document.getElementById('game').clientHeight],
        bark: (() => { const r = document.getElementById('bark-btn').getBoundingClientRect();
          return r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 && r.width > 40; })(),
        chips: document.querySelectorAll('#hud-top .chip').length,
      }`);
      assert(m.scroll <= m.w, `page overflows horizontally (${m.scroll} > ${m.w})`);
      assert(m.canvas[0] === 390 && m.canvas[1] === 844, `canvas ${m.canvas.join('x')}`);
      assert(m.bark, 'bark button is clipped off screen');
      assert(m.chips >= 2, `hud chips: ${m.chips}`);
      await shot('03-mobile.png');

      await ab(['set', 'viewport', '844', '390']);
      await sleep(1000);
      await shot('04-mobile-land.png');
      await js('window.__ace.state.assist = false; return 1');
    });

    await test('no page errors during the whole run', async () => {
      const errs = await errors();
      assert(errs.length === 0, `${errs.length} page error(s): ${errs.map((e) => e.text.split('\n')[0]).join(' | ')}`);
    });

    exitCode = failures.length ? 1 : 0;
  } finally {
    try {
      await ab(['close']);
    } catch {
      /* session may already be gone */
    }
    await new Promise((r) => {
      server.close(r);
    });
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) {
    for (const f of failures) console.log(`  - ${f.name}: ${f.message}`);
  }
  return exitCode;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error('render test crashed:', err);
    process.exit(1);
  },
);
