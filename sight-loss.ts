/** Flashes and concusses in a duel: the view goes white for whoever was blinded, and a label says who can't see. */
import './sight-loss.css';
import type { Catalog } from '@roost/match/catalog';
import { blindness, concussed } from './map/utility';
import type { DuelClip, Utility } from '@roost/match/types';
import { avatar, h } from '@roost/ui/dom';
import { glyph } from '@roost/ui/glyphs';

/** Never all white: the point is to see what the fight looked like, and that they couldn't. */
const WHITEST = 0.93;

export function mountSightLoss(stage: HTMLElement, clip: DuelClip, utility: Utility | null | undefined, catalog: Catalog): { update(time: number, over: boolean): void } {
  if (!utility) return { update: () => {} };
  const white = h('div', { class: 'sight-white', 'aria-hidden': 'true', hidden: true });
  // First in the stage, so the buttons stay on top of it.
  stage.prepend(white);
  const who = h('div', { class: 'sight-who' });
  stage.append(who);
  const labels = clip.players.flatMap(player => ([['eyeOff', 'Blinded', blindness], ['alert', 'Concussed', (...at: Parameters<typeof concussed>) => Number(concussed(...at))]] as const).map(([icon, text, strength]) => {
    const label = h('span', { hidden: true }, avatar(catalog, player), glyph(icon), text);
    who.append(label);
    return { label, on: (t: number) => strength(utility, player.player_id, t) > 0 };
  }));
  return {
    update(time, over) {
      const blind = over ? 0 : blindness(utility, clip.subject_id, time);
      white.hidden = blind <= 0;
      white.style.opacity = String(blind * WHITEST);
      for (const { label, on } of labels) label.hidden = over || !on(time);
    },
  };
}
