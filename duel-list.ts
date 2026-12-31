import { EMPTY_CATALOG, type Catalog } from '@roost/match/catalog';
import { playerName } from '@roost/match/players';
import type { Insights, Match } from '@roost/match/types';
import { atEnd, avatar, h, segmented } from '@roost/ui/dom';
import { glyph } from '@roost/ui/glyphs';
import { gunToward } from '@roost/ui/icons';
import './duel-list.css';

export type DuelSummary = Match['duels'][number];
export type DuelSort = 'importance' | 'time';
export type DuelFilter = 'all' | 'won' | 'lost';
const SORT_KEY = 'duel-list-sort';

export function formatTime(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
/** How the duel went for `playerId`. */
export function duelResult(duel: DuelSummary, playerId = duel.subject_id): 'Won' | 'Lost' | 'No kill' {
  if (duel.winner_id === playerId) return 'Won';
  if (duel.winner_id === duel.subject_id || duel.winner_id === duel.opponent_id) return 'Lost';
  return 'No kill';
}
export function sortDuels(duels: readonly DuelSummary[], order: DuelSort): DuelSummary[] {
  return [...duels].sort((a, b) => order === 'importance'
    ? b.importance - a.importance || a.key_ms - b.key_ms
    : a.key_ms - b.key_ms);
}
export function filterDuels(duels: readonly DuelSummary[], filter: DuelFilter, playerId: string | null): DuelSummary[] {
  if (!playerId || filter === 'all') return [...duels];
  return duels.filter(duel => duelResult(duel, playerId) === (filter === 'won' ? 'Won' : 'Lost'));
}
/** Who to draw on the left: the focused player, else whoever won, as in the game's kill feed. */
export function duelOrder(duel: DuelSummary, focus: string | null): [left: string, right: string] {
  const left = focus === duel.subject_id || focus === duel.opponent_id ? focus : duel.winner_id;
  return left === duel.opponent_id ? [duel.opponent_id, duel.subject_id] : [duel.subject_id, duel.opponent_id];
}
/** The last gun each player fired in each duel, keyed "duel player". */
export function duelGuns(shots: Insights['shots']): Map<string, string> {
  const guns = new Map<string, string>();
  for (const shot of shots) guns.set(`${shot.duel_id} ${shot.player_id}`, shot.weapon);
  return guns;
}

export interface DuelListOptions {
  match: Pick<Match, 'duels' | 'players'>;
  /** The player whose wins and losses to show. */
  focus: string | null;
  guns?: Map<string, string>;
  catalog?: Catalog;
  onSelect(duel: DuelSummary): void;
}

export interface DuelList { select(duelId: string): void; destroy(): void }

export function mountDuelList(slot: HTMLElement, { match, focus, guns = new Map(), catalog = EMPTY_CATALOG, onSelect }: DuelListOptions): DuelList {
  let sort: DuelSort = 'importance';
  try { if (localStorage.getItem(SORT_KEY) === 'time') sort = 'time'; } catch { /* Storage may be unavailable. */ }
  let filter: DuelFilter = 'all';
  let selected = '';
  let shown: DuelSummary[] = [];

  const go = (by: 1 | -1) => {
    const at = shown.findIndex(d => d.duel_id === selected);
    const next = shown[at < 0 ? (by > 0 ? 0 : -1) : at + by];
    if (next) onSelect(next);
  };
  const previous = h('button', { type: 'button', 'aria-label': 'Previous duel', 'data-tip': 'Previous duel', click: () => go(-1) }, glyph('left'));
  const next = h('button', { type: 'button', 'aria-label': 'Next duel', 'data-tip': 'Next duel', click: () => go(1) }, glyph('right'));
  const place = h('span', { class: 'duel-place num' });
  const list = h('ol', { class: focus ? 'duel-list with-marks' : 'duel-list' });

  const person = (playerId: string, lost: boolean) => {
    const face = avatar(catalog, match.players.find(p => p.player_id === playerId));
    if (lost) face.classList.add('beaten');
    return face;
  };

  const row = (duel: DuelSummary) => {
    const [left, right] = duelOrder(duel, focus);
    const name = (id: string) => playerName(match.players, id);
    const result = duelResult(duel, left);
    const gun = duel.winner_id && guns.get(`${duel.duel_id} ${duel.winner_id}`);
    const outcome = result === 'No kill' ? `${name(left)} against ${name(right)}, no kill`
      : `${name(left)} ${result === 'Won' ? 'beat' : 'lost to'} ${name(right)}${gun ? `, ${gun}` : ''}`;
    const mark = !focus ? null
      : result === 'Won' ? h('span', { class: 'duel-mark won' }, glyph('check'))
      : result === 'Lost' ? h('span', { class: 'duel-mark lost' }, glyph('close'))
      : h('span', { class: 'duel-mark' }, '–');
    const button = h('button', { type: 'button', 'data-duel': duel.duel_id, 'aria-label': `Round ${duel.round ?? 'unknown'}, ${formatTime(duel.key_ms)}: ${outcome}`, click: () => onSelect(duel) },
      h('span', { class: 'duel-when num' }, `R${duel.round ?? '?'}`, h('small', {}, formatTime(duel.key_ms))),
      person(left, result === 'Lost'),
      h('span', { class: 'duel-gun' }, result === 'No kill' ? 'no kill' : gunToward(catalog, gun || null, result === 'Won' ? 'right' : 'left')),
      person(right, result === 'Won'),
      mark);
    return h('li', {}, button);
  };

  const mark = (scroll: boolean) => {
    const at = shown.findIndex(d => d.duel_id === selected);
    place.textContent = `${at < 0 ? '–' : at + 1} / ${shown.length}`;
    atEnd(previous, at <= 0);
    atEnd(next, at === shown.length - 1);
    for (const button of Array.from(list.querySelectorAll('button'))) {
      if (button.dataset.duel !== selected) { button.removeAttribute('aria-current'); continue; }
      button.setAttribute('aria-current', 'true');
      if (!scroll) continue;
      // Scroll the list only. scrollIntoView would move the page as well.
      const box = list.getBoundingClientRect();
      const item = button.getBoundingClientRect();
      if (item.top < box.top || item.bottom > box.bottom) list.scrollTop += item.top - box.top - (box.height - item.height) / 2;
      if (item.left < box.left || item.right > box.right) list.scrollLeft += item.left - box.left - (box.width - item.width) / 2;
    }
  };
  const render = () => {
    shown = sortDuels(filterDuels(match.duels, filter, focus), sort);
    list.replaceChildren(...shown.map(row));
    if (!shown.length) list.append(h('li', { class: 'status' }, 'None'));
    mark(true);
  };

  const sorts = segmented<DuelSort>('Order', [
    { value: 'importance', label: 'Most important first', icon: glyph('star'), iconOnly: true },
    { value: 'time', label: 'In match order', icon: glyph('clock'), iconOnly: true },
  ], sort, value => {
    sort = value;
    try { localStorage.setItem(SORT_KEY, value); } catch { /* Sorting still works without storage. */ }
    render();
  });
  const filters = focus ? segmented<DuelFilter>('Result', [
    { value: 'all', label: 'All' }, { value: 'won', label: 'Won' }, { value: 'lost', label: 'Lost' },
  ], filter, value => { filter = value; render(); }) : null;

  list.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const buttons = Array.from(list.querySelectorAll('button'));
    const index = buttons.findIndex(button => button === document.activeElement);
    if (index < 0) return;
    event.preventDefault();
    buttons[Math.max(0, Math.min(buttons.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))].focus();
  });

  const wrapper = h('div', { class: 'duel-list-panel' },
    h('div', { class: 'duel-tools' }, h('div', { class: 'duel-step' }, previous, place, next), filters, sorts), list);
  slot.replaceChildren(wrapper);
  render();
  return {
    select(duelId) { selected = duelId; mark(true); },
    destroy() { if (wrapper.parentNode === slot) wrapper.remove(); },
  };
}
