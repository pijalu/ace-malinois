// Focused browser regressions for actor visibility/scale, animation cadence,
// and the butterfly lifecycle. Invoked by render.test.mjs with its live page.

import assert from 'node:assert/strict';
import { ANIM, poseHeight } from '../src/render/sheets.js';

async function checkDogPoses(test, js) {
  await test('dog stays visible and preserves sprite proportions in every pose and heading', async () => {
    const samples = await js(`const { resolveView } = await import('/src/render/sheets.js');
      const R = window.__ace.renderer;
      const d = window.__ace.game.dog;
      const life = R.actors.lifeOf(d, 'dog');
      const ctx = R.ctx;
      const original = ctx.drawImage;
      const previousSpeed = d.speed;
      // Compare poses against the canonical first stride, not a random live gait phase.
      R.actors.stateOf(d, 'dog').cycle = 0;
      const out = [];
      const poses = ['run', 'stand', 'sit', 'look', 'lie', 'sleep', 'sleep2', 'clean', 'scratch', 'sniff', 'bark'];
      try {
        ctx.drawImage = function (...args) { ctx.__dogDraw = args; return original.apply(this, args); };
        for (const pose of poses) {
          for (let sector = 0; sector < 8; sector++) {
            ctx.__dogDraw = null;
            d.h = sector * Math.PI / 4;
            d.speed = pose === 'run' ? 100 : 0;
            life.pose = pose; life.prevPose = pose; life.timer = 0; life.dwell = 999;
            life.barkTimer = 0; life.still = 0;
            R.actors.stateOf(d, 'dog').dir.sector = null;
            R.drawDog(d, 0);
            const a = ctx.__dogDraw;
            if (!a) { out.push({ pose, sector, invisible: true }); continue; }
            const scale = R.cam.project(d.x, d.y).scale;
            const c = document.createElement('canvas');
            c.width = a[3]; c.height = a[4];
            const x = c.getContext('2d');
            x.drawImage(a[0], a[1], a[2], a[3], a[4], 0, 0, a[3], a[4]);
            const pixels = x.getImageData(0, 0, c.width, c.height).data;
            let minX = c.width, minY = c.height, maxX = -1, maxY = -1;
            for (let yy = 0; yy < c.height; yy++) for (let xx = 0; xx < c.width; xx++) {
              if (pixels[(yy * c.width + xx) * 4 + 3] > 12) {
                minX = Math.min(minX, xx); maxX = Math.max(maxX, xx);
                minY = Math.min(minY, yy); maxY = Math.max(maxY, yy);
              }
            }
            out.push({ pose, sector, view: resolveView('dog', pose, R.actors.stateOf(d, 'dog').dir.view),
              invisible: maxX < 0, cellHeight: a[8] / scale,
              sourceAspect: a[3] / a[4], renderAspect: a[7] / a[8],
              width: (maxX - minX + 1) / c.height * a[8] / scale,
              height: (maxY - minY + 1) / c.height * a[8] / scale });
          }
        }
      } finally { ctx.drawImage = original; delete ctx.__dogDraw; d.speed = previousSpeed; }
      return out;`);
    const invisible = samples.filter((s) => s.invisible);
    assert.deepEqual(invisible, [], `invisible dog samples: ${JSON.stringify(invisible)}`);
    for (const s of samples) {
      assert(Math.abs(s.renderAspect / s.sourceAspect - 1) < 0.001,
        `${s.pose}/${s.sector} aspect ratio ${s.renderAspect.toFixed(3)} distorts source ratio ${s.sourceAspect.toFixed(3)}`);
      const cell = poseHeight(ANIM.dog, s.pose, s.view);
      assert(Math.abs(s.cellHeight - cell) < 0.01,
        `${s.pose}/${s.view} cell height ${s.cellHeight.toFixed(1)}, expected ${cell}`);
    }
    const sideProfiles = samples.filter((s) => ['run', 'stand', 'look', 'bark'].includes(s.pose)
      && (s.sector === 0 || s.sector === 4));
    for (const s of sideProfiles) {
      assert(s.height >= 65 && s.height <= 95,
        `${s.pose}/${s.sector} visible height ${s.height.toFixed(1)} is outside the common actor scale`);
    }
    const run = samples.find((s) => s.pose === 'run' && s.sector === 0);
    const stand = samples.find((s) => s.pose === 'stand' && s.sector === 0);
    const sniff = samples.find((s) => s.pose === 'sniff' && s.sector === 0);
    const lie = samples.find((s) => s.pose === 'lie' && s.sector === 0);
    // The sniff sheet is the standing dog posed head-down (an edit of the
    // stand sheet) at the standing dog's own scale, so its silhouette tops
    // out at the withers: on the stand sheet the back between the paws runs
    // 100-120px against the 176px ear-tip height (0.57-0.68). The sniffing
    // dog hunches, so its 0.58 sits at the low end of that range, and the
    // muzzle goes down under the head rather than forward: the body span
    // stays within 15% of the standing dog's.
    assert(sniff.height > stand.height * 0.56 && sniff.height < stand.height * 0.68,
      `sniffing dog withers height ${sniff.height.toFixed(1)} is not the standing dog's back height (${stand.height.toFixed(1)} x 0.56-0.68)`);
    assert(Math.abs(sniff.width / stand.width - 1) <= 0.15,
      `sniffing dog body span ${sniff.width.toFixed(1)} differs from stand (${stand.width.toFixed(1)})`);
    assert(lie.height < run.height * 0.85,
      `alert lying dog is too tall (${lie.height.toFixed(1)} vs run ${run.height.toFixed(1)})`);
    const sleep = samples.find((s) => s.pose === 'sleep' && s.sector === 0);
    assert(sleep.height < run.height * 0.7,
      `sleeping dog is too tall (${sleep.height.toFixed(1)} vs run ${run.height.toFixed(1)})`);
    // A curled dog is a compact ball: the whole ribcage still fits inside it
    // (wider than 60% of the standing dog) while the footprint stays under the
    // 80%-of-stand rule the skeleton audit enforces on the sheets.
    assert(sleep.width > stand.width * 0.6 && sleep.width <= stand.width * 0.8,
      `sleeping dog body scale jumps (${sleep.width.toFixed(1)} vs stand ${stand.width.toFixed(1)})`);
    const sleep2 = samples.find((s) => s.pose === 'sleep2' && s.sector === 0);
    // The leg-up doze is the same curl with a lifted hind paw: same ball, not
    // stretched.
    assert(Math.abs(sleep2.width - sleep.width) <= sleep.width * 0.15,
      `leg-up doze stretches the body (${sleep2.width.toFixed(1)} vs sleep ${sleep.width.toFixed(1)})`);
    assert(Math.abs(sleep2.height - sleep.height) <= sleep.height * 0.15,
      `leg-up doze height jumps (${sleep2.height.toFixed(1)} vs sleep ${sleep.height.toFixed(1)})`);
  });
}

