import './overview.css';
import { teams } from '@roost/match/match-facts';
import { phaseWords, roleOf, roleText } from '@roost/match/plays';
import { deadAt, openingTime, roundClock, roundTimelines, timelineAt, type RoundTimeline, type TimelineEvent } from '@roost/match/round-timeline';
import type { ReplayContext } from './context';
import { contentBox, drawMarker, drawMinimap, fitMap, GRID, INK, MUTED, SHOT, TEXT, type MapLayer } from './map/minimap';
import { drawCross, drawSpike } from './map/position-map';
import { headingOnMinimap, minimapPoint } from './map/projection';
import { between, ease, frameOn, throughCamera, wholeMap, zoomSquare, type Camera } from './map/camera';
import { drawBlinded, drawConcussed, drawGround, drawMovers, type UtilityLook } from './map/draw-utility';
import { drawBetterSpots, drawMarks, drawSeen } from './map/marks';
import { blindness, concussed } from './map/utility';
import { playerName, teamColor } from '@roost/match/players';
import { Playback } from './state';
import { mountMapStage, type Inset } from './map-stage';
import type { Cast, FindingMark, Insights, Overview, Place, Report, Utility } from '@roost/match/types';
import { atEnd, avatar, h, segmented } from '@roost/ui/dom';
import { glyph, type GlyphName } from '@roost/ui/glyphs';
import { weaponIcon } from '@roost/ui/icons';
import { formatTime } from './duel-list';
import { killRow } from './kill-row';
import {
  eventAge, fitView, gridStep, hitTest, resolvePlayers, samplePlayer, sampleTrail, screenToWorld, summaryLabel,
  visibleMarkers, worldBounds, worldToScreen, yawToScreenDir,
  HIT_RADIUS_PX, type Point, type ScreenMarker, type View,
} from '@roost/match/tracks';

const SPEEDS = ['1', '2', '4', '8'];
const SEEK_STEP_MS = 5000;
const FEED_LENGTH = 5;
/** The spike goes off this long after it is planted. */
const FUSE_MS = 45_000;
/** While playing, jump from this long after a round ends to this long before the next one goes live. */
const AFTER_ROUND_MS = 3000;
const BEFORE_LIVE_MS = 3000;

const RESULTS: Record<string, GlyphName> = { elimination: 'skull', defuse: 'defuse', detonate: 'bomb', time: 'clock' };

export interface OverviewData {
  overview: Overview;
  insights: Insights | null;
  report: Report | null;
  /** Minimap to draw on. Without one the players move over a grid. */
  map: MapLayer | null;
  /** Agent icons by player id. */
  icons: Map<string, HTMLImageElement>;
  /** The picture for a cast, if there is one. */
  castIcon: (cast: Pick<Cast, 'player_id' | 'slot'>) => HTMLImageElement | undefined;
  /** What abilities put on the map. */
  utility?: Utility | null;
}

export interface OverviewState { time: number; playing: boolean; speed: number }

/** What to zoom in on. The players are followed as they move. */
export interface Focus { ids: readonly string[]; places?: readonly Place[] }

export interface OverviewOptions {
  start?: Partial<OverviewState>;
  /** The replay moved to another round, or to before the first (null). */
  onRound?(t: number, round: number | null): void;
  /** After each step while playing, with the time before it. */
  onTick?(before: number): void;
  /** A fight on the map was clicked. */
  onDuel?(duelId: string): void;
  /** Someone else says what to watch: clicks on the map and the round keys do nothing, and whoever it follows stands out. */
  guided?: boolean;
  /** The part of the map covered by panels, in px. What's watched is framed in the rest. Read at each zoom and when the map changes size. */
  inset?(): Inset;
  /** Goes above the rounds. */
  strip?: HTMLElement;
  /** Goes after play and the round buttons. */
  next?: Node;
  /** Goes before the other options. */
  toggle?: Node;
}

export interface OverviewView {
  root: HTMLElement;
  /** The map with both teams. */
  main: HTMLElement;
  playback: Playback;
  state(): OverviewState;
  /** Zoom in on something, or back out to the whole map. Resolves on arrival, or when another zoom takes over. */
  zoomTo(focus: Focus | null, ms: number): Promise<void>;
  /** Where a player's marker is, in px from the top left of the window. */
  whereIs(playerId: string): Point;
  /** What a finding points at, drawn until the next call. */
  mark(marks: readonly FindingMark[]): void;
  /** Leaves the keyboard to whatever covers the map. */
  suspend(on: boolean): void;
  /** After a picture it was waiting for has loaded. */
  redraw(): void;
  destroy(): void;
}

