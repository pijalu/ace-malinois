// Entry point: asset load, fixed-step simulation loop, render, HUD, screens,
// progress persistence and the test hooks (window.__game).

import { Game } from './sim/game.js';
import { LEVELS } from './sim/levels.js';
import { MODE_DEFAULTS } from './sim/modes.js';
import { computeAutoInput, computeDrivePoint } from './sim/herd.js';
import { loadAssets } from './render/sprites.js';
import { Renderer } from './render/renderer.js';
import { Input } from './ui/input.js';
import { HUD } from './ui/hud.js';
import { Audio } from './ui/audio.js';
import { Quipper } from './ui/quips.js';

const FIXED_DT = 1 / 60;
const MAX_STEPS = 5;
const GROUND_EFFECT_FRAME = 0.055;
const DUST_MIN_SPEED = 130;
const MUD_MIN_SPEED = 20;
const QUIP_TTL = 4200; // matches maybeQuip's default line lifetime
const STORAGE_KEY = 'ace.malinois.progress.v1';

/**
 * Run seed. `?seed=123` replays the same endless meadows (PLAN.md §10.4); the
 * authored levels ignore it, so the campaign stays canonical.
 */
const SEED = readSeed();

function readSeed() {
  const raw = new URLSearchParams(location.search).get('seed');
  const n = raw === null ? NaN : Number(raw);
  return Number.isFinite(n) ? Math.floor(n) : 1337;
}

const state = {
  screen: 'title', // title | levels | free-roam | playing | paused | won | lost
  mode: 'campaign',
  modeConfig: { ...MODE_DEFAULTS.freeRoam },
  levelIndex: 0,
  showMetrics: false,
  assist: false,
  hinted: false,
  timeLimit: 0,
  idleTime: 0,
  ambientTimer: 0,
  quipUntil: 0,
};

const canvas = document.getElementById('game');
const renderer = new Renderer(canvas);
const input = new Input(canvas, renderer.cam);
const hud = new HUD();
const audio = new Audio();
hud.setSoundEnabled(audio.enabled);
const quipper = new Quipper();

let game = null;
const progress = loadProgress();
let accumulator = 0;
let lastFrame = performance.now();

function loadProgress() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (p && typeof p === 'object') return { unlocked: p.unlocked | 0, best: p.best || {} };
    }
  } catch {
    /* ignore */
  }
  return { unlocked: 0, best: {} };
}

function saveProgress() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    /* ignore */
  }
}

function startLevel(index, autostart = true) {
  state.mode = 'campaign';
  state.levelIndex = Math.max(0, index);
  game = new Game(state.levelIndex, { seed: SEED + state.levelIndex * 101 });
  prepareGame(autostart);
}

function startMode(mode, config) {
  const options = config || (mode === 'zen' ? MODE_DEFAULTS.zen : state.modeConfig);
  state.mode = mode;
  state.levelIndex = 0;
  if (mode === 'free-roam') state.modeConfig = { ...options };
  game = new Game(0, { ...options, seed: SEED, mode });
  prepareGame(true);
}

function prepareGame(autostart) {
  state.timeLimit = game.level.time;
  state.idleTime = 0;
  state.ambientTimer = 0;
  state.quipUntil = 0;
  input.clearTarget();
  input.target = null;
  if (autostart) {
    game.start();
    state.screen = 'playing';
    hud.hideOverlay();
    hud.setHint(game.level.hint);
  } else {
    // attract mode behind the menus: the flock grazes, the clock is stopped
    state.screen = 'title';
  }
  renderer.cam.world = { w: game.world.w, h: game.world.h };
  renderer.cam.resize(renderer.w, renderer.h, renderer.cam.world);
  renderer.cam.follow(game.dog.x, game.dog.y, 1, true);
  state.hinted = false;
}

function setScreen(name) {
  state.screen = name;
  if (name === 'title') {
    hud.showTitle();
    hud.setHint('');
  } else if (name === 'levels') {
    hud.showLevels(LEVELS, progress);
    hud.setHint('');
  } else if (name === 'free-roam') {
    hud.showFreeRoam(state.modeConfig);
    hud.setHint('');
  } else if (name === 'paused') {
    hud.showPause(game ? { ...game.snapshot(), timeLimit: state.timeLimit } : { name: '', inPen: 0, required: 0 });
  }
}

/** Simple action dispatch: everything that is not `play-*` or `pause`. */
const ACTIONS = {
  levels: () => setScreen('levels'),
  title: () => setScreen('title'),
  'free-roam': () => setScreen('free-roam'),
  'free-roam-start': () => startMode('free-roam', hud.readFreeRoam()),
  zen: () => startMode('zen'),
  bark: () => input.requestBark(),
  metrics: () => {
    state.showMetrics = !state.showMetrics;
  },
  resume: () => resume(),
  replay: () => replayCurrent(),
  next: () => startLevel(state.levelIndex + 1),
};