async function checkAnimationCadence(test, js) {
  await test('sprite cadence is smoother and every critter uses its declared fps', async () => {
    const r = await js(`const { ActorArt } = await import('/src/render/actors.js');
      const { Ambient } = await import('/src/render/ambient.js');
      const { ANIM, CRITTERS } = await import('/src/render/sheets.js');
      const actors = {};
      for (const kind of ['dog', 'sheep']) {
        const art = new ActorArt();
        const entity = { id: 900 + Object.keys(actors).length, h: 0 };
        const life = art.lifeOf(entity, kind);
        life.update = () => 'run';
        const options = { dt: 1 / 60, speed: ANIM[kind].ref, assets: window.__ace.renderer.assets };
        for (let i = 0; i < 120; i++) art.frameOf(entity, kind, options);
        let changes = 0, previous = null;
        for (let i = 0; i < 60; i++) {
          const frame = art.frameOf(entity, kind, options).frame;
          if (previous !== null && frame !== previous) changes++;
          previous = frame;
        }
        actors[kind] = { changes, declared: ANIM[kind].fps.run };
      }
      const ambient = new Ambient(44);
      ambient.prepare(window.__ace.game.world);
      ambient.flockTimer = 999;
      const critters = {};
      for (const type of ['bird', 'mouse', 'butterfly']) {
        if (type === 'bird') ambient.spawnFlock(window.__ace.game.world);
        const c = ambient.critters.find((x) => x.type === type);
        // Cadence is a property of a running mouse: park it away from the dog
        // (fear would hide it) with a target far outside the 1 s window so it
        // never arrives mid-measurement. Arrival has its own regression below.
        if (type === 'mouse') {
          c.hidden = 0;
          c.x = window.__ace.game.dog.x + 400;
          c.y = window.__ace.game.dog.y + 400;
          c.tx = c.x + 600;
          c.ty = c.y;
          c.think = 999;
        }
        const key = type + (type === 'butterfly' ? '_fly' : type === 'bird' ? '_fly' : '_run');
        const before = c.phase;
        for (let i = 0; i < 60; i++) ambient.update(1 / 60, window.__ace.game);
        critters[type] = { effective: (c.phase - before) * CRITTERS[key].frames,
          declared: CRITTERS[key].fps };
      }
      return { actors, critters };`);
    const failures = [];
    if (r.actors.dog.declared < 16 || r.actors.dog.changes < 15) {
      failures.push(`dog gait remains choppy: ${JSON.stringify(r.actors.dog)}`);
    }
    if (r.actors.sheep.declared < 9 || r.actors.sheep.changes < 8) {
      failures.push(`sheep gait remains choppy: ${JSON.stringify(r.actors.sheep)}`);
    }
    for (const [type, cadence] of Object.entries(r.critters)) {
      if (Math.abs(cadence.effective - cadence.declared) >= 0.01) {
        failures.push(`${type} plays at ${cadence.effective.toFixed(2)} fps, declared ${cadence.declared}`);
      }
    }
    assert.deepEqual(failures, []);
  });
}