/** The whole match from above: a map, both teams, a kill feed and a timeline split into rounds. */
export function mountOverview(slot: HTMLElement, context: ReplayContext, data: OverviewData, options: OverviewOptions = {}): OverviewView {
  const { match, catalog } = context;
  const { overview, insights, map } = data;
  const focus = context.route.player;
  const mapSlot = h('div', {});
  let zoomedIn = false;
  const view = mountMapStage(mapSlot, { match, playerId: focus }, data, {
    start: options.start, guided: options.guided, inset: options.inset,
    onTick: before => {
      const line = timelineAt(timelines, before);
      const next = line && timelines[timelines.indexOf(line) + 1];
      const now = playback.state.time;
      options.onTick?.(before);
      // Only ever forward, or two rounds that touch would send it back and forth.
      if (playback.state.time === now && next && !zoomedIn && next.live_ms !== null && openingTime(next, BEFORE_LIVE_MS) > now && before < line.end_ms + AFTER_ROUND_MS && now >= line.end_ms + AFTER_ROUND_MS) jump(next);
    },
  });
  const { root: stage, canvas, playback, timelines } = view;
  const [left, right] = teams(match.players);
  const strangers = match.players.filter(p => p.team !== left && p.team !== right);
  const roundNow = () => timelineAt(timelines, playback.state.time);
  let showCasts = true;
  let suspended = false;

  // ---------- page ----------

  canvas.tabIndex = 0;
  stage.classList.add('ov-stage');
  if (map) {
    const box = contentBox(map);
    stage.style.setProperty('--ratio', String((box.right - box.left) / (box.bottom - box.top)));
  }
  const title = h('strong', {});
  const clock = h('span', { class: 'ov-clock' });
  const playTitle = h('span', { class: 'ov-play-title' });
  const part = h('span', { class: 'ov-part' });
  /** Players left on each side, for when the teams aren't listed beside the map. */
  const alive = h('span', { class: 'ov-alive num' });
  const hud = h('div', { class: 'ov-hud' }, title, clock, options.guided ? alive : playTitle, options.guided ? null : part);
  const plays = new Map(data.report?.rounds.map(r => [r.round, r.play ?? null]));
  const phases = h('div', { class: 'ov-phases', role: 'group', 'aria-label': 'The play', hidden: true });
  const feed = h('ol', { class: 'ov-feed kill-list', 'aria-label': 'Kill feed' });

  const rows = new Map<string, { row: HTMLButtonElement; gun: HTMLElement; kills: HTMLElement }>();
  const counts = new Map<string, HTMLElement>();
  const squad = (team: string | undefined, side: 'left' | 'right') => {
    const members = match.players.filter(p => (team ? p.team === team : side === 'left'));
    if (team && side === 'right') members.push(...strangers);
    const count = h('span', { class: 'ov-count', 'aria-hidden': 'true' });
    if (team) counts.set(team, count);
    return h('div', { class: `ov-squad ov-${side}`, role: 'group', 'aria-label': team ?? 'Players' },
      team && timelines.length ? h('div', { class: 'ov-squad-head' }, count, h('span', { class: 'note' }, 'alive')) : null,
      ...members.map(player => {
        const gun = h('span', { class: 'ov-gun' });
        const kills = h('span', { class: 'ov-kills num' });
        const on = focus === player.player_id;
        const row = h('button', {
          type: 'button', class: 'ov-player', 'aria-pressed': String(on),
          click: () => context.navigate({ player: on ? null : player.player_id }),
          pointerenter: () => view.hover(player.player_id),
          pointerleave: () => view.hover(null),
        }, avatar(catalog, player, 'md'), h('span', { class: 'ov-who' }, h('span', { class: 'ov-name' }, playerName(match.players, player.player_id)), gun), kills);
        rows.set(player.player_id, { row, gun, kills });
        return row;
      }));
  };

  const iconButton = (icon: GlyphName, label: string, click: () => void, extra = '') =>
    h('button', { type: 'button', class: `ov-icon ${extra}`, 'aria-label': label, 'data-tip': label, click }, glyph(icon));
  const playButton = iconButton('play', 'Play (Space)', () => playback.togglePlay(), 'ov-play');
  const back = iconButton('skipBack', 'Previous round (Shift ←)', () => step(-1));
  const forward = iconButton('skipForward', 'Next round (Shift →)', () => step(1));
  const casts = insights?.casts.length || data.utility?.items.length ? h('button', {
    type: 'button', class: 'ov-icon', 'aria-label': 'Abilities', 'data-tip': 'Abilities. Dashed: part of it is a guess', 'aria-pressed': 'true',
    click: () => { showCasts = !showCasts; casts!.setAttribute('aria-pressed', String(showCasts)); view.showAbilities(showCasts); },
  }, glyph('utility')) : null;
  const full = document.fullscreenEnabled ? iconButton('expand', 'Full screen', () => void (document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen()), 'ov-full') : null;

  const scrub = h('input', { type: 'range', class: 'ov-scrub', 'aria-label': 'Time in the round', step: '1' });
  const track = h('div', { class: 'ov-track', 'aria-hidden': 'true' });
  const total = h('span', { class: 'ov-total num' });
  const rounds = h('div', { class: 'ov-rounds scroll-x', role: 'group', 'aria-label': 'Rounds' }, ...timelines.map(roundButton));

  const begin = h('button', { type: 'button', class: 'ov-begin', 'aria-label': 'Play the match', hidden: playback.state.playing, click: () => playback.set({ playing: true }) }, glyph('play'));
  const main = h('div', { class: 'ov-main' }, squad(left, 'left'), stage, begin, hud, feed, right || !left ? squad(right, 'right') : null);
  const root = h('div', { class: 'ov' },
    main,
    h('div', { class: 'ov-controls panel' },
      h('div', { class: 'ov-buttons' }, back, playButton, forward, options.next ?? null),
      h('div', { class: 'ov-timeline' }, track, scrub), phases, total,
      h('div', { class: 'ov-options' },
        segmented('Speed', SPEEDS.map(value => ({ value, label: `${value}x` })), String(playback.state.speed), value => playback.set({ speed: Number(value) })),
        options.toggle ?? null, casts, full),
      options.strip ?? null,
      timelines.length ? rounds : null));

  function roundButton(line: RoundTimeline, index: number): HTMLElement {
    const length = Math.max(1, line.until_ms - line.start_ms);
    const mark = (event: TimelineEvent) => {
      const tick = h('i', { class: event.order === null ? 'ov-mark ov-mark-spike' : 'ov-mark' });
      tick.style.left = `${(100 * (event.t_ms - line.start_ms)) / length}%`;
      return tick;
    };
    const sides = JSON.stringify(line.sides);
    const swapped = index > 0 && JSON.stringify(timelines[index - 1].sides) !== sides;
    const label = `Round ${line.round}${line.winner ? `: ${line.winner} won` : ''}`;
    const button = h('button', { type: 'button', class: swapped ? 'ov-round ov-swap' : 'ov-round', 'aria-label': label, 'data-tip': label, click: () => jump(line) },
      h('span', {}, String(line.round)), h('span', { class: 'ov-marks', 'aria-hidden': 'true' }, ...line.events.filter(e => e.order !== null || e.kind === 'plant').map(mark)));
    button.style.setProperty('--team', teamColor(line.winner) ?? 'var(--muted)');
    return button;
  }

  // ---------- keeping the page in step with the time ----------

  let drawnRound: RoundTimeline | null | undefined;
  let drawnEvents = -1;

  const showRound = (line: RoundTimeline | null) => {
    drawnRound = line;
    drawnEvents = -1;
    const [from, until] = line ? [line.start_ms, line.until_ms] : [overview.start_ms, overview.end_ms];
    scrub.min = String(from);
    scrub.max = String(until);
    title.textContent = line ? `Round ${line.round}` : 'Match';
    const at = (t: number) => `${(100 * (Math.min(until, Math.max(from, t)) - from)) / Math.max(1, until - from)}%`;
    track.replaceChildren();
    if (line) {
      const live = h('i', { class: 'ov-live' });
      live.style.left = at(line.live_ms ?? from);
      live.style.right = `calc(100% - ${at(line.end_ms)})`;
      track.append(live, ...line.events.filter(e => e.order !== null || e.kind === 'plant' || e.kind === 'defuse').map(event => {
        const tick = h('i', { class: event.order === null ? 'ov-tick ov-tick-spike' : 'ov-tick' }, event.order === null ? glyph(event.kind === 'defuse' ? 'defuse' : 'bomb') : null);
        tick.style.left = at(event.t_ms);
        if (event.order !== null) tick.style.background = teamColor(match.players.find(p => p.player_id === event.victim_id)?.team) ?? 'var(--muted)';
        return tick;
      }));
    }
    if (!options.guided) showPlay(line, at);
    const loadouts = insights?.economy.find(e => e.round === line?.round)?.players ?? [];
    for (const [id, { gun }] of rows) {
      const held = loadouts.find(l => l.player_id === id);
      const weapon = held?.primary ?? held?.sidearm;
      gun.replaceChildren(weapon ? weaponIcon(catalog, weapon) : '');
    }
    timelines.forEach((other, index) => {
      const button = rounds.children[index] as HTMLElement;
      if (other !== line) { button.removeAttribute('aria-current'); return; }
      button.setAttribute('aria-current', 'true');
      rounds.scrollLeft = button.offsetLeft - rounds.offsetLeft - (rounds.clientWidth - button.offsetWidth) / 2;
    });
    const index = line ? timelines.indexOf(line) : -1;
    atEnd(back, index <= 0);
    atEnd(forward, index < 0 || index === timelines.length - 1);
  };

  /** What the attackers ran: its name by the clock, and each hit under the track. */
  const showPlay = (line: RoundTimeline | null, at: (t: number) => string) => {
    const play = line && plays.get(line.round);
    playTitle.textContent = play?.title ?? '';
    const role = focus ? roleOf(play, focus) : null;
    part.replaceChildren(...(role ? [glyph(role.icon), `You: ${roleText(role)}`] : []));
    const shown = play?.phases.filter(p => p.kind !== 'default') ?? [];
    phases.hidden = !shown.length;
    phases.replaceChildren(...shown.map((phase, i) => {
      const { name, outcome } = phaseWords(phase);
      const words = outcome ? `${name} · ${outcome}` : name;
      const button = h('button', { type: 'button', class: 'ov-phase', 'aria-label': words, 'data-tip': (phase.reasons.length ? phase.reasons : [words]).join('. '), click: () => playback.set({ time: phase.from_ms }) },
        h('span', {}, name), outcome ? h('span', { class: 'ov-outcome' }, `· ${outcome}`) : null);
      button.style.setProperty('--from', at(phase.from_ms));
      const until = shown[i + 1]?.from_ms ?? line!.until_ms;
      button.style.setProperty('--next', at(until));
      button.style.setProperty('--share', String(Math.min(1, (phase.to_ms - phase.from_ms) / Math.max(1, until - phase.from_ms))));
      return button;
    }));
  };

  const showEvents = (line: RoundTimeline, happened: number) => {
    drawnEvents = happened;
    const past = line.events.slice(0, happened);
    const dead = deadAt(line, playback.state.time);
    feed.replaceChildren(...past.slice(-FEED_LENGTH).map(event => h('li', {}, killRow(context, line, event, { compact: true }))));
    for (const [id, { row, kills }] of rows) {
      const count = past.filter(e => e.kind === 'kill' && e.player_id === id).length;
      const away = line.absent.has(id);
      row.classList.toggle('ov-dead', dead.has(id) || away);
      row.setAttribute('aria-label', `${playerName(match.players, id)}${away ? ', left the match' : dead.has(id) ? ', dead' : ''}, ${count} kills this round`);
      kills.replaceChildren(...(count ? [glyph('skull'), String(count)] : []));
    }
    for (const [team, element] of counts) element.textContent = String(match.players.filter(p => p.team === team && !dead.has(p.player_id) && !line.absent.has(p.player_id)).length);
    if (options.guided) alive.replaceChildren(...[...counts].flatMap(([team, element], i) => {
      const count = h('b', { 'aria-label': `${team}: ${element.textContent} alive` }, element.textContent!);
      count.style.color = teamColor(team) ?? '';
      return i ? ['v', count] : [count];
    }));
  };

  const sync = () => {
    const { time, playing } = playback.state;
    const line = roundNow();
    if (line !== drawnRound) {
      const moved = drawnRound !== undefined;
      showRound(line);
      if (moved) options.onRound?.(Math.round(time), line?.round ?? null);
    }
    if (line) {
      const happened = line.events.filter(e => e.t_ms <= time).length;
      if (happened !== drawnEvents) showEvents(line, happened);
    }
    const value = String(Math.round(time));
    if (scrub.value !== value) scrub.value = value;
    scrub.style.setProperty('--done', `${(100 * (time - Number(scrub.min))) / Math.max(1, Number(scrub.max) - Number(scrub.min))}%`);
    const shown = line ? clockText(line, time) : { text: formatTime(time), icon: null };
    if (clock.dataset.text !== shown.text || clock.dataset.icon !== (shown.icon ?? '')) {
      clock.dataset.text = shown.text;
      clock.dataset.icon = shown.icon ?? '';
      clock.replaceChildren(...(shown.icon ? [glyph(shown.icon)] : []), shown.text);
    }
    scrub.setAttribute('aria-valuetext', line ? `Round ${line.round}, ${shown.text}` : shown.text);
    total.textContent = `${formatTime(time)} / ${formatTime(overview.end_ms)}`;
    if (playButton.dataset.playing !== String(playing)) {
      playButton.dataset.playing = String(playing);
      if (playing) begin.hidden = true;
      const label = `${playing ? 'Pause' : 'Play'} (Space)`;
      playButton.setAttribute('aria-label', label);
      playButton.dataset.tip = label;
      playButton.replaceChildren(glyph(playing ? 'pause' : 'play'));
    }
  };

  function jump(line: RoundTimeline): void {
    playback.set({ time: openingTime(line, BEFORE_LIVE_MS) });
  }

  function step(by: -1 | 1): void {
    const line = roundNow();
    const next = line && timelines[timelines.indexOf(line) + by];
    if (next) jump(next);
  }

  // ---------- controls ----------

  const unsubscribe = playback.subscribe(sync);
  scrub.addEventListener('input', () => playback.set({ time: Number(scrub.value) }));

  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    if (suspended || event.ctrlKey || event.metaKey || event.altKey || target?.closest('select, textarea')) return;
    if (event.key === ' ') {
      // Buttons and links keep their own Space.
      if (target?.closest('button, a')) return;
      playback.togglePlay();
    } else {
      const sign = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
      if (!sign) return;
      if (event.shiftKey && options.guided) return;
      if (event.shiftKey) step(sign);
      else playback.set({ time: playback.state.time + sign * SEEK_STEP_MS });
    }
    event.preventDefault();
  };
  window.addEventListener('keydown', onKeyDown);

  canvas.addEventListener('click', event => {
    if (options.guided) return playback.togglePlay();
    const { duel, player } = view.under(event);
    if (duel && options.onDuel) options.onDuel(duel);
    else if (duel) context.navigate({ page: 'duels', duel });
    else if (player) context.navigate({ player: player === focus ? null : player });
  });
  canvas.addEventListener('pointermove', event => {
    if (options.guided) return;
    const { duel, player = null } = view.under(event);
    canvas.style.cursor = duel || player ? 'pointer' : '';
    view.hover(player);
    for (const [id, { row }] of rows) row.classList.toggle('ov-hover', id === player);
  });
  canvas.addEventListener('pointerleave', () => {
    view.hover(null);
    for (const { row } of rows.values()) row.classList.remove('ov-hover');
  });

  slot.replaceChildren(root);
  sync();

  return {
    root, main, playback,
    zoomTo: (to, ms) => { zoomedIn = to !== null; return view.zoomTo(to, ms); },
    whereIs: view.whereIs,
    mark: view.mark,
    suspend: on => { suspended = on; },
    redraw: view.redraw,
    state: () => ({ time: playback.state.time, playing: playback.state.playing, speed: playback.state.speed }),
    destroy: () => {
      unsubscribe();
      view.destroy();
      window.removeEventListener('keydown', onKeyDown);
      slot.replaceChildren();
    },
  };
}

function clockText(line: RoundTimeline, t: number): { text: string; icon: GlyphName | null } {
  if (t >= line.end_ms) return { text: line.winner ? `${line.winner} won` : 'Round over', icon: RESULTS[line.end_reason ?? ''] ?? null };
  if (line.live_ms !== null && t < line.live_ms) return { text: `Buy phase ${formatTime(line.live_ms - t + 999)}`, icon: null };
  const plant = line.events.find(e => e.kind === 'plant' && e.t_ms <= t);
  if (plant) return { text: formatTime(Math.max(0, plant.t_ms + FUSE_MS - t) + 999), icon: 'bomb' };
  return { text: formatTime(roundClock(line, t)), icon: null };
}
