// Visual/browser regression for safe-zone movement and resting poses.

import assert from 'node:assert/strict';

export async function runPenRenderChecks({ test, js, shot }) {
  await test('penned flock clears the gate, rests, and keeps lying sheep stationary', async () => {
    const result = await js(`const A = window.__ace;
      A.startLevel(0);
      const g = A.game, pen = g.world.pen;
      g.required = g.sheep.length + 1;
      g.sheep.forEach((s, i) => {
        s.x = pen.x + 24 + (i % 3) * 28;
        s.y = pen.y + pen.h / 2 + (Math.floor(i / 3) - 2) * 24;
        s.h = 0; s.penned = true;
      });
      g.dog.x = pen.x - 60; g.dog.y = pen.y + pen.h / 2;
      for (let i = 0; i < 60 * 40; i++) g.update(1 / 60, {});
      const before = g.sheep.map((s) => [s.x, s.y]);
      const poses = [];
      for (const s of g.sheep) {
        const life = A.renderer.actors.lifeOf(s, 'sheep');
        for (let i = 0; i < 60 * 40; i++) life.update(1 / 60, s.moveSpeed, s.panic);
        poses.push(life.pose);
      }
      A.renderer.cam.follow(g.dog.x, g.dog.y, 1, true);
      return { before, poses, resting: g.sheep.every((s) => s.resting),
        stopped: g.sheep.every((s) => Math.hypot(s.vx, s.vy) === 0),
        gateClear: Math.min(...g.sheep.map((s) => s.x - pen.x)) };`);
    assert(result.resting && result.stopped, 'not every penned sheep came to rest');
    assert(result.gateClear > 35, `settling blocked the gate at ${result.gateClear.toFixed(1)} units`);
    assert(result.poses.includes('lie'), `resting repertoire had no lying sheep: ${result.poses.join(',')}`);
    assert(!result.poses.includes('run'), `stationary sheep used run art: ${result.poses.join(',')}`);
    await new Promise((resolve) => {
      setTimeout(resolve, 300);
    });
    const after = await js('return window.__ace.game.sheep.map((s) => [s.x, s.y])');
    assert.deepEqual(after, result.before, 'a lying/resting sheep moved during rendering');
    await shot('07-pen-rest.png');
  });
}
