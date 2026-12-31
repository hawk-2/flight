/** What matters while shots are being fired, on the 3D view: how slowly it plays, and whether the player is moving too fast to hit. */
import { MOVING_MPS, speedAt } from './movement';
import type { ShotMark } from './crosshair';
import { EFFECT_MS } from './scene';
import type { Playback } from './state';
import type { DuelClip } from '@roost/match/types';
import { h } from '@roost/ui/dom';
import { glyph } from '@roost/ui/glyphs';
import './fight-hud.css';

/** Running with a rifle fills the bar. */
const RUN_MPS = 5.4;

export function mountFightHud(stage: HTMLElement, clip: DuelClip, shots: readonly ShotMark[], playback: Playback): { update(over: boolean): void } {
  const pace = h('span', { class: 'fh-pace num', hidden: true });
  const speed = h('span', { class: 'num' });
  const bar = h('i');
  const limit = h('b');
  limit.style.left = `${(100 * MOVING_MPS) / RUN_MPS}%`;
  const said = h('span', { class: 'fh-said' });
  const meter = h('div', { class: 'fh-move' }, glyph('footprints'), h('div', { class: 'fh-body' }, h('div', { class: 'fh-row' }, speed, said), h('div', { class: 'fh-bar' }, bar, limit)));
  const root = h('div', { class: 'fh', 'aria-hidden': 'true', hidden: true }, meter, pace);
  stage.append(root);
  const track = clip.tracks[clip.subject_id];
  // Guns that are fine on the move don't get a warning.
  const matters = shots.some(shot => shot.moving !== null);
  return {
    update(over) {
      const { time } = playback.state;
      const slow = !!playback.pace && playback.pace(time) < 1;
      const mps = matters ? speedAt(track, time) : null;
      root.hidden = over || !slow;
      if (root.hidden) return;
      const rate = playback.rate();
      pace.hidden = rate >= 1;
      pace.textContent = `${rate}× speed`;
      meter.hidden = mps === null;
      if (mps === null) return;
      const moving = mps > MOVING_MPS;
      meter.classList.toggle('fh-moving', moving);
      speed.textContent = `${mps.toFixed(1)} m/s`;
      bar.style.width = `${Math.min(100, (100 * mps) / RUN_MPS)}%`;
      const shot = shots.find(s => time >= s.t_ms && time < s.t_ms + EFFECT_MS);
      said.textContent = shot?.moving && shot.stray !== null ? `${shot.stray.toFixed(1)} heads off` : moving ? 'Moving' : 'Still';
    },
  };
}
