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
    this.el.timeLeft.textContent = String(t);
    this.el.timeLeft.classList.toggle('low', snap.timeLeft < 15);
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
      buttons: [['Back', 'title']],
    });
    void actions;
  }

  showWin(snap, isLastLevel, best) {
    const frac = snap.timeLeft / Math.max(1, snap.timeLimit);
    const stars = STARS(frac);
    this.showScreen('won', {
      title: 'Flock penned!',
      subtitle: `${snap.name} — ${snap.inPen}/${snap.required} sheep in ${(snap.timeLimit - snap.timeLeft).toFixed(1)}s`,
      body: `<div class="stars">${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}</div>
             <p class="best">${best ? `Best: ${best.time.toFixed(1)}s` : ''}</p>`,
      buttons: isLastLevel
        ? [
            ['Replay', 'replay', false],
            ['All levels', 'levels', true],
          ]
        : [
            ['All levels', 'levels', false],
            ['Next level', 'next', true],
          ],
    });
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
