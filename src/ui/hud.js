// DOM HUD: top bar (level, flock counter, clock), bark meter, hint line and the
// overlay screens (title, level select, win, lose, pause).

import { clamp } from '../core/vec2.js';

const STARS = (frac) => (frac >= 0.66 ? 3 : frac >= 0.38 ? 2 : 1);

export class HUD {
  constructor() {
    this.el = {
      levelNum: document.getElementById('level-num'),
      levelName: document.getElementById('level-name'),
      flockCount: document.getElementById('flock-count'),
      holdFill: document.getElementById('hold-fill'),
      timeLeft: document.getElementById('time-left'),
      hint: document.getElementById('hint'),
      barkBtn: document.getElementById('bark-btn'),
      barkFill: document.getElementById('bark-fill'),
      overlay: document.getElementById('overlay'),
      metricsBtn: document.getElementById('metrics-btn'),
      soundBtn: document.getElementById('sound-btn'),
      topbar: document.getElementById('hud-top'),
    };
    this.overlayKind = null;
  }

  update(snap, params) {
    if (!snap) return;
    this.el.levelNum.textContent = String(snap.level);
    this.el.levelName.textContent = snap.name;
    this.el.flockCount.textContent = `${snap.inPen}/${snap.required}`;
    this.el.holdFill.style.width = `${Math.round(snap.holdProgress * 100)}%`;
    this.el.flockCount.classList.toggle('done', snap.inPen >= snap.required);
    const t = Math.ceil(snap.timeLeft);
    this.el.timeLeft.textContent = snap.timeless ? '∞' : String(t);
    this.el.timeLeft.classList.toggle('low', !snap.timeless && snap.timeLeft < 15);
    this.el.timeLeft.setAttribute('aria-label', snap.timeless ? 'No time limit' : `${t} seconds remaining`);
    // bark meter fills as the cooldown recharges
    const ready = clamp(snap.barkReady, 0, 1);
    this.el.barkFill.style.height = `${Math.round(ready * 100)}%`;
    this.el.barkBtn.classList.toggle('ready', ready >= 1);
    this.el.barkBtn.classList.toggle('boosting', snap.barkBoost > 0.05);
    void params;
  }

  setSoundEnabled(enabled) {
    this.el.soundBtn.textContent = enabled ? '🔊' : '🔇';
    this.el.soundBtn.setAttribute('aria-label', enabled ? 'Mute sound' : 'Enable sound');
    this.el.soundBtn.setAttribute('aria-pressed', String(!enabled));
    this.el.soundBtn.title = enabled ? 'Mute sound' : 'Enable sound';
  }

  setHint(text) {
    this.el.hint.textContent = text || '';
    this.el.hint.classList.toggle('show', Boolean(text));
  }

  hideOverlay() {
    this.el.overlay.classList.remove('show');
    this.el.overlay.innerHTML = '';
    this.overlayKind = null;
  }

  /** Render a screen into the overlay. `buttons` are [label, action, primary?]. */
  showScreen(kind, { title, subtitle, body, buttons = [] }) {
    this.overlayKind = kind;
    this.el.overlay.innerHTML = `
      <div class="panel panel-${kind}">
        <h1>${title}</h1>
        ${subtitle ? `<p class="subtitle">${subtitle}</p>` : ''}
        ${body || ''}
        <div class="buttons">
          ${buttons
            .map(
              ([label, action, primary]) =>
                `<button class="btn${primary ? ' primary' : ''}" data-action="${action}">${label}</button>`,
            )
            .join('')}
        </div>
      </div>`;
    this.el.overlay.classList.add('show');
  }

  showTitle() {
    this.showScreen('title', {
      title: '<span class="logo-ace">ACE</span><span class="logo-sub">Malinois</span>',
      subtitle: 'A Belgian Malinois herding a flock of sheep into the pen.',
      body: `
        <ul class="controls">
          <li><b>Click / tap</b> the grass — Ace runs there</li>
          <li><b>Drag</b> — steer continuously · <b>Pinch / wheel</b> — zoom</li>
          <li><b>Space / BARK</b> — bark: the fear area grows, then recharges</li>
          <li><b>WASD / arrows</b> also steer · <b>R</b> restart · <b>P</b> pause</li>
        </ul>`,
      buttons: [
        ['Play', 'levels', true],
        ['Free Roam', 'free-roam', false],
        ['Zen', 'zen', false],
        ['Start level 1', 'play-0', false],
      ],
    });
  }

