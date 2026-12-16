// Quips: the game's sense of humour. Short lines shown on the hint line when
// nothing else needs saying — while the flock dawdles, after a bark, or just to
// point out that a mouse has moved in.
//
// Presentation only: nothing here touches the simulation, and every kind has its
// own cooldown so the jokes can never spam.

const LINES = {
  idle: [
    'Ace is sitting this one out. Literally.',
    'The flock has decided this is a picnic, not a drive.',
    'Somewhere, a sheep is winning an argument with a tuft of grass.',
    'Ace: "I could herd them. I am choosing not to."',
    'Still waiting. The sheep are getting suspiciously comfortable.',
    'Tap the grass. Any grass. Terroir of your choice.',
    'Rumour has it the pen is nice this time of year.',
  ],
  bark: [
    'Woof. That is dog for "excuse me".',
    'Ace barks in paragraphs. Sheep only read the first line.',
    'That bark moved 3 sheep and 1 mouse.',
    'Bark delivered. Cooldown reloading.',
    'The birds have filed a noise complaint.',
    'Ace has never met a silence he could not improve.',
  ],
  ambient: [
    'A mouse just booked a burrow near the flock.',
    'The butterflies are useless at herding, but very pretty.',
    'The birds keep score. Nobody knows whose.',
    'A mouse watched the whole drive from a safe distance.',
    'Somewhere in the grass, a mouse is taking notes.',
  ],
  progress: [
    'Half a flock is still a flock. Probably.',
    'Look at them go. Group project energy.',
    'The straggler has been named and will be discussed later.',
    'Sheep in the pen: progress. Sheep on the dog: less so.',
  ],
};

/** Default cooldown per kind, milliseconds. */
const COOLDOWN = {
  idle: 14000,
  bark: 17000,
  ambient: 26000,
  progress: 21000,
};

export class Quipper {
  constructor() {
    this.lastAt = {};
    this.lastLine = {};
  }

  /** A fresh line for `kind`, or null while that kind is cooling down. */
  next(kind, now = Date.now()) {
    const pool = LINES[kind];
    if (!pool) return null;
    const cool = COOLDOWN[kind] || 15000;
    if (this.lastAt[kind] && now - this.lastAt[kind] < cool) return null;
    let line = pool[Math.floor(Math.random() * pool.length)];
    if (pool.length > 1 && line === this.lastLine[kind]) {
      line = pool[(pool.indexOf(line) + 1) % pool.length];
    }
    this.lastAt[kind] = now;
    this.lastLine[kind] = line;
    return line;
  }
}

export { LINES };
