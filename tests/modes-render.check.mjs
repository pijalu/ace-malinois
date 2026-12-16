// Browser regressions for player-configured free-roam and timeless Zen mode.

import assert from 'node:assert/strict';

export async function runModesRenderChecks({ test, js, ab, shot }) {
  await test('free-roam controls configure sheep, cohesion and the clock', async () => {
    await js(`const A = window.__ace;
      A.setScreen('title');
      document.querySelector('[data-action="free-roam"]').click();
      const sheep = document.getElementById('free-sheep');
      const cohesion = document.getElementById('free-cohesion');
      const time = document.getElementById('free-time');
      sheep.value = '18';
      cohesion.value = '42';
      time.value = '90';
      for (const input of [sheep, cohesion, time]) input.dispatchEvent(new Event('input', { bubbles: true }));
      return 1;`);
    await shot('08-free-roam.png');
    const configured = await js(`document.querySelector('[data-action="free-roam-start"]').click();
      const A = window.__ace;
      return { snap: A.snapshot(), mode: A.state.mode, cohesion: A.game.params.cohesion,
        sheepOutput: document.getElementById('free-sheep-value')?.textContent || '' };`);
    assert(configured.mode === 'free-roam', `mode ${configured.mode}`);
    assert(configured.snap.sheep === 18, `configured sheep ${configured.snap.sheep}`);
    assert(Math.abs(configured.cohesion - 0.42) < 0.0001, `configured cohesion ${configured.cohesion}`);
    assert(configured.snap.timeLimit === 90 && configured.snap.timeLeft <= 90 && configured.snap.timeLeft > 80,
      `configured clock ${configured.snap.timeLeft}/${configured.snap.timeLimit}`);
    assert(configured.snap.timeless === false, 'timed free-roam was marked timeless');
  });

  await test('Zen is selectable and displays no time pressure', async () => {
    const result = await js(`const A = window.__ace;
      A.setScreen('title');
      document.querySelector('[data-action="zen"]').click();
      A.game.time = 100000;
      await new Promise((resolve) => setTimeout(resolve, 150));
      return { snap: A.snapshot(), mode: A.state.mode, clock: document.getElementById('time-left').textContent,
        low: document.getElementById('time-left').classList.contains('low') };`);
    assert(result.mode === 'zen', `mode ${result.mode}`);
    assert(result.snap.status === 'playing', `Zen timed out: ${result.snap.status}`);
    assert(result.snap.timeless === true && result.snap.timeLeft === null, 'Zen retained a countdown');
    assert(result.clock === '∞' && !result.low, `Zen clock shows ${result.clock}`);
    await shot('09-zen.png');
  });

  await test('free-roam configuration stays usable on a mobile viewport', async () => {
    await ab(['set', 'viewport', '390', '844']);
    const layout = await js(`const A = window.__ace;
      A.setScreen('free-roam');
      await new Promise((resolve) => setTimeout(resolve, 100));
      const panel = document.querySelector('.panel-free-roam').getBoundingClientRect();
      const start = document.querySelector('[data-action="free-roam-start"]').getBoundingClientRect();
      const inputs = [...document.querySelectorAll('.mode-form input')].map((input) => {
        const r = input.getBoundingClientRect();
        return r.left >= panel.left && r.right <= panel.right && r.width > 100;
      });
      return { width: innerWidth, height: innerHeight, panelLeft: panel.left, panelRight: panel.right,
        startBottom: start.bottom, inputs };`);
    assert(layout.panelLeft >= 0 && layout.panelRight <= layout.width, 'mobile setup panel is clipped horizontally');
    assert(layout.startBottom <= layout.height, 'mobile start button is below the viewport');
    assert(layout.inputs.length === 3 && layout.inputs.every(Boolean), 'mobile sliders are clipped or too small');
    await shot('10-mobile-free-roam.png');
  });
}
