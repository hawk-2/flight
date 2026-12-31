import './kill-row.css';
import { roundClock, type RoundTimeline, type TimelineEvent } from '@roost/match/round-timeline';
import type { ReplayContext } from './context';
import { playerName, teamColor } from '@roost/match/players';
import { avatar, h } from '@roost/ui/dom';
import { glyph, type GlyphName } from '@roost/ui/glyphs';
import { gunToward } from '@roost/ui/icons';
import { s } from '@roost/ui/svg';
import { formatTime } from './duel-list';

export const HIGHLIGHTS: Record<string, { icon: GlyphName; label: string; tip: string }> = {
  ace: { icon: 'star', label: 'Ace', tip: 'One player killed the whole enemy team' },
  clutch: { icon: 'trophy', label: 'Clutch', tip: 'Won by the last player standing' },
  flawless: { icon: 'shield', label: 'Flawless', tip: 'Won without losing a player' },
  thrifty: { icon: 'economy', label: 'Thrifty', tip: 'Won with much cheaper gear' },
};

/** A head in a crosshair, for headshots. */
export function headshotIcon(): SVGSVGElement {
  return s('svg', { viewBox: '0 0 24 24', class: 'glyph', role: 'img', 'aria-label': 'Headshot' },
    s('circle', { cx: 12, cy: 12, r: 7.5 }), s('circle', { cx: 12, cy: 12, r: 3, fill: 'currentColor', stroke: 'none' }),
    s('path', { d: 'M12 1.5v6M12 16.5v6M1.5 12h6M16.5 12h6' }));
}

interface Tag { tip: string; icon?: GlyphName; text?: string }

function tagsOf(timeline: RoundTimeline, event: TimelineEvent, name: (id: string) => string): Tag[] {
  const tags: Tag[] = [];
  if (event.kind !== 'kill') return tags;
  if (event.first) tags.push({ icon: 'medal', tip: 'First kill of the round' });
  const avenged = event.trades === null ? undefined : timeline.events[event.trades]?.victim_id;
  if (event.trades !== null) tags.push({ icon: 'trade', tip: avenged ? `Traded ${name(avenged)}` : 'Trade' });
  if (event.streak > 1) tags.push({ text: event.streak >= 5 ? 'Ace' : `${event.streak}K`, tip: `Kill ${event.streak} of this round` });
  const clutch = timeline.clutches.find(c => c.won && c.player_id === event.player_id && event.t_ms > c.t_ms);
  if (clutch) tags.push({ icon: 'trophy', tip: `Won a 1v${clutch.enemies}` });
  return tags;
}

export interface KillRowOptions {
  /** Leave out the time and tags, for the feed over the map. */
  compact?: boolean;
  /** Shown before the time instead of the order of the death. */
  lead?: Node;
}

/** One line of a kill feed, drawn like the game's. It opens the duel behind it when there is one. */
export function killRow(context: Pick<ReplayContext, 'match' | 'catalog' | 'link' | 'route'>, timeline: RoundTimeline, event: TimelineEvent, options: KillRowOptions = {}): HTMLElement {
  const { match, catalog, route } = context;
  const name = (id: string) => playerName(match.players, id);
  const person = (id: string | null) => match.players.find(p => p.player_id === id);
  const who = (id: string, side: 'killer' | 'victim') => h('span', { class: `kill-who kill-${side}` }, avatar(catalog, person(id)), h('span', {}, name(id)));
  const color = (id: string | null) => teamColor(person(id)?.team) ?? 'var(--muted)';

  const killer = event.player_id;
  const parts: (Node | null)[] = [];
  if (event.kind === 'kill' && killer && event.victim_id) {
    parts.push(
      who(killer, 'killer'),
      event.assist_ids.length ? h('span', { class: 'kill-assists', 'data-tip': `Assist: ${event.assist_ids.map(name).join(', ')}` }, ...event.assist_ids.map(id => avatar(catalog, person(id)))) : null,
      h('span', { class: 'kill-how' }, event.weapon ? gunToward(catalog, event.weapon, 'right') : glyph('skull', 'Killed'), event.headshot ? headshotIcon() : null),
      who(event.victim_id, 'victim'));
  } else if (event.victim_id && event.kind === 'death') {
    parts.push(who(event.victim_id, 'killer'), h('span', { class: 'kill-how' }, glyph('skull')), h('span', { class: 'note' }, 'No killer'));
  } else {
    const [icon, text] = OTHER[event.kind] ?? ['info', event.kind];
    parts.push(killer ? who(killer, 'killer') : null, h('span', { class: 'kill-how kill-spike' }, glyph(icon)), h('span', {}, event.kind === 'plant' && event.site ? `${text} ${event.site}` : text));
  }

  const badge = h('span', { class: event.order === null ? 'kill-order' : 'kill-order kill-order-on' }, event.order === null ? null : String(event.order));
  badge.style.setProperty('--team', color(event.victim_id));
  const counts = Object.entries(event.alive);
  const body = [
    ...(options.compact ? [] : [options.lead ?? badge, h('span', { class: 'kill-time num' }, formatTime(roundClock(timeline, event.t_ms)))]),
    h('span', { class: 'kill-card' }, ...parts, options.compact ? null : h('span', { class: 'kill-tags' },
      ...tagsOf(timeline, event, name).map(tag => h('span', { class: 'kill-tag', 'data-tip': tag.tip }, tag.icon ? glyph(tag.icon, tag.tip) : tag.text!)))),
    ...(options.compact ? [] : [
      counts.length === 2 && !options.lead ? h('span', { class: 'kill-alive num', 'data-tip': 'Players left' }, counts.sort(([a], [b]) => a.localeCompare(b)).map(([, n]) => n).join('v')) : null,
    ]),
  ].filter((node): node is HTMLElement => !!node);

  const row = event.duel_id
    ? context.link({ page: 'duels', duel: event.duel_id }, { class: 'kill-row' }, ...body)
    : h('div', { class: 'kill-row' }, ...body);
  if (killer && event.kind === 'kill') row.style.setProperty('--killer', color(killer));
  if (route.player) row.classList.toggle('kill-other', ![killer, event.victim_id, ...event.assist_ids].includes(route.player));
  return row;
}

const OTHER: Partial<Record<TimelineEvent['kind'], [GlyphName, string]>> = {
  plant: ['bomb', 'Planted'], defuse: ['defuse', 'Defused'], explode: ['bomb', 'Exploded'], revive: ['heal', 'Revived'],
};

/** The same line as text, for tooltips and screen readers. */
export function describeEvent(context: Pick<ReplayContext, 'match'>, event: TimelineEvent): string {
  const name = (id: string | null) => (id ? playerName(context.match.players, id) : '');
  if (event.kind === 'kill') return `${name(event.player_id)} killed ${name(event.victim_id)}${event.weapon ? `, ${event.weapon}` : ''}${event.headshot ? ', headshot' : ''}`;
  if (event.kind === 'death') return `${name(event.victim_id)} died`;
  return `${event.kind === 'revive' ? 'Revived' : `Spike ${(OTHER[event.kind]?.[1] ?? event.kind).toLowerCase()}`}${event.player_id ? ` by ${name(event.player_id)}` : ''}`;
}