  showLevels(levels, progress, actions) {
    const cards = levels
      .map((lv, i) => {
        const unlocked = i <= progress.unlocked;
        const best = progress.best[lv.id];
        const stars = best ? '★'.repeat(STARS(best.frac)) + '☆'.repeat(3 - STARS(best.frac)) : '';
        return `
        <button class="level-card${unlocked ? '' : ' locked'}" data-action="play-${i}" ${unlocked ? '' : 'disabled'}>
          <span class="lv-num">${lv.id}</span>
          <span class="lv-name">${lv.name}</span>
          <span class="lv-meta">${lv.clusters.reduce((a, c) => a + c.n, 0)} sheep · ${lv.time}s</span>
          <span class="lv-stars">${unlocked ? stars : '🔒'}</span>
        </button>`;
      })
      .join('');
    this.showScreen('levels', {
      title: 'Choose the drive',
      subtitle: 'Every level adds sheep, tighter gates and new hazards.',
      body: `<div class="level-grid">${cards}</div>`,
      buttons: [
        ['Free Roam', 'free-roam', false],
        ['Zen', 'zen', false],
        ['Back', 'title'],
      ],
    });
    void actions;
  }

  showFreeRoam(config) {
    this.showScreen('free-roam', {
      title: 'Free Roam',
      subtitle: 'Choose your flock and pace. A zero-second clock means no time limit.',
      body: `<div class="mode-form">
        <label for="free-sheep"><span>Sheep</span><output id="free-sheep-value"></output></label>
        <input id="free-sheep" type="range" min="4" max="60" step="1" value="${config.sheepCount}">
        <label for="free-cohesion"><span>Flock cohesion</span><output id="free-cohesion-value"></output></label>
        <input id="free-cohesion" type="range" min="0" max="100" step="1" value="${Math.round(config.cohesion * 100)}">
        <label for="free-time"><span>Time limit</span><output id="free-time-value"></output></label>
        <input id="free-time" type="range" min="0" max="600" step="30" value="${config.timeLimit}">
        <p class="mode-note">High cohesion regroups faster. Zen uses a close flock and no clock.</p>
      </div>`,
      buttons: [
        ['Back', 'title', false],
        ['Start Free Roam', 'free-roam-start', true],
      ],
    });
    for (const input of this.el.overlay.querySelectorAll('input[type="range"]')) {
      input.addEventListener('input', () => this.syncFreeRoamOutputs());
    }
    this.syncFreeRoamOutputs();
  }

  syncFreeRoamOutputs() {
    const config = this.readFreeRoam();
    document.getElementById('free-sheep-value').textContent = `${config.sheepCount}`;
    document.getElementById('free-cohesion-value').textContent = `${Math.round(config.cohesion * 100)}%`;
    document.getElementById('free-time-value').textContent = config.timeLimit === 0 ? 'No limit' : `${config.timeLimit}s`;
  }

  readFreeRoam() {
    return {
      sheepCount: Number(document.getElementById('free-sheep').value),
      cohesion: Number(document.getElementById('free-cohesion').value) / 100,
      timeLimit: Number(document.getElementById('free-time').value),
    };
  }

  showWin(snap, isLastLevel, best) {
    const frac = snap.timeless ? 1 : snap.timeLeft / Math.max(1, snap.timeLimit);
    const stars = STARS(frac);
    const subtitle = snap.timeless
      ? `${snap.name} — ${snap.inPen}/${snap.required} sheep, at your own pace`
      : `${snap.name} — ${snap.inPen}/${snap.required} sheep in ${(snap.timeLimit - snap.timeLeft).toFixed(1)}s`;
    const body = snap.timeless
      ? '<p class="best">The meadow stays open whenever you want another drive.</p>'
      : `<div class="stars">${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}</div>
         <p class="best">${best ? `Best: ${best.time.toFixed(1)}s` : ''}</p>`;
    const campaignButtons = isLastLevel
      ? [['Replay', 'replay', false], ['All levels', 'levels', true]]
      : [['All levels', 'levels', false], ['Next level', 'next', true]];
    const buttons = snap.mode === 'campaign'
      ? campaignButtons
      : [['Title', 'title', false], ['Play again', 'replay', true]];
    this.showScreen('won', { title: 'Flock penned!', subtitle, body, buttons });
  }

  showLose(snap) {
    this.showScreen('lost', {
      title: "Time's up",
      subtitle: `${snap.inPen}/${snap.required} sheep made it into the pen.`,
      body: `<p class="tip">Tip: keep the flock together, then bark from behind to push the whole mass at once.</p>`,
      buttons: [
        ['All levels', 'levels', false],
        ['Try again', 'replay', true],
      ],
    });
  }

  showPause(snap) {
    this.showScreen('paused', {
      title: 'Paused',
      subtitle: `${snap.name} — ${snap.inPen}/${snap.required} sheep penned`,
      buttons: [
        ['Restart', 'replay', false],
        ['All levels', 'levels', false],
        ['Resume', 'resume', true],
      ],
    });
  }
}
