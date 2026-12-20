// Idle life: what an animal does when nothing is happening.
//
// Pure, seeded, dt-driven state machines with no DOM and no clock of their own,
// so the repertoire can be asserted headless (tests/sim.test.mjs) and the
// renderer only has to ask "which pose is it in?". Each animal commits to a pose
// for seconds at a time — that dwell is what makes an idle flock read as alive
// instead of as sprite flicker.

import { makeRng } from '../core/vec2.js';

/** Speed (world units/s) above which an animal is considered to be moving. */
const MOVE_ON = 16;
const MOVE_OFF = 9;
/**
 * Sheep never fully stop in the flock model: a calm flock still ambles at about
 * `speedSheep * calmSpeed` (~23 u/s), so their thresholds sit above that amble,
 * and only mud or a stand-still drops a sheep below `SHEEP_REST_MAX`.
 */
const SHEEP_MOVE_OFF = 26;
/** Any visible translation stands a lying sheep up; calm ambling is ~23 u/s. */
const SHEEP_REST_MAX = 1;
/** Seconds of stillness before the run cycle is allowed to end. */
const SETTLE = 0.22;

/** Weighted choice helper: picks from `table` of [pose, weight] pairs. */
function pick(rng, table) {
  let total = 0;
  for (const [, w] of table) total += w;
  let roll = rng() * total;
  for (const [pose, w] of table) {
    roll -= w;
    if (roll <= 0) return pose;
  }
  return table[table.length - 1][0];
}

// ----------------------------------------------------------------------- dog

/** Seconds an idle dog holds each pose. */
const DOG_DWELL = {
  stand: [1.5, 3.0],
  sit: [4.0, 9.0],
  look: [2.0, 4.0],
  lie: [6.0, 12.0],
  sleep: [6.0, 14.0],
  sleep2: [4.0, 9.0],
  clean: [3.0, 6.0],
  scratch: [2.0, 3.0],
  sniff: [2.0, 4.0],
  bark: [0.32, 0.32],
};

/** What the dog may do next, per current pose. */
const DOG_NEXT = {
  stand: [
    ['sit', 5],
    ['sniff', 2.5],
    ['look', 2],
  ],
  sit: [
    ['look', 3.5],
    ['lie', 3],
    ['clean', 2],
    ['scratch', 2],
    ['stand', 1],
  ],
  look: [
    ['sit', 3],
    ['stand', 3],
    ['lie', 2],
  ],
  lie: [
    ['sleep', 5],
    ['sleep2', 2.5],
    ['stand', 3],
  ],
  sleep: [
    ['sleep2', 2],
    ['stand', 4],
  ],
  sleep2: [
    ['sleep', 1.5],
    ['stand', 3],
  ],
  clean: [
    ['sit', 2.5],
    ['stand', 2],
  ],
  scratch: [['sit', 1]],
  sniff: [
    ['stand', 4],
    ['sit', 3],
  ],
  run: [['stand', 1]],
};

/** The whole idle repertoire, walked one pose at a time by the 'ooo' cheat. */
const DOG_SHOWCASE = ['stand', 'sit', 'look', 'sniff', 'scratch', 'clean', 'lie', 'sleep', 'sleep2', 'bark'];
/** Seconds of sustained movement that cancel the tour (a coasting dog stops). */
const SHOWCASE_CANCEL = 0.5;

/**
 * The Malinois' idle repertoire: stand, sit, look around, sniff, lie down,
 * sleep (twitching) or doze with a hind foot in the air, groom itself, scratch,
 * plus a one-shot bark pose that returns to whatever it was doing. Movement
 * cancels any idle pose immediately.
 */
export class DogLife {
  constructor(seed = 1) {
    this.rng = makeRng(seed);
    this.pose = 'stand';
    this.timer = 0;
    this.dwell = 1.4;
    this.prevPose = 'stand';
    this.barkTimer = 0;
    this.still = 0;
    this.showQueue = null;
    this.showHold = 0;
    this.showTimer = 0;
    this.showMove = 0;
  }

  /** One-shot bark pose (the game fires this when the dog actually barks). */
  bark() {
    this.barkTimer = DOG_DWELL.bark[1];
  }

  /** Force a pose (used when the level is won: the dog sits and waits). */
  force(pose) {
    this.pose = pose;
    this.timer = 0;
    this.dwell = this.rng.range(...DOG_DWELL[pose]);
  }

  /** Easter egg ('ooo' typed in game): tour every idle pose, `hold` s each. */
  startShowcase(hold = 2.4) {
    this.showQueue = DOG_SHOWCASE.slice();
    this.showHold = hold;
    this.showTimer = 0;
    this.showNext();
  }

  /** Swap in the tour's next pose; a stopped tour hands control back to the FSM. */
  showNext() {
    if (!this.showQueue.length) {
      this.showQueue = null;
      this.setPose('stand');
      return;
    }
    this.force(this.showQueue.shift());
    // force() reads DOG_DWELL, whose bark entry is 0.32 s; hold the pose for the
    // full tour beat instead, or the FSM would cut it short.
    this.dwell = this.showHold + 1;
  }

