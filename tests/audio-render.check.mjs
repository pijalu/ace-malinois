// Browser checks for real recording playback, movement-driven loops and mute.

import assert from 'node:assert/strict';

export async function runAudioRenderChecks({ test, js, ab }) {
  await test('recorded loops follow movement, random baas play, and mute persists', async () => {
    await js(`const A = window.__ace;
      A.input.target = { x: A.game.dog.x + 260, y: A.game.dog.y };
      A.audio.baaTimer = 0.01;
      return 1;`);
    await new Promise((resolve) => {
      setTimeout(resolve, 650);
    });
    const playing = await js(`const A = window.__ace.audio;
      return { enabled: A.enabled,
        media: Object.fromEntries(Object.entries(A.media).map(([k, m]) => [k,
          { paused: m.paused, loop: m.loop, duration: m.duration }])),
        errors: [...A.playbackErrors] };`);
    assert(playing.enabled, 'sound did not start enabled');
    for (const name of ['forest', 'flock', 'steps']) {
      assert(playing.media[name].loop, `${name} is not configured as a continuous loop`);
      assert(!playing.media[name].paused, `${name} did not play during movement`);
      assert(playing.media[name].duration > 0, `${name} recording was not decodable`);
    }
    assert(!playing.media.baa.paused, 'random sheep baa did not play');
    assert(playing.media.baa.duration > 0 && playing.media.bark.duration > 0, 'one-shot audio is not decodable');
    assert.deepEqual(playing.errors, [], `audio playback errors: ${playing.errors.join(',')}`);

    await ab(['click', '#sound-btn']);
    const muted = await js(`const A = window.__ace;
      return { enabled: A.audio.enabled, stored: localStorage.getItem('ace.malinois.muted.v1'),
        paused: Object.values(A.audio.media).every((m) => m.paused),
        pressed: document.getElementById('sound-btn').getAttribute('aria-pressed') };`);
    assert(!muted.enabled && muted.stored === '1', `mute was not persisted: ${JSON.stringify(muted)}`);
    assert(muted.paused, 'mute left a recording playing');
    assert(muted.pressed === 'true', 'mute button did not expose its state');
    const restored = await js(`const { Audio } = await import('/src/ui/audio.js');
      return new Audio().enabled;`);
    assert(restored === false, 'a new audio controller did not restore the mute preference');
    await ab(['click', '#sound-btn']);
    await new Promise((resolve) => {
      setTimeout(resolve, 350);
    });
    const enabled = await js(`const A = window.__ace;
      return { enabled: A.audio.enabled, stored: localStorage.getItem('ace.malinois.muted.v1'),
        forest: A.audio.media.forest.paused };`);
    assert(enabled.enabled && enabled.stored === '0' && !enabled.forest,
      `sound did not resume correctly: ${JSON.stringify(enabled)}`);

    const pauseScreen = await js(`document.getElementById('pause-btn').click();
      return window.__ace.state.screen;`);
    assert(pauseScreen === 'paused', `pause button did not open pause state: ${pauseScreen}`);
    await new Promise((resolve) => {
      setTimeout(resolve, 650);
    });
    const paused = await js(`const A = window.__ace.audio;
      return { forest: A.media.forest.paused, flock: A.media.flock.paused, steps: A.media.steps.paused };`);
    assert(paused.flock && paused.steps && !paused.forest,
      `movement loops did not pause with gameplay: ${JSON.stringify(paused)}`);
    const resumed = await js(`document.querySelector('[data-action="resume"]').click();
      return { screen: window.__ace.state.screen, overlay: document.getElementById('overlay').innerHTML };`);
    assert(resumed.screen === 'playing' && resumed.overlay === '',
      `resume button left the game paused: ${JSON.stringify(resumed)}`);
  });
}