async function checkGaitStability(test, js) {
  await test('dog gait preserves head scale, body proportions and airborne paws', async () => {
    const views = await js(`const A = window.__ace.renderer.assets;
      const out = {};
      for (const view of ['side', 'fq', 'front', 'bq', 'back']) {
        const img = A['dog_run_' + view];
        const fw = img.width / 6, cw = Math.ceil(fw);
        const c = document.createElement('canvas');
        c.width = cw; c.height = img.height;
        const x = c.getContext('2d');
        const tops = [], feet = [], heights = [], headAreas = [];
        for (let frame = 0; frame < 6; frame++) {
          x.clearRect(0, 0, cw, img.height);
          x.drawImage(img, frame * fw, 0, fw, img.height, 0, 0, cw, img.height);
          const d = x.getImageData(0, 0, cw, img.height).data;
          let top = img.height, foot = -1, headArea = 0;
          for (let yy = 0; yy < img.height; yy++) for (let xx = 0; xx < cw; xx++) {
            if (d[(yy * cw + xx) * 4 + 3] > 12) {
              top = Math.min(top, yy); foot = Math.max(foot, yy);
              if (yy < img.height * 0.35) headArea++;
            }
          }
          tops.push(top); feet.push(foot); heights.push(foot - top + 1); headAreas.push(headArea);
        }
        out[view] = { headRange: Math.max(...tops) - Math.min(...tops),
          pawRange: Math.max(...feet) - Math.min(...feet),
          heightRange: (Math.max(...heights) / Math.min(...heights) - 1) * 100,
          headAreaRange: (Math.max(...headAreas) / Math.min(...headAreas) - 1) * 100 };
      }
      return out;`);
    for (const [view, r] of Object.entries(views)) {
      assert(r.headRange <= 10, `${view} head bounces ${r.headRange}px from flattened airborne frames`);
      assert(r.pawRange >= 8, `${view} airborne paws were flattened onto the ground (${r.pawRange}px)`);
      assert(r.headAreaRange <= 10, `${view} head/upper-body area changes ${r.headAreaRange.toFixed(1)}%`);
      assert(r.heightRange <= 25, `${view} visible body height changes ${r.heightRange.toFixed(1)}%`);
    }
  });
}

