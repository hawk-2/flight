/** How a duel ended, on its last frame: won or lost for whoever is being viewed, who killed whom, and what decided it. */
import './duel-result.css';
import { resultFor, whatDecided, type DuelEnd, type DuelSide } from './duel';
import type { Catalog } from '@roost/match/catalog';
import { playerName } from '@roost/match/players';
import type { Player } from '@roost/match/types';
import { avatar, h } from '@roost/ui/dom';
import { glyph } from '@roost/ui/glyphs';
import { gunToward } from '@roost/ui/icons';
import { headshotIcon } from './kill-row';

export interface DuelResult {
  /** `down` is where the dead opponent's head is on the view, or null when it can't be seen. */
  update(over: boolean, down: { x: number; y: number } | null): void;
}

/** Adds the result to the 3D view, hidden until the duel is over. */
export function mountDuelResult(stage: HTMLElement, end: DuelEnd, viewer: string, sides: readonly DuelSide[], players: readonly Player[], catalog: Catalog): DuelResult {
  const result = resultFor(end, viewer);
  const name = (id: string) => playerName(players, id);
  const person = (id: string) => [avatar(catalog, players.find(p => p.player_id === id)), h('span', {}, name(id))];
  const reasons = whatDecided(end, sides, name);
  const glow = h('div', { class: `dr-glow${result ? ` dr-${result}` : ''}`, 'aria-hidden': 'true', hidden: true });
  const card = h('div', { class: `dr-card${result ? ` dr-${result}` : ''}`, role: 'status' });
  const verdict = result === 'won' ? 'Won' : sides.some(side => side.playerId === end.killer_id) ? 'Lost' : 'Died';
  const content = [
    result ? h('strong', { class: 'dr-verdict' }, glyph(result === 'won' ? 'trophy' : 'skull'), verdict) : null,
    h('div', { class: 'dr-kill' },
      ...(end.killer_id ? [...person(end.killer_id), gunToward(catalog, end.weapon, 'right'), end.headshot ? headshotIcon() : null] : [glyph('skull')]),
      h('span', { class: 'dr-victim' }, ...person(end.victim_id))),
    reasons.length ? h('ul', { class: 'dr-why' }, ...reasons.map(reason => h('li', {}, reason))) : null,
  ].filter(node => node !== null);
  const marker = h('span', { class: 'dr-down', 'aria-hidden': 'true', hidden: true }, glyph('skull'));
  stage.append(glow, marker, card);
  card.hidden = true;

  let shown = false;
  return {
    update(over, down) {
      if (over !== shown) {
        shown = over;
        card.hidden = glow.hidden = !over;
        card.replaceChildren(...(over ? content : []));
      }
      marker.hidden = !over || !down;
      if (over && down) marker.style.translate = `${down.x.toFixed(1)}px ${down.y.toFixed(1)}px`;
    },
  };
}