function replayCurrent() {
  if (state.mode === 'campaign') startLevel(state.levelIndex);
  else startMode(state.mode);
}

function onAction(action) {
  audio.unlock();
  if (action === 'sound') {
    hud.setSoundEnabled(audio.toggle());
    return;
  }
  audio.click();
  if (action.startsWith('play-')) {
    startLevel(Number(action.slice(5)));
    return;
  }
  if (action === 'pause') {
    togglePause();
    return;
  }
  const handler = ACTIONS[action];
  if (handler) handler();
}

/** Pause is stateful: it toggles between playing and paused. */
function togglePause() {
  if (state.screen === 'playing') setScreen('paused');
  else if (state.screen === 'paused') resume();
}

function resume() {
  state.screen = 'playing';
  hud.hideOverlay();
  hud.setHint(state.hinted ? '' : game.level.hint);
}

function onWin() {
  audio.win();
  const snap = game.snapshot();
  snap.timeLimit = state.timeLimit;
  if (state.mode !== 'campaign') {
    state.screen = 'won';
    hud.setHint('');
    hud.showWin(snap, false, null);
    return;
  }
  const elapsed = state.timeLimit - snap.timeLeft;
  const frac = snap.timeLeft / state.timeLimit;
  const prev = progress.best[game.level.id];
  if (!prev || elapsed < prev.time) {
    progress.best[game.level.id] = { time: elapsed, frac };
  }
  progress.unlocked = Math.max(progress.unlocked, state.levelIndex + 1);
  saveProgress();
  state.screen = 'won';
  hud.setHint('');
  // endless play: there is always a next meadow, so the win screen never "ends"
  hud.showWin(snap, false, progress.best[game.level.id]);
}

function onLose() {
  audio.fail();
  const snap = game.snapshot();
  snap.timeLimit = state.timeLimit;
  state.screen = 'lost';
  hud.setHint('');
  hud.showLose(snap);
}

// ------------------------------------------------------------------ UI wiring
document.getElementById('overlay').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  // The HUD also delegates clicks; do not dispatch overlay actions twice.
  e.stopPropagation();
  onAction(btn.dataset.action);
});
document.getElementById('hud').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  if (btn.id === 'bark-btn') {
    // bark immediately on press for responsiveness (also handled by pointerdown)
    onAction('bark');
  } else {
    onAction(btn.dataset.action);
  }
});

// immediate (not click-latency) bark for the touch button
document.getElementById('bark-btn').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  audio.unlock();
  input.requestBark();
});

canvas.addEventListener('pointerdown', () => audio.unlock());

// ------------------------------------------------------------------ main loop
/** 'ooo' easter egg: tour the dog's whole idle repertoire while it stays put. */
function startDogShowcase() {
  if (!game || state.screen !== 'playing') return;
  // A live move order would outrank the tour on its first tick (the dog is
  // often still coasting when the cheat is typed): drop it so the dog stops
  // and the tour is actually visible.
  input.clearTarget();
  input.target = null;
  renderer.actors.lifeOf(game.dog, 'dog').startShowcase();
  // Say it out loud: without a visible acknowledgement the tour is easy to
  // mistake for "nothing happened" (the idle poses are subtle at far zoom).
  hud.setHint('Ace tours his repertoire — move him to stop it');
  state.quipUntil = performance.now() + QUIP_TTL;
}

/** One-shot UI actions queued by the keyboard (r/p/m/h). */
function applyKeyActions() {
  for (const a of input.takeActions()) {
    if (a === 'restart' && game) replayCurrent();
    else if (a === 'pause') onAction('pause');
    else if (a === 'metrics') state.showMetrics = !state.showMetrics;
    else if (a === 'assist') state.assist = !state.assist;
    else if (a === 'showcase') startDogShowcase();
  }
}

/**
 * Run the fixed-step simulation up to `maxSteps` steps. The playing screen runs
 * the full step count with the player's input; menus keep the field alive with
 * a couple of steps so the attract mode never freezes.
 */
function advanceSimulation(dtRaw) {
  const playing = state.screen === 'playing';
  const menu = state.screen === 'title' || state.screen === 'levels' || state.screen === 'free-roam';
  const maxSteps = playing ? MAX_STEPS : menu ? 2 : 0;
  if (maxSteps === 0) return;
  accumulator += dtRaw;
  let steps = 0;
  while (accumulator >= FIXED_DT && steps < maxSteps) {
    game.update(FIXED_DT, stepInput(playing));
    accumulator -= FIXED_DT;
    steps++;
  }
  if (steps >= maxSteps) accumulator = 0;
}

/** Input for one fixed step: the player's sample, or the autopilot in assist mode. */
function stepInput(playing) {
  if (!playing) return {};
  return state.assist ? computeAutoInput(game) : input.sample();
}