async function checkBilateralGait(test, js) {
  await test('side and rear gait retain anatomy while exchanging left and right leads', async () => {
    const views = await js(`const A = window.__ace.renderer.assets;
      const out = {};
      for (const view of ['side', 'back']) {
        const img = A['dog_run_' + view], fw = img.width / 6, cw = Math.ceil(fw);
        const c = document.createElement('canvas'); c.width = cw; c.height = img.height;
        const x = c.getContext('2d'), frames = [];
        for (let frame = 0; frame < 6; frame++) {
          x.clearRect(0, 0, cw, img.height);
          x.drawImage(img, frame * fw, 0, fw, img.height, 0, 0, cw, img.height);
          frames.push(x.getImageData(0, 0, cw, img.height).data);
        }
        out[view] = [];
        for (const [first, second] of [[0, 3], [1, 4]]) {
          const a = frames[first], b = frames[second];
          let intersection = 0, union = 0, colorDelta = 0, lowerOverlap = 0;
          for (let yy = 0; yy < img.height; yy++) for (let xx = 0; xx < cw; xx++) {
            const i = (yy * cw + xx) * 4;
            const bx = view === 'back' ? cw - 1 - xx : xx;
            const j = (yy * cw + bx) * 4;
            const alphaA = a[i + 3] > 12, alphaB = b[j + 3] > 12;
            if (alphaA && alphaB) {
              intersection++;
              if (yy >= img.height * 0.45) {
                colorDelta += Math.abs(a[i] - b[j]) + Math.abs(a[i + 1] - b[j + 1]) + Math.abs(a[i + 2] - b[j + 2]);
                lowerOverlap++;
              }
            }
            if (alphaA || alphaB) union++;
          }
          out[view].push({ overlap: intersection / union,
            colorDelta: lowerOverlap ? colorDelta / lowerOverlap / 3 : 0 });
        }
      }
      return out;`);
    for (const [view, pairs] of Object.entries(views)) {
      const required = view === 'back' ? 0.80 : 0.70;
      pairs.forEach((r, index) => {
        assert(r.overlap >= required,
          `${view} opposite-phase pair ${index} redraws the silhouette (overlap ${r.overlap.toFixed(2)})`);
        if (view === 'side') {
          assert(r.colorDelta >= 15,
            `side opposite-phase pair ${index} repeats the same shaded lead (${r.colorDelta.toFixed(1)})`);
        }
      });
    }
  });
}

async function checkAnatomicalScale(test, js) {
  await test('dog pose heads stay stable and upright poses share anatomical scale', async () => {
    const poses = await js(`const { ANIM, poseHeight } = await import('/src/render/sheets.js');
      const A = window.__ace.renderer.assets;
      const regions = {
        run: [0.55, 0, 1, 0.58], stand: [0.55, 0, 1, 0.60],
        look: [0.55, 0, 1, 0.60], bark: [0.55, 0, 1, 0.60],
        sit: [0.45, 0, 1, 0.60], scratch: [0.45, 0, 1, 0.62],
        lie: [0.50, 0, 1, 0.72], sleep: [0.60, 0.15, 1, 1],
        sleep2: [0.70, 0.20, 1, 0.85], clean: [0.45, 0.25, 1, 1],
        sniff: [0.65, 0.35, 1, 1],
      };
      const out = {};
      for (const [pose, region] of Object.entries(regions)) {
        const img = A['dog_' + pose + '_side'], frames = ANIM.dog.frames[pose];
        const fw = img.width / frames, cw = Math.ceil(fw);
        const c = document.createElement('canvas'); c.width = cw; c.height = img.height;
        const x = c.getContext('2d'), heads = [];
        for (let frame = 0; frame < frames; frame++) {
          x.clearRect(0, 0, cw, img.height);
          x.drawImage(img, frame * fw, 0, fw, img.height, 0, 0, cw, img.height);
          const d = x.getImageData(0, 0, cw, img.height).data;
          let top = img.height, bottom = -1;
          for (let yy = Math.floor(img.height * region[1]); yy < img.height * region[3]; yy++) {
            for (let xx = Math.floor(cw * region[0]); xx < cw * region[2]; xx++) {
              const i = (yy * cw + xx) * 4;
              const dark = (d[i] + d[i + 1] + d[i + 2]) / 3 < 85;
              if (d[i + 3] > 100 && dark) { top = Math.min(top, yy); bottom = Math.max(bottom, yy); }
            }
          }
          heads.push(bottom - top + 1);
        }
        heads.sort((a, b) => a - b);
        const median = (heads[Math.floor((heads.length - 1) / 2)] + heads[Math.floor(heads.length / 2)]) / 2;
        const cellHeight = poseHeight(ANIM.dog, pose, 'side');
        out[pose] = { worldHead: median / img.height * cellHeight,
          frameRange: (Math.max(...heads) / Math.min(...heads) - 1) * 100 };
      }
      return out;`);
    // The region boxes capture pose-specific dark anatomy (ears + raised neck on
    // upright poses, the curled saddle on folded ones), so world-head equality
    // across poses is not measurable; each pose's envelope is instead pinned to
    // the value its calibrated cell height produces, which locks the art and the
    // heights table together. The upright values cluster within 3% of each other,
    // which is the anatomical-scale guarantee for the shared drawn scale.
    // sleep/sleep2/sniff were re-pinned when the skeleton audit had their sheets
    // redrawn (the curled head envelope is ear tips to chin, the sniff's is the
    // rotated skull).
    const calibrated = {
      run: 46.75, stand: 46.6, look: 46.8, bark: 46.8, sit: 47.3,
      scratch: 46.4, lie: 44.6, sleep: 29.48, sleep2: 27.31, clean: 49.2,
      sniff: 30.02,
    };
    for (const [pose, r] of Object.entries(poses)) {
      assert(r.frameRange <= 10, `${pose} head size changes ${r.frameRange.toFixed(1)}% across its frames`);
      const difference = Math.abs(r.worldHead / calibrated[pose] - 1) * 100;
      assert(difference <= 5,
        `${pose} head envelope ${r.worldHead.toFixed(2)} differs from its calibrated value ${calibrated[pose]} by ${difference.toFixed(1)}%`);
    }
  });
}