  /** One-shot bark window; returns true when the bark owns this tick. */
  updateBark(dt) {
    if (this.barkTimer <= 0) return false;
    this.barkTimer -= dt;
    if (this.pose !== 'bark') {
      this.prevPose = this.pose;
      this.pose = 'bark';
      this.timer = 0;
    }
    if (this.barkTimer > 0) return true;
    this.setPose(this.prevPose === 'bark' ? 'stand' : this.prevPose);
    return true;
  }

  /** Advance the pose tour; returns true when the tour owns this tick. */
  updateShowcase(dt, speed) {
    if (!this.showQueue) return false;
    // Movement outranks the tour, but only once it is sustained: the dog is
    // usually still coasting to a stop when the tour starts.
    this.showMove = speed > MOVE_ON ? this.showMove + dt : 0;
    if (this.showMove > SHOWCASE_CANCEL) {
      this.showQueue = null;
      return false;
    }
    this.showTimer += dt;
    if (this.showTimer >= this.showHold) {
      this.showTimer = 0;
      this.showNext();
    }
    return true;
  }

  update(dt, speed) {
    if (this.updateBark(dt)) return this.pose;
    if (this.updateShowcase(dt, speed)) return this.pose;

    if (speed > MOVE_ON) {
      this.still = 0;
      if (this.pose !== 'run') {
        this.pose = 'run';
        this.timer = 0;
      }
      return this.pose;
    }

    this.still += dt;
    if (this.pose === 'run') {
      if (this.still < SETTLE) return this.pose;
      if (speed > MOVE_OFF) return this.pose;
      this.setPose('stand');
      return this.pose;
    }

    this.timer += dt;
    if (this.timer >= this.dwell) this.setPose(pick(this.rng, DOG_NEXT[this.pose] || DOG_NEXT.stand));
    return this.pose;
  }

  setPose(pose) {
    this.pose = pose;
    this.timer = 0;
    const range = DOG_DWELL[pose] || DOG_DWELL.stand;
    this.dwell = this.rng.range(range[0], range[1]);
  }
}

// --------------------------------------------------------------------- sheep

function canSheepLie(speed, panic) {
  return speed <= SHEEP_REST_MAX && panic <= 0.12;
}

const SHEEP_DWELL = {
  stand: [1.0, 2.5],
  graze: [5.0, 12.0],
  look: [2.0, 4.0],
  lie: [8.0, 16.0],
};

const SHEEP_NEXT = {
  stand: [
    ['graze', 6],
    ['look', 3],
    ['lie', 1],
  ],
  graze: [
    ['look', 5.5],
    ['lie', 2.5],
    ['stand', 2],
  ],
  look: [
    ['graze', 5],
    ['lie', 2.5],
    ['stand', 2.5],
  ],
  lie: [
    ['graze', 6],
    ['look', 4],
  ],
  run: [['stand', 1]],
};

/**
 * Sheep idle life: graze (head down, chewing), look up and chew the cud, lie
 * down and rest. Panic or any real movement drops straight back into the run
 * cycle; a nearby dog makes a lying sheep get up.
 */
export class SheepLife {
  constructor(seed = 1) {
    this.rng = makeRng(seed);
    this.pose = 'graze';
    this.timer = 0;
    this.dwell = this.rng.range(...SHEEP_DWELL.graze);
    this.still = 0;
    this.alert = 0;
  }

  /** The dog is close: stand up and look alert for a moment. */
  disturbed() {
    if (this.pose === 'lie' || this.pose === 'graze') this.setPose('look');
    this.alert = 1.2;
  }

  update(dt, speed, panic = 0) {
    if (this.alert > 0) this.alert -= dt;

    if (speed > SHEEP_MOVE_OFF || panic > 0.12) {
      this.still = 0;
      if (this.pose !== 'run') {
        this.pose = 'run';
        this.timer = 0;
      }
      return this.pose;
    }

    this.still += dt;
    if (this.pose === 'run') {
      if (this.still < SETTLE) return this.pose;
      if (speed > SHEEP_MOVE_OFF) return this.pose;
      this.setPose('stand');
      return this.pose;
    }

    const canLie = canSheepLie(speed, panic);
    if (this.pose === 'lie' && !canLie) {
      this.setPose('stand');
      return this.pose;
    }

    this.timer += dt;
    if (this.timer >= this.dwell) this.setPose(this.nextPose(canLie));
    return this.pose;
  }

  /** Weighted pick; filter lying out before the transition, not a frame later. */
  nextPose(canLie) {
    const table = SHEEP_NEXT[this.pose] || SHEEP_NEXT.stand;
    return pick(this.rng, canLie ? table : table.filter(([pose]) => pose !== 'lie'));
  }

  setPose(pose) {
    this.pose = pose;
    this.timer = 0;
    const range = SHEEP_DWELL[pose] || SHEEP_DWELL.stand;
    this.dwell = this.rng.range(range[0], range[1]);
  }
}