/** Emit the effect for the surface under Ace, not dust on every terrain. */
function handleGroundContact() {
  const d = game.dog;
  if (d.dustTimer <= GROUND_EFFECT_FRAME) return;
  if (d.mudFactor < 1 && d.speed > MUD_MIN_SPEED) renderer.spawnMud(d.x, d.y);
  else if (d.speed > DUST_MIN_SPEED) renderer.spawnDust(d.x, d.y);
}

/** Turn simulation events into sound, particles and screen transitions. */
function handleEvents() {
  handleGroundContact();
  for (const ev of game.events) {
    if (ev.type === 'bark') {
      audio.bark();
      renderer.onBark(game.dog, ev.x, ev.y, game.params.fearRadius * game.params.barkRadiusMul);
      maybeQuip('bark', performance.now(), 3200);
    } else if (ev.type === 'won') onWin();
    else if (ev.type === 'lost') onLose();
  }
  game.events.length = 0;
}

/** Push the snapshot into the HUD while playing. */
function updateHud(dtRaw) {
  if (state.screen !== 'playing') return;
  const snap = game.snapshot();
  snap.timeLimit = state.timeLimit;
  hud.update(snap, game.params);
  const now = performance.now();
  tickQuips(dtRaw, now, snap);
}

/**
 * The hint line's idle channel: a quip when the player dawdles, when the flock
 * dawdles, or just to show off the wildlife. `quipUntil` owns the line while a
 * quip is visible, so the level hint and the quips never fight over it.
 */
function tickQuips(dtRaw, now, snap) {
  if (state.quipUntil > now) return;
  if (state.quipUntil) {
    state.quipUntil = 0;
    hud.setHint('');
  }
  if (!state.hinted && game.time > 6) {
    state.hinted = true;
    hud.setHint('');
  }
  state.idleTime = game.dog.speed < 20 ? state.idleTime + dtRaw : 0;
  state.ambientTimer += dtRaw;
  if (state.idleTime > 9) {
    state.idleTime = 0;
    if (maybeQuip('idle', now)) return;
  }
  if (state.ambientTimer > 22) {
    state.ambientTimer = 0;
    if (maybeQuip('ambient', now)) return;
  }
  if (snap.inPen > 0 && snap.inPen < snap.required) maybeQuip('progress', now);
}

/** Show a quip on the hint line if its kind is off cooldown. */
function maybeQuip(kind, now, ttl = QUIP_TTL) {
  const line = quipper.next(kind, now);
  if (!line) return false;
  hud.setHint(line);
  state.quipUntil = now + ttl;
  return true;
}

function frame(now) {
  const dtRaw = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;

  applyKeyActions();
  if (game) {
    advanceSimulation(dtRaw);
    handleEvents();
    updateHud(dtRaw);
    audio.update(game, dtRaw, state.screen);
  }

  const hint = state.assist && game ? computeDrivePoint(game.world, game.sheep, game.params) : null;
  renderer.showAssist = state.assist;
  if (game) {
    renderer.render(game, dtRaw, { showMetrics: state.showMetrics, hint });
  }

  requestAnimationFrame(frame);
}

// ----------------------------------------------------------------- bootstrap
async function boot() {
  const fill = document.getElementById('loading-fill');
  const text = document.getElementById('loading-text');
  let assets;
  try {
    assets = await loadAssets((frac, key) => {
      fill.style.width = `${Math.round(frac * 100)}%`;
      text.textContent = `loading ${key}…`;
    });
  } catch (err) {
    text.textContent = `asset error: ${err.message}`;
    throw err;
  }
  renderer.setAssets(assets);
  renderer.resize();
  renderer.resizeIfNeeded({ w: 1300, h: 820 });

  // attract-mode game behind the title screen
  startLevel(0, false);
  setScreen('title');

  window.addEventListener('resize', () => {
    renderer.resize();
  });
  window.addEventListener('orientationchange', () => setTimeout(() => renderer.resize(), 200));

  document.getElementById('loading').classList.add('hidden');

  // test / debug hooks
  window.__ace = {
    get state() {
      return state;
    },
    get game() {
      return game;
    },
    renderer,
    input,
    hud,
    audio,
    levelIndex: () => state.levelIndex,
    startLevel,
    startMode,
    setScreen,
    snapshot: () => (game ? game.snapshot() : null),
    bark: () => input.requestBark(),
    forceQuip: (kind) => maybeQuip(kind, performance.now()),
    seed: SEED,
    tapAt: (sx, sy) => {
      input.setTargetFromScreen(sx, sy);
    },
    screen: () => state.screen,
  };

  requestAnimationFrame((t) => {
    lastFrame = t;
    requestAnimationFrame(frame);
  });
}

boot().catch((err) => {
  if (typeof reportError === 'function') reportError(err);
  const text = document.getElementById('loading-text');
  if (text) text.textContent = `error: ${err.message}`;
});
