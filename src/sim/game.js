// Game aggregate: owns world, flock, dog, timers and win/lose flow.
// Pure simulation (no DOM), used directly by the browser loop and by the
// headless Node tests.

import { clamp, makeRng } from '../core/vec2.js';
import { createDog, stepDog } from './dog.js';
import { stepFlock } from './flock.js';
import { LEVELS, levelAt } from './levels.js';
import { computeMetrics } from './metrics.js';
import { createModeLevel } from './modes.js';
import { makeParams } from './params.js';
import { spawnCluster } from './sheep.js';
import { Grid } from './spatial.js';
import { createWorld, penCentre } from './world.js';

export const STATUS = {
  READY: 'ready',
  PLAYING: 'playing',
  WON: 'won',
  LOST: 'lost',
};

export class Game {
  constructor(levelIndex = 0, opts = {}) {
    this.seed = opts.seed !== undefined ? opts.seed : 1337;
    this.mode = opts.mode || 'campaign';
    this.modeOptions = { ...opts, mode: this.mode };
    this.levelIndex = 0;
    this.events = [];
    this.loadLevel(levelIndex);
  }

  loadLevel(index) {
    const level = this.mode === 'campaign' ? levelAt(index, this.seed) : createModeLevel(this.modeOptions);
    this.level = level;
    this.levelIndex = index;
    this.params = makeParams({ ...level.params, barkCooldown: level.barkCooldown });
    this.world = createWorld(level);
    this.rng = makeRng(this.seed + level.id * 7919);

    this.sheep = [];
    for (const c of level.clusters) {
      spawnCluster(this.sheep, c, this.rng, this.world);
    }
    // Spawn order, not the global render id, keeps rest slots deterministic.
    this.sheep.forEach((s, slot) => {
      s.penSlot = slot;
    });
    this.dog = createDog(level.dogStart.x, level.dogStart.y);
    this.dog.cooldownMax = this.params.barkCooldown;

    this.grid = new Grid(Math.max(96, this.params.perception * 0.8));
    this.flockState = {
      world: this.world,
      sheep: this.sheep,
      dog: this.dog,
      params: this.params,
      rng: this.rng,
      grid: this.grid,
      bark: 0,
    };

    this.required = Math.ceil(this.sheep.length * level.requiredPct);
    this.status = STATUS.READY;
    this.time = 0;
    this.timeLeft = level.time > 0 ? level.time : null;
    this.holdTimer = 0;
    this.metrics = computeMetrics(this.sheep, this.world.pen);
    this.stats = { barks: 0, peakPanic: 0, peakInPen: 0, dogDistance: 0 };
    return this;
  }

  start() {
    if (this.status === STATUS.READY) this.status = STATUS.PLAYING;
    return this;
  }

  /**
   * Advance one fixed step.
   * @param {number} dt seconds (use 1/60 in the browser loop)
   * @param {{dir?:{x:number,y:number}, target?:{x?:number,y?:number}, bark?: boolean}} input
   */
  update(dt, input = {}) {
    if (this.status !== STATUS.PLAYING) {
      // Keep the dog responsive on the ready/lost screens but freeze the clock.
      if (this.status === STATUS.READY) this.stepIdle(dt, input);
      return this;
    }
    this.world.time += dt;
    this.time += dt;
    if (this.timeLeft !== null) this.timeLeft = Math.max(0, this.level.time - this.time);
    this.stepDogAndFlock(dt, input);
    this.stepOutcome(dt);
    return this;
  }

  /** Ready screen: the animals keep moving, the clock does not run. */
  stepIdle(dt, input) {
    stepDog(this.dog, this.world, this.params, dt, input);
    if (this.dog.barkJustFired) this.stats.barks++;
    stepFlock(this.flockState, dt);
  }

  /** One playing step: dog, flock, metrics and stats. */
  stepDogAndFlock(dt, input) {
    const prevX = this.dog.x;
    const prevY = this.dog.y;
    stepDog(this.dog, this.world, this.params, dt, input);
    if (this.dog.barkJustFired) {
      this.stats.barks++;
      this.events.push({ type: 'bark', x: this.dog.x, y: this.dog.y });
    }
    this.stats.dogDistance += Math.hypot(this.dog.x - prevX, this.dog.y - prevY);

    stepFlock(this.flockState, dt);
    this.metrics = computeMetrics(this.sheep, this.world.pen);
    this.stats.peakInPen = Math.max(this.stats.peakInPen, this.metrics.inPen);
    let peakPanic = 0;
    for (const s of this.sheep) if (s.panic > peakPanic) peakPanic = s.panic;
    this.stats.peakPanic = Math.max(this.stats.peakPanic, peakPanic);
  }

  /** Win when the required sheep are held in the pen; lose when the clock runs out. */
  stepOutcome(dt) {
    if (this.metrics.inPen >= this.required) {
      this.holdTimer += dt;
      if (this.holdTimer >= this.params.holdTime) {
        this.status = STATUS.WON;
        this.events.push({ type: 'won' });
      }
    } else {
      this.holdTimer = 0;
    }
    if (this.status === STATUS.PLAYING && this.timeLeft !== null && this.timeLeft <= 0) {
      this.status = STATUS.LOST;
      this.events.push({ type: 'lost' });
    }
  }

  /** Snapshot for HUD / tests. */
  snapshot() {
    return {
      level: this.levelIndex + 1,
      name: this.level.name,
      mode: this.level.mode || 'campaign',
      status: this.status,
      timeless: this.timeLeft === null,
      timeLimit: this.level.time,
      sheep: this.sheep.length,
      inPen: this.metrics.inPen,
      required: this.required,
      timeLeft: this.timeLeft,
      holdProgress: clamp(this.holdTimer / this.params.holdTime, 0, 1),
      barkReady: this.dog.cooldown <= 0 ? 1 : 1 - this.dog.cooldown / this.dog.cooldownMax,
      barkBoost: this.dog.barkBoost,
      cohesion: this.metrics.cohesion,
      polarization: this.metrics.polarization,
      elongation: this.metrics.elongation,
      penCentre: penCentre(this.world.pen),
      dog: { x: this.dog.x, y: this.dog.y, h: this.dog.h, speed: this.dog.speed },
    };
  }
}

export { LEVELS };