/**
 * Page-side probe for the cross-pose skeleton audit (see checkSkeletonScale).
 * Measures, per pose and frame, in world units: the ribcage barrel (largest
 * disc inscribed in the alpha silhouette — legs and skull are too thin to host
 * it, so it can only sit in the torso), the skull and the alpha bounding box.
 * The skull is the dark-pixel bounding height inside the pose's head box;
 * sleep/sleep2 are boxed ear-tips-to-chin in the right half of the cell (the
 * lifted hind leg lives in the left half) because a curled dog folds its neck
 * under its head, and the run sheet's head alone (RUN_HEAD) is measured the
 * same way for their reference. The sniff pose turns its head ~70° down, which
 * changes any bounding box, so its skull is the diameter of the solid black
 * ears+mask mass (a 2px opening drops the painted outlines), which does not
 * change with the head's orientation: ear tips to nose is the same skull length
 * as the upright head alone, so sniff is held to RUN_HEAD too (against the
 * head+neck block an oversized pasted head passed: measured).
 * tools/measure_pose_skeleton.py is the offline twin of this arithmetic. Kept
 * as a module-level script string so the test itself stays within the
 * function-size cap.
 */
const SKELETON_PROBE = `const { ANIM, poseHeight } = await import('/src/render/sheets.js');
  const A = window.__ace.renderer.assets;
  const regions = {
    run: [0.55, 0, 1, 0.58], stand: [0.55, 0, 1, 0.60], look: [0.55, 0, 1, 0.60],
    bark: [0.55, 0, 1, 0.60], sit: [0.45, 0, 1, 0.60], scratch: [0.45, 0, 1, 0.62],
    lie: [0.50, 0, 1, 0.72], clean: [0.45, 0.25, 1, 1],
    sleep: [0.50, 0, 1, 1], sleep2: [0.50, 0, 1, 1], sniff: [0.62, 0.25, 1, 1],
  };
  const runHead = [0.55, 0, 1, 0.40];
  const erode = (m, w, h) => {
    const next = new Uint8Array(w * h);
    let any = false;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (m[i] && m[i - w] && m[i + w] && m[i - 1] && m[i + 1]) { next[i] = 1; any = true; }
    }
    return { mask: next, any };
  };
  const dilate = (m, w, h) => {
    const next = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (m[i] || m[i - w] || m[i + w] || m[i - 1] || m[i + 1]) next[i] = 1;
    }
    return next;
  };
  const disc = (m, w, h) => {
    let n = 0;
    for (;;) { const step = erode(m, w, h); if (!step.any) break; m = step.mask; n++; }
    return 2 * n + 1;
  };
  // Largest point-to-point distance of a pixel set (convex hull, then all pairs).
  const diameter = (pts) => {
    const p = [...new Set(pts.map((q) => q[0] + ',' + q[1]))].map((s) => s.split(',').map(Number))
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (p.length < 2) return 0;
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [], upper = [];
    for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
    for (const q of p.slice().reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
    const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
    let best = 0;
    for (let i = 0; i < hull.length; i++) for (let j = i + 1; j < hull.length; j++) {
      best = Math.max(best, Math.hypot(hull[i][0] - hull[j][0], hull[i][1] - hull[j][1]));
    }
    return best;
  };
  const darkIn = (d, w, x0, y0, x1, y1) => {
    const mask = new Uint8Array(w * (y1 - y0));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 4;
      if (d[i + 3] > 100 && (d[i] + d[i + 1] + d[i + 2]) / 3 < 85) mask[(y - y0) * w + (x - x0)] = 1;
    }
    return mask;
  };
  const boxHeight = (mask, w, h) => {
    let top = h, bottom = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) { top = Math.min(top, y); bottom = Math.max(bottom, y); }
    return bottom - top + 1;
  };
  const frameData = (pose, f) => {
    const img = A['dog_' + pose + '_side'], frames = ANIM.dog.frames[pose];
    const fw = img.width / frames, cw = Math.ceil(fw), ch = img.height;
    const c = document.createElement('canvas'); c.width = cw; c.height = ch;
    const x = c.getContext('2d');
    x.clearRect(0, 0, cw, ch);
    x.drawImage(img, f * fw, 0, fw, ch, 0, 0, cw, ch);
    return { d: x.getImageData(0, 0, cw, ch).data, cw, ch };
  };
  const regionBox = (region, cw, ch) => [Math.floor(cw * region[0]), Math.floor(ch * region[1]), Math.floor(cw * region[2]), Math.floor(ch * region[3])];
  const out = {};
  for (const [pose, region] of Object.entries(regions)) {
    const frames = ANIM.dog.frames[pose];
    const cell = poseHeight(ANIM.dog, pose, 'side');
    const torso = [], heads = [], widths = [], heights = [];
    for (let f = 0; f < frames; f++) {
      const { d, cw, ch } = frameData(pose, f);
      const mask = new Uint8Array(cw * ch);
      let minX = cw, maxX = -1, minY = ch, maxY = -1;
      for (let yy = 0; yy < ch; yy++) for (let xx = 0; xx < cw; xx++) {
        if (d[(yy * cw + xx) * 4 + 3] > 12) {
          mask[yy * cw + xx] = 1;
          minX = Math.min(minX, xx); maxX = Math.max(maxX, xx);
          minY = Math.min(minY, yy); maxY = Math.max(maxY, yy);
        }
      }
      torso.push(disc(mask, cw, ch) / ch * cell);
      widths.push((maxX - minX + 1) / ch * cell);
      heights.push((maxY - minY + 1) / ch * cell);
      const [x0, y0, x1, y1] = regionBox(region, cw, ch);
      const dark = darkIn(d, cw, x0, y0, x1, y1);
      let head = 0;
      if (pose === 'sniff') {
        // solid black only: 2px opening, then the mass's diameter (rotation-invariant)
        let m = dilate(dilate(erode(erode(dark, cw, ch).mask, cw, ch).mask, cw, ch), cw, ch);
        const pts = [];
        for (let i = 0; i < m.length; i++) if (m[i]) pts.push([i % cw, Math.floor(i / cw)]);
        head = diameter(pts);
      } else {
        head = boxHeight(dark, cw, ch);
      }
      heads.push(head / ch * cell);
    }
    const median = (a) => { const s = [...a].sort((p, q) => p - q);
      return (s[Math.floor((s.length - 1) / 2)] + s[Math.floor(s.length / 2)]) / 2; };
    out[pose] = { torso: median(torso), head: median(heads), width: median(widths), height: median(heights) };
  }
  // the run sheet's head alone (ear tips to chin): the curled poses' reference
  const runHeads = [];
  for (let f = 0; f < ANIM.dog.frames.run; f++) {
    const { d, cw, ch } = frameData('run', f);
    const [x0, y0, x1, y1] = regionBox(runHead, cw, ch);
    runHeads.push(boxHeight(darkIn(d, cw, x0, y0, x1, y1), cw, ch) / ch * poseHeight(ANIM.dog, 'run', 'side'));
  }
  out.runHead = runHeads.sort((a, b) => a - b)[Math.floor(runHeads.length / 2)];
  return out;`;

