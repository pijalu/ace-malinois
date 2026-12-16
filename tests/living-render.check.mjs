// Focused browser regressions for actor visibility/scale, animation cadence,
// and the butterfly lifecycle. Invoked by render.test.mjs with its live page.

import assert from 'node:assert/strict';

async function checkDogPoses(test, js) {
  await test('dog stays visible and physically scaled in every pose and heading', async () => {
    const samples = await js(`const R = window.__ace.renderer;
      const d = window.__ace.game.dog;
      const life = R.actors.lifeOf(d, 'dog');
      const ctx = R.ctx;
      const original = ctx.drawImage;
      const previousSpeed = d.speed;
      const out = [];
      const poses = ['run', 'stand', 'sit', 'look', 'lie', 'sleep', 'scratch', 'sniff', 'bark'];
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
            out.push({ pose, sector, invisible: maxX < 0, cellHeight: a[8] / scale,
              width: (maxX - minX + 1) / c.height * a[8] / scale,
              height: (maxY - minY + 1) / c.height * a[8] / scale });
          }
        }
      } finally { ctx.drawImage = original; delete ctx.__dogDraw; d.speed = previousSpeed; }
      return out;`);
    const invisible = samples.filter((s) => s.invisible);
    assert.deepEqual(invisible, [], `invisible dog samples: ${JSON.stringify(invisible)}`);
    for (const s of samples) {
      const expected = { sit: 70, lie: 66, scratch: 70, sniff: 80, sleep: 56 }[s.pose] || 88;
      assert(Math.abs(s.cellHeight - expected) < 0.01,
        `${s.pose}/${s.sector} cell height ${s.cellHeight.toFixed(1)}, expected ${expected}`);
    }
    const sideProfiles = samples.filter((s) => ['run', 'stand', 'look', 'bark'].includes(s.pose)
      && (s.sector === 0 || s.sector === 4));
    for (const s of sideProfiles) {
      assert(s.height >= 65 && s.height <= 95,
        `${s.pose}/${s.sector} visible height ${s.height.toFixed(1)} is outside the common actor scale`);
    }
    const run = samples.find((s) => s.pose === 'run' && s.sector === 0);
    const lie = samples.find((s) => s.pose === 'lie' && s.sector === 0);
    assert(lie.height < run.height * 0.85,
      `alert lying dog is too tall (${lie.height.toFixed(1)} vs run ${run.height.toFixed(1)})`);
    const sleep = samples.find((s) => s.pose === 'sleep' && s.sector === 0);
    assert(sleep.height < run.height * 0.7,
      `sleeping dog is too tall (${sleep.height.toFixed(1)} vs run ${run.height.toFixed(1)})`);
    assert(Math.abs(sleep.width - run.width) < run.width * 0.15,
      `sleeping dog body scale jumps (${sleep.width.toFixed(1)} vs run ${run.width.toFixed(1)})`);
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
  await test('dog gait keeps a steady head line and preserves airborne paw poses', async () => {
    const views = await js(`const A = window.__ace.renderer.assets;
      const out = {};
      for (const view of ['side', 'fq', 'front', 'bq', 'back']) {
        const img = A['dog_run_' + view];
        const fw = img.width / 6;
        const c = document.createElement('canvas');
        c.width = fw; c.height = img.height;
        const x = c.getContext('2d');
        const tops = [], feet = [];
        for (let frame = 0; frame < 6; frame++) {
          x.clearRect(0, 0, fw, img.height);
          x.drawImage(img, frame * fw, 0, fw, img.height, 0, 0, fw, img.height);
          const d = x.getImageData(0, 0, fw, img.height).data;
          let top = img.height, foot = -1;
          for (let yy = 0; yy < img.height; yy++) for (let xx = 0; xx < fw; xx++) {
            if (d[(yy * fw + xx) * 4 + 3] > 12) { top = Math.min(top, yy); foot = Math.max(foot, yy); }
          }
          tops.push(top); feet.push(foot);
        }
        out[view] = { headRange: Math.max(...tops) - Math.min(...tops),
          pawRange: Math.max(...feet) - Math.min(...feet) };
      }
      return out;`);
    for (const [view, r] of Object.entries(views)) {
      assert(r.headRange <= 10, `${view} head bounces ${r.headRange}px from flattened airborne frames`);
      assert(r.pawRange >= 8, `${view} airborne paws were flattened onto the ground (${r.pawRange}px)`);
    }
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

export async function runLivingRenderChecks({ test, js }) {
  await checkDogPoses(test, js);
  await checkAnimationCadence(test, js);
  await checkGaitStability(test, js);
  await checkButterflyLifecycle(test, js);
}
