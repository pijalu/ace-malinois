// Audio: everything is synthesised with WebAudio, so the game ships no audio
// assets. Calls are cheap and safe to fire many times per second.

export class Audio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.enabled = true;
    this.ready = false;
  }

  /** Must be called from a user gesture (browser autoplay policy). */
  unlock() {
    if (this.ready) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
    this.ready = true;
  }

  get t() {
    return this.ctx.currentTime;
  }

  /** A sharp, short bark: noise burst + pitched thump. */
  bark() {
    if (!this.ready || !this.enabled) return;
    const ctx = this.ctx;
    const t = this.t;

    // noise burst
    const len = Math.floor(ctx.sampleRate * 0.22);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const e = 1 - i / len;
      data[i] = (Math.random() * 2 - 1) * e * e;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1400, t);
    bp.frequency.exponentialRampToValueAtTime(420, t + 0.18);
    bp.Q.value = 1.1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.9, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t);

    // low thump
    const osc = ctx.createOscillator();
    const og = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(190, t);
    osc.frequency.exponentialRampToValueAtTime(80, t + 0.16);
    og.gain.setValueAtTime(0.32, t);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    osc.connect(og).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.22);
  }

  /** Sheep bleat when one is penned. */
  bleat(pitch = 1) {
    if (!this.ready || !this.enabled) return;
    const ctx = this.ctx;
    const t = this.t;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(430 * pitch, t);
    osc.frequency.linearRampToValueAtTime(360 * pitch, t + 0.34);
    lfo.frequency.value = 26;
    lfoGain.gain.value = 26;
    lfo.connect(lfoGain).connect(osc.frequency);
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 900;
    f.Q.value = 2.5;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.36);
    osc.connect(f).connect(g).connect(this.master);
    osc.start(t);
    lfo.start(t);
    osc.stop(t + 0.38);
    lfo.stop(t + 0.38);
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