const UPRIGHT_POSES = ['stand', 'look', 'bark', 'sit', 'scratch', 'lie', 'clean'];

async function checkSkeletonScale(test, js) {
  await test('dog skull, ribcage and curled footprint keep one scale across poses', async () => {
    const r = await js(SKELETON_PROBE);
    const failures = [];
    // The ribcage barrel is rigid: every upright pose must draw it within 15%
    // of the run sheet's (lie included: folded legs thicken it legitimately but
    // stay inside the band).
    for (const pose of UPRIGHT_POSES) {
      const deviation = r[pose].torso / r.run.torso - 1;
      if (Math.abs(deviation) > 0.15) {
        failures.push(`${pose} ribcage barrel ${r[pose].torso.toFixed(1)} vs run ${r.run.torso.toFixed(1)} (${(deviation * 100).toFixed(0)}%)`);
      }
    }
    // Sniff is the standing dog posed head-down (an edit of the stand sheet): its
    // barrel is compared with the stand sheet's, because the run/stand disc
    // includes the neck base where it meets the shoulder and the lowered head
    // carries that away — comparing with run would demand a bigger dog AND a
    // bigger skull at once.
    const sniffDeviation = r.sniff.torso / r.stand.torso - 1;
    if (Math.abs(sniffDeviation) > 0.15) {
      failures.push(`sniff ribcage barrel ${r.sniff.torso.toFixed(1)} vs stand ${r.stand.torso.toFixed(1)} (${(sniffDeviation * 100).toFixed(0)}%)`);
    }
    // The skull is rigid in every pose: the upright poses against the run
    // sheet's head+neck block; the curled poses (neck folded under the head)
    // and the head-down sniff (ear tips to nose) against the run sheet's head
    // alone.
    for (const pose of UPRIGHT_POSES) {
      const deviation = r[pose].head / r.run.head - 1;
      if (Math.abs(deviation) > 0.10) {
        failures.push(`${pose} skull ${r[pose].head.toFixed(1)} vs run ${r.run.head.toFixed(1)} (${(deviation * 100).toFixed(0)}%)`);
      }
    }
    for (const pose of ['sleep', 'sleep2', 'sniff']) {
      const deviation = r[pose].head / r.runHead - 1;
      if (Math.abs(deviation) > 0.10) {
        failures.push(`${pose} skull ${r[pose].head.toFixed(1)} vs run head ${r.runHead.toFixed(1)} (${(deviation * 100).toFixed(0)}%)`);
      }
    }
    // A curled dog is compact: nose meets tail, so it can never span wider than
    // the same dog standing (its widest upright pose is the sprawled lie).
    for (const pose of ['sleep', 'sleep2']) {
      if (r[pose].width > r.stand.width * 0.8) {
        failures.push(`${pose} curled footprint ${r[pose].width.toFixed(1)} is wider than 80% of the standing dog (${r.stand.width.toFixed(1)})`);
      }
    }
    assert.deepEqual(failures, []);
  });
}


