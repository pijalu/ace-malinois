// Audio: normalized recordings for the field, WebAudio synth for short UI cues.
// Continuous media is eased in/out and only starts after a user gesture.

export const SOUND_PATHS = {
  forest: 'assets/sounds/forest.mp3',
  flock: 'assets/sounds/flock.mp3',
  steps: 'assets/sounds/steps.mp3',
  bark: 'assets/sounds/bark.mp3',
  baa: 'assets/sounds/baa.mp3',
};

const LOOP_VOLUME = { forest: 0.35, flock: 0.5, steps: 0.45 };
const MUTE_KEY = 'ace.malinois.muted.v1';
const BAA_MIN_DELAY = 6;
const BAA_RANDOM_DELAY = 8;

function loadEnabled() {
  try {
    return localStorage.getItem(MUTE_KEY) !== '1';
  } catch {
    return true; // storage can be blocked in private/embedded browsing contexts
  }
}

function createMedia(name, failures) {
  const looping = Object.hasOwn(LOOP_VOLUME, name);
  const media = new window.Audio(SOUND_PATHS[name]);
  media.preload = 'auto';
  media.loop = looping;
  media.volume = looping ? 0 : 0.65;
  media.addEventListener('error', () => failures.add(name));
  return media;
}

export class Audio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.enabled = loadEnabled();
    this.ready = false;
    this.unlocked = false;
    this.playbackErrors = new Set();
    this.storageAvailable = true;
    this.media = {};
    for (const name of Object.keys(SOUND_PATHS)) this.media[name] = createMedia(name, this.playbackErrors);
    this.baaTimer = BAA_MIN_DELAY;
  }

  /** Must be called from a user gesture (browser autoplay policy). */
  unlock() {
    this.unlocked = true;
    if (this.ready) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => this.playbackErrors.add('context'));
      return;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return; // recordings still work without WebAudio synth support
    this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.enabled ? 0.5 : 0;
    this.master.connect(this.ctx.destination);
    this.ready = true;
  }

  toggle() {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    try {
      localStorage.setItem(MUTE_KEY, enabled ? '0' : '1');
    } catch {
      this.storageAvailable = false;
    }
    if (this.master) this.master.gain.setValueAtTime(enabled ? 0.5 : 0, this.t);
    if (!enabled) {
      for (const media of Object.values(this.media)) media.pause();
    }
  }

  /** Synchronize continuous sound with actual movement, not a fixed timer. */
  update(game, dt, screen) {
    const active = screen === 'playing';
    const flockMoving = active && game.sheep.some((s) => s.moveSpeed > 1);
    this.syncLoop('forest', this.unlocked, dt);
    this.syncLoop('flock', flockMoving, dt);
    this.syncLoop('steps', screen === 'playing' && game.dog.speed > 20, dt);
    if (!active || !this.enabled || !this.unlocked) return;
    this.baaTimer -= dt;
    if (this.baaTimer > 0) return;
    this.bleat(0.94 + Math.random() * 0.12);
    this.baaTimer = BAA_MIN_DELAY + Math.random() * BAA_RANDOM_DELAY;
  }

  syncLoop(name, wanted, dt) {
    const media = this.media[name];
    const target = wanted && this.enabled ? LOOP_VOLUME[name] : 0;
    media.volume += (target - media.volume) * (1 - Math.exp(-dt * 10));
    if (target > 0 && this.unlocked && media.paused) this.startMedia(name);
    else if (target === 0 && media.volume < 0.02 && !media.paused) media.pause();
  }

  startMedia(name) {
    const result = this.media[name].play();
    if (result) result.catch(() => this.playbackErrors.add(name));
  }

  playOneShot(name, volume, rate = 1) {
    if (!this.unlocked || !this.enabled) return;
    const media = this.media[name];
    media.pause();
    media.currentTime = 0;
    media.volume = volume;
    media.playbackRate = rate;
    this.startMedia(name);
  }

  get t() {
    return this.ctx.currentTime;
  }

  /** Normalized bark recording; the simulation handles its cooldown. */
  bark() {
    this.playOneShot('bark', 0.55);
  }

  /** Occasional individual baa above the quieter moving-flock bed. */
  bleat(pitch = 1) {
    this.playOneShot('baa', 0.65, pitch);
  }

  tone(freq, start, dur, type = 'triangle', gain = 0.22) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(gain, start + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(g).connect(this.master);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  }

  win() {
    if (!this.ready || !this.enabled) return;
    const t = this.t;
    [523, 659, 784, 1047].forEach((f, i) => this.tone(f, t + i * 0.11, 0.28, 'triangle', 0.2));
  }

  fail() {
    if (!this.ready || !this.enabled) return;
    const t = this.t;
    [392, 330, 262].forEach((f, i) => this.tone(f, t + i * 0.14, 0.34, 'sine', 0.22));
  }

  click() {
    if (!this.ready || !this.enabled) return;
    this.tone(880, this.t, 0.06, 'square', 0.08);
  }
}