async function checkButterflyLifecycle(test, js) {
  await test('butterflies enter, roam, exit and respawn without visible jumps', async () => {
    const r = await js(`const { Ambient } = await import('/src/render/ambient.js');
      const world = { w: 800, h: 600 };
      const ambient = new Ambient(19);
      ambient.prepare(world);
      const c = ambient.critters.find((x) => x.type === 'butterfly');
      c.age = 0;
      ambient.updateButterfly(c, 0);
      const inside = (p) => p.x >= 0 && p.x <= world.w && p.y >= 0 && p.y <= world.h;
      const start = { x: c.x, y: c.y };
      let previous = { ...start }, lastStage = c.stage;
      let maxVisibleStep = 0, exited = false, respawned = false;
      const stages = new Set([c.stage]);
      for (let i = 0; i < 60 * 45; i++) {
        ambient.updateButterfly(c, 1 / 60);
        const now = { x: c.x, y: c.y };
        if (inside(now) && inside(previous)) {
          maxVisibleStep = Math.max(maxVisibleStep, Math.hypot(now.x - previous.x, now.y - previous.y));
        }
        stages.add(c.stage);
        if (c.stage === 'exit' && !inside(now)) exited = true;
        if (lastStage === 'exit' && c.stage === 'enter') respawned = true;
        previous = now; lastStage = c.stage;
      }
      return { start, stages: [...stages], maxVisibleStep, exited, respawned };`);
    assert(r.start.x < 0 || r.start.x > 800 || r.start.y < 0 || r.start.y > 600,
      `butterfly pops into existence inside the world at ${JSON.stringify(r.start)}`);
    for (const stage of ['enter', 'roam', 'exit']) {
      assert(r.stages.includes(stage), `butterfly never reached ${stage}; saw ${r.stages.join(',')}`);
    }
    assert(r.exited && r.respawned, `exit/respawn not observed: ${JSON.stringify(r)}`);
    assert(r.maxVisibleStep < 8, `visible butterfly jump of ${r.maxVisibleStep.toFixed(2)} world units/frame`);
  });
}

async function checkMouseArrival(test, js) {
  await test('a mouse arrives at its target, stops and never flips in place', async () => {
    const r = await js(`const { Ambient } = await import('/src/render/ambient.js');
      const world = { w: 800, h: 600 };
      const ambient = new Ambient(71);
      ambient.prepare(world);
      ambient.flockTimer = 999;
      const dog = { x: 400, y: 300 };
      const game = { world, dog };
      const c = ambient.critters.find((x) => x.type === 'mouse');
      c.hidden = 0;
      c.x = 100; c.y = 100;
      c.home = { x: 100, y: 100 };
      c.tx = 100; c.ty = 100;
      c.think = 0.01;
      let flips = 0;
      let previousDir = c.dir;
      let maxStep = 0;
      let previous = { x: c.x, y: c.y };
      let wasMoving = true;
      let restPhase = null;
      let phaseDriftAtRest = 0;
      for (let i = 0; i < 60 * 6; i++) {
        ambient.update(1 / 60, game);
        if (c.dir !== previousDir) flips++;
        previousDir = c.dir;
        maxStep = Math.max(maxStep, Math.hypot(c.x - previous.x, c.y - previous.y));
        previous = { x: c.x, y: c.y };
        if (!c.moving) {
          if (wasMoving) restPhase = c.phase;
          else if (c.phase !== restPhase) phaseDriftAtRest++;
        }
        wasMoving = c.moving;
      }
      return { flips, maxStep, phaseDriftAtRest };`);
    // 6 s of life: retargets every 1.2-3.4 s, so a handful of deliberate
    // direction changes are expected — but nothing like the one-flip-per-tick
    // ping-pong of the overshoot bug (hundreds).
    assert(r.flips <= 8,
      `mouse flipped ${r.flips} times in 6 s (overshoot ping-pong?)`);
    assert(r.maxStep <= 120 * (1 / 60) + 0.5,
      `mouse jumped ${r.maxStep.toFixed(2)} units in one frame`);
    assert(r.phaseDriftAtRest === 0,
      `run cycle advanced ${r.phaseDriftAtRest} ticks while the mouse stood still`);
  });
}

export async function runLivingRenderChecks({ test, js }) {
  await checkDogPoses(test, js);
  await checkAnimationCadence(test, js);
  await checkGaitStability(test, js);
  await checkBilateralGait(test, js);
  await checkAnatomicalScale(test, js);
  await checkSkeletonScale(test, js);
  await checkButterflyLifecycle(test, js);
  await checkMouseArrival(test, js);
}
