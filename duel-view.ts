import { HEAD_ABOVE_EYE, distanceAt, openingTime, otherPlayer, seenBy } from '@roost/match/duel';
import './duel-view.css';
import { clipUntil, duelEnd, duelSide, shotTimes, step, type DuelEnd, type DuelSide } from './duel';
import { crosshairStory, errorTrace } from './crosshair';
import { paceOf } from './pace';
import { timeScale } from './time-scale';
import { EMPTY_CATALOG, type Catalog } from '@roost/match/catalog';
import { mountAimGraph } from './aim-graph';
import { closeUp, mountCrosshairPanel } from './crosshair-panel';
import { aimSpots, mountAimHere, spotAt } from './aim-here';
import { bulletAt, findingList, findingsIn, missLine, mountMissOverlay, zoomFor } from './duel-findings';
import { mountDuelResult } from './duel-result';
import { DELAY_DEFAULT_MS, mountLatencyControl } from './latency';
import { mountFightHud } from './fight-hud';
import { mountSightLoss } from './sight-loss';
import { mountMoveGraph } from './move-graph';
import { formatShotSummary, summarizeShots } from './shot-summary';
import { drawInset, type InsetArt } from './inset';
import { playerName } from '@roost/match/players';
import type { Beat } from './peek-demo';
import { AFTER_MS, createScene, EFFECT_MS } from './scene';
import { mountScope, scopedAt } from './scope';
import { Playback } from './state';
import { sampleTrack } from '@roost/match/track';
import type { DuelClip, Engagement, Finding, InsightKill, Player, Reaction, Terrain, Utility } from '@roost/match/types';
import { atEnd, avatar, h, info, segmented } from '@roost/ui/dom';
import { glyph, type GlyphName } from '@roost/ui/glyphs';
import { gunToward, weaponIcon } from '@roost/ui/icons';

export interface DuelView {
  playback: Playback;
  destroy(): void;
}

export interface DuelArt extends InsetArt {
  /** Floor heights for the simplified map, used when the real one isn't available. */
  terrain?: Terrain | null;
  /** What abilities put on the map, and who couldn't see because of them. */
  utility?: Utility | null;
  catalog?: Catalog;
  /** Whose eyes to open with. The winner's when it's left out, else the reviewed player's. */
  viewer?: string | null;
  /** For the reaction and flick numbers, when the clip doesn't carry them itself. */
  engagements?: readonly Engagement[];
  /** The match's kills, for a player killed by someone outside the duel. */
  kills?: readonly InsightKill[];
  /** What both players could have done better. Other duels' are ignored. Left out: the view says nothing about it. */
  findings?: readonly Finding[];
  /** Everyone in the match, to name that killer. */
  players?: readonly Player[];
  /** Only the 3D view, filling its container: no header, controls, panels, clicks or keys. */
  bare?: boolean;
  /** What to notice in a simulation of the round played another way. It's labelled as one, and has no result. */
  demo?: readonly Beat[];
  /** Goes at the end of the header, such as a link to the round. */
  link?: Node;
}

/** One server tick: the finest step that shows anything new. */
const TICK_MS = 8;
/** A simulation has no result to cover its last frame, and moves in as the player stops, to show where the crosshair is. */
const DEMO_CLOSER_MS = 250;
/** Someone who dies is on the way down before the result covers them. */
const RESULT_AFTER_MS = 800;
/** Positions of the timeline's thumb. */
const SCRUB_STEPS = 1000;
const STAND_IN_NOTE = 'Simplified map: walls come from the minimap and floor heights from where players walked. Most boxes are drawn flat.';

/** First-person duel player, up to the first death: header, 3D view with its controls, aim graph and both players' numbers. */
export function mountDuelView(container: HTMLElement, full: DuelClip, art: DuelArt = {}): DuelView {
  const end = duelEnd(full, art.kills);
  const clip = end ? clipUntil(full, end.t_ms) : full;
  const opening = art.viewer ?? clip.outcome.winner_id ?? clip.subject_id;
  const playback = new Playback(clip.start_ms, clip.end_ms, { time: openingTime(clip, opening), opponentDelayMs: DELAY_DEFAULT_MS, auto: true });
  const lens = { on: true };
  let side = mountSide(container, seenBy(clip, opening), end, art, playback, lens, swap);

  function swap(viewer: string): void {
    side();
    side = mountSide(container, seenBy(clip, viewer), end, art, playback, lens, swap);
    container.querySelector<HTMLElement>('.dv-pov')?.focus({ preventScroll: true });
  }
  return { playback, destroy: () => side() };
}

function mountSide(container: HTMLElement, clip: DuelClip, end: DuelEnd | null, art: DuelArt, playback: Playback, lens: { on: boolean }, swap: (viewer: string) => void): () => void {
  const catalog = art.catalog ?? EMPTY_CATALOG;
  const me = clip.subject_id;
  const them = clip.opponent_id;
  const person = (id: string) => clip.players.find(p => p.player_id === id);
  const name = (id: string) => person(id)?.agent ?? (id === me ? 'Player' : 'Opponent');
  const killAt = end?.t_ms ?? null;
  const shots = shotTimes(clip);
  const hitsOnMe = clip.hits.filter(hit => hit.victim_id === me).map(hit => hit.t_ms);

  // The view
  const inset = h('canvas', { class: 'dv-inset', role: 'img', 'aria-label': 'Minimap: everyone who was alive' });
  const note = h('span', { class: 'dv-note', hidden: true }, info(STAND_IN_NOTE));
  const hurt = h('div', { class: 'dv-hurt', 'aria-hidden': 'true', hidden: true });
  const stage = h('div', { class: 'dv-stage' }, hurt,
    h('div', { class: 'dv-crosshair', 'aria-hidden': 'true' }, h('i'), h('i')),
    art.bare ? null : h('div', { class: 'dv-corner' },
      h('button', { type: 'button', class: 'dv-pov', 'aria-label': `Seen by ${name(me)}. Switch to ${name(them)}`, 'data-tip': `Switch to ${name(them)}’s view`, click: () => swap(otherPlayer(clip, me)) },
        avatar(catalog, person(me)), name(me), glyph('trade')),
      note),
    inset);

  const found = findingsIn(art.findings ?? [], clip, me);
  const lensOf = mountScope(stage);
  const beat = h('strong');
  if (art.demo) stage.append(h('div', { class: 'dv-demo' }, beat, h('span', {}, 'Simulation. How they react is a guess')));
  const overlay = mountMissOverlay(stage);
  const aimHere = mountAimHere(stage);
  const spots = aimSpots(found);
  const misses = found.flatMap(finding => missLine(finding, clip.shots) ?? []);
  /** The card that was clicked, for when two findings share a moment. */
  let chosen: Finding | null = null;
  let zoom = 1;
  const headOf = (t: number) => {
    const track = sampleTrack(clip.tracks[them], t)!;
    return { ...track.position, z: track.position.z + track.eyeHeight + HEAD_ABOVE_EYE };
  };

  // Timeline. The way in is drawn shorter than it runs.
  const scale = timeScale(clip);
  const scrub = h('input', {
    class: 'dv-scrub', type: 'range', 'aria-label': 'Time', step: '1', min: '0', max: String(SCRUB_STEPS),
    input: () => playback.set({ time: Math.round(scale.time(Number(scrub.value) / SCRUB_STEPS)), playing: false }),
  });
  const span = clip.end_ms - clip.start_ms || 1;
  const at = (element: HTMLElement, t: number) => {
    element.style.left = `${100 * scale.at(t)}%`;
    return element;
  };
  const lane = (id: string) => h('div', { class: 'dv-lane' },
    ...clip.shots.filter(shot => shot.player_id === id).map(shot => at(h('i', { class: shot.hit === false ? 'miss' : 'hit' }), shot.t_ms)));
  const face = (id: string) => h('span', { 'data-tip': `${name(id)}: ${formatShotSummary(summarizeShots(clip, id))}` }, avatar(catalog, person(id)));
  const kill = killAt === null ? null : at(h('span', { class: 'dv-kill' }, glyph('skull')), killAt);
  const flags = found.map(finding => at(h('button', { type: 'button', class: 'dv-flag', 'aria-label': finding.title, 'data-tip': finding.title, click: () => seek(finding.t_ms) }), finding.t_ms));
  const wayIn = scale.fight > clip.start_ms ? h('i', { class: 'dv-way-in', 'aria-hidden': 'true' }) : null;
  if (wayIn) wayIn.style.width = `${100 * scale.at(scale.fight)}%`;
  const timeline = h('div', { class: 'dv-timeline' },
    h('div', { class: 'dv-faces' }, face(me), face(them)),
    h('div', { class: 'dv-track' }, flags.length ? h('div', { class: 'dv-lane dv-lane-flags' }, ...flags) : null, lane(me), scrub, lane(them), h('div', { class: 'dv-lane dv-lane-kill' }, wayIn, kill)));

  // Buttons
  const button = (icon: GlyphName, label: string, click: () => void) =>
    h('button', { type: 'button', 'aria-label': label, 'data-tip': label, click }, glyph(icon));
  const seek = (time: number | null) => { if (time !== null) playback.set({ time, playing: false }); };
  const stepShot = (direction: 1 | -1) => seek(step(shots, playback.state.time, direction));
  const toKill = () => seek(killAt);
  const toggleXray = () => playback.set({ xray: !playback.state.xray });

  const back = button('skipBack', 'Previous shot (←)', () => stepShot(-1));
  const play = button('play', 'Play (space)', () => playback.togglePlay());
  play.classList.add('dv-play');
  const forward = button('skipForward', 'Next shot (→)', () => stepShot(1));
  const jump = killAt === null ? null : button('skull', 'Go to the kill (K)', toKill);
  const xray = button('eyeOff', 'See through walls (X)', toggleXray);
  const closer = button('zoom', 'Zoom in from the first shot (Z)', () => toggleLens());
  const toggleLens = () => {
    lens.on = !lens.on;
    closer.setAttribute('aria-pressed', String(lens.on));
  };
  closer.setAttribute('aria-pressed', String(lens.on));
  const time = h('output', { class: 'dv-time num' });
  const speeds = segmented('Speed', ['auto', '0.25', '0.5', '1'].map(value => ({ value, label: value === 'auto' ? 'Auto' : `${value}×` })), playback.state.auto ? 'auto' : String(playback.state.speed),
    value => playback.set(value === 'auto' ? { auto: true } : { auto: false, speed: Number(value) }));
  speeds.firstElementChild!.setAttribute('data-tip', 'Slows down for the fight');
  const delay = h('span', { 'data-slot': 'delay' });
  const full = document.fullscreenEnabled
    ? button('expand', 'Full screen', () => void (document.fullscreenElement ? document.exitFullscreen() : player.requestFullscreen()).catch(() => {}))
    : null;
  // Focusable, so a click on the view gives it the keyboard.
  const player = h('div', { class: 'dv-player', tabindex: '-1' }, stage,
    art.bare ? null : h('div', { class: 'dv-controls', role: 'group', 'aria-label': 'Playback' }, timeline,
      h('div', { class: 'dv-buttons' }, back, play, forward, jump, time, h('span', { class: 'dv-gap' }), speeds, closer, xray, delay, full)));

  const graph = h('div', { class: 'dv-graph' });
  const speedGraph = h('div', { class: 'dv-graph' });
  const sides: [DuelSide, DuelSide] = [duelSide(clip, me, art.engagements), duelSide(clip, them, art.engagements)];
  const stories = sides.map(side => crosshairStory(clip, side.playerId, side.engagement, DELAY_DEFAULT_MS));
  // The same numbers as the crosshair panel's, with the opponent where they were on the player's screen.
  sides.forEach((side, i) => {
    const story = stories[i];
    if (story?.shots[0]) side.firstShotErrorHeads = Math.hypot(story.shots[0].aim.x, story.shots[0].aim.y);
    side.placementDeg = story?.sight?.own ? story.sight.at.deg : null;
  });
  const marks = stories[0]?.shots ?? [];
  /** When the 3D view starts to move in: this player's first shot at them. It stays wide for one who never fired at them. */
  const closeFrom = (marks[0]?.t_ms ?? Infinity) - (art.demo ? DEMO_CLOSER_MS : 0);
  playback.pace = paceOf(clip, stories.flatMap(story => story?.shots.map(shot => shot.t_ms) ?? []));
  const hud = mountFightHud(stage, clip, marks, playback);
  const sight = mountSightLoss(stage, clip, art.utility, catalog);
  const crosshair = h('div');
  const result = end && !art.demo ? mountDuelResult(stage, end, me, sides, art.players ?? clip.players, catalog) : null;
  const list = art.findings && !art.bare ? findingList(found, clip.shots.some(shot => shot.player_id === me), finding => {
    chosen = finding;
    seek(finding.t_ms);
    sync();
    // On a phone the list is below the picture it points at.
    if (stage.getBoundingClientRect().top < 0) player.scrollIntoView({ block: 'start' });
  }) : null;
  const cards = list ? Array.from(list.querySelectorAll<HTMLElement>('[data-finding]')) : [];
  if (art.bare) container.replaceChildren(h('div', { class: 'dv dv-bare' }, stage));
  else container.replaceChildren(h('div', { class: 'dv' }, header(clip, sides, end, art.players ?? clip.players, catalog, art.link), h('div', { class: 'dv-main' }, player, graph, speedGraph), crosshair, list, compare(clip, sides, catalog)));

  let scene: ReturnType<typeof createScene>;
  try {
    scene = createScene(stage, clip, { layer: art.map ?? null, terrain: art.terrain ?? null }, { utility: art.utility, catalog, players: art.players ?? clip.players }, art.icons, end);
  } catch (error) {
    container.replaceChildren();
    throw error;
  }
  void scene.mapKind.then(kind => { note.hidden = kind !== 'stand-in'; });
  if (!art.bare) stage.querySelector('canvas:not(.dv-inset)')!.addEventListener('click', () => playback.togglePlay());

  let drawnPlaying: boolean | null = null;
  const sync = () => {
    const s = playback.state;
    scrub.value = String(SCRUB_STEPS * scale.at(s.time));
    const clock = `${((s.time - clip.start_ms) / 1000).toFixed(2)} / ${(span / 1000).toFixed(2)} s`;
    scrub.setAttribute('aria-valuetext', clock);
    scrub.style.setProperty('--done', `${100 * scale.at(s.time)}%`);
    time.textContent = clock;
    const current = chosen?.t_ms === s.time ? chosen : found.find(finding => finding.t_ms === s.time);
    cards.forEach((element, i) => { if (found[i] === current) element.setAttribute('aria-current', 'true'); else element.removeAttribute('aria-current'); });
    atEnd(back, step(shots, s.time, -1) === null);
    atEnd(forward, step(shots, s.time, 1) === null);
    xray.setAttribute('aria-pressed', String(s.xray));
    if (s.playing === drawnPlaying) return;
    drawnPlaying = s.playing;
    play.replaceChildren(glyph(s.playing ? 'pause' : 'play'));
    play.setAttribute('aria-label', s.playing ? 'Pause' : 'Play');
    play.setAttribute('data-tip', s.playing ? 'Pause (space)' : 'Play (space)');
  };
  const unsubscribe = playback.subscribe((state, changed) => {
    if (changed.has('xray')) xray.replaceChildren(glyph(state.xray ? 'eye' : 'eyeOff'));
    sync();
  });
  xray.replaceChildren(glyph(playback.state.xray ? 'eye' : 'eyeOff'));
  sync();

  const onKey = (event: KeyboardEvent) => {
    const target = event.target;
    if (event.ctrlKey || event.metaKey || event.altKey || target instanceof HTMLInputElement || target instanceof HTMLSelectElement) return;
    const s = playback.state;
    // Space on a focused button or link belongs to that button.
    if (event.code === 'Space' && !event.repeat && !(target instanceof HTMLButtonElement || target instanceof HTMLAnchorElement)) playback.togglePlay();
    else if (event.key === 'ArrowLeft') stepShot(-1);
    else if (event.key === 'ArrowRight') stepShot(1);
    // Single letters only while the player has focus, so they can't surprise anyone elsewhere on the page.
    else if (!(target instanceof Node && player.contains(target))) return;
    else if (event.key === ',') seek(s.time - TICK_MS);
    else if (event.key === '.') seek(s.time + TICK_MS);
    else if (event.key.toLowerCase() === 'k') toKill();
    else if (event.key.toLowerCase() === 'x' && !event.repeat) toggleXray();
    else if (event.key.toLowerCase() === 'z' && !event.repeat) toggleLens();
    else return;
    event.preventDefault();
  };
  if (!art.bare) window.addEventListener('keydown', onKey);

  const cleanups = art.bare ? [] : [
    mountAimGraph(graph, clip, playback, errorTrace(clip, me, DELAY_DEFAULT_MS)),
    mountMoveGraph(speedGraph, clip, marks, playback),
    mountLatencyControl(delay, playback),
    mountCrosshairPanel(crosshair, clip, stories[0], playback, t => {
      seek(t);
      if (stage.getBoundingClientRect().top < 0) player.scrollIntoView({ block: 'start' });
    }),
  ];

  let frameId = 0;
  let previous = performance.now();
  /** The clip stops at the death, but the picture goes on for a moment, so that they can be seen falling. */
  let after = 0;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const frame = (now: number) => {
    const elapsed = now - previous;
    playback.tick(elapsed);
    previous = now;
    const s = playback.state;
    after = !end || calm || s.time < clip.end_ms ? 0 : Math.min(AFTER_MS, after + Math.min(elapsed, 50));
    const scoped = scopedAt(clip, me, s.time);
    // Moving in on the fight goes on from what the scope already magnifies.
    scene.render(s.time, { xray: s.xray, opponentDelayMs: s.opponentDelayMs, zoom: Math.max(zoom, scoped.magnifies), sights: scoped.up, scope: scoped.scope, after });
    lensOf.update(scoped, scoped.up > 0.5 && scene.sighted(s.time));
    const text = art.demo?.filter(b => b.t_ms <= s.time).at(-1)?.text;
    if (text !== undefined && beat.textContent !== text) beat.textContent = text;
    const over = !!end && s.time >= end.t_ms;
    // The last frame stays on screen, so there the result speaks instead of a hit the winner took.
    hud.update(over);
    sight.update(s.time, over);
    hurt.hidden = over || !hitsOnMe.some(t => s.time >= t && s.time < t + EFFECT_MS);
    result?.update(over && (calm || after > RESULT_AFTER_MS), end?.victim_id === them ? scene.screen(headOf(s.time - s.opponentDelayMs)) : null);
    const size = Math.round(inset.clientWidth * Math.min(window.devicePixelRatio || 1, 2));
    if (size && inset.width !== size) inset.width = inset.height = size;
    const miss = misses.find(m => s.time >= m.t_ms && s.time < m.t_ms + EFFECT_MS);
    const drawn = Math.max(zoom, scoped.magnifies);
    let wanted = 1;
    // Wide until the player fires, then close. The result covers the last frame, so that one is shown whole.
    const close = lens.on && (!over || !!art.demo) && s.time >= closeFrom;
    if (close) {
      const place = headOf(s.time - s.opponentDelayMs);
      const head = scene.screen(place);
      const eye = sampleTrack(clip.tracks[me], s.time)!.position;
      if (head) wanted = closeUp(Math.hypot(head.x - stage.clientWidth / 2, head.y - stage.clientHeight / 2) / drawn, stage.clientHeight, Math.hypot(place.x - eye.x, place.y - eye.y));
    }
    if (miss) {
      const head = headOf(miss.t_ms - s.opponentDelayMs);
      const crosshair = { x: stage.clientWidth / 2, y: stage.clientHeight / 2 };
      const to = miss.to === 'head' ? scene.screen(head) : crosshair;
      const from = miss.shot ? scene.screen(bulletAt(miss.shot, head)) : crosshair;
      if (from && to) {
        overlay.draw(from, to, miss.label);
        // Stopped on a miss: move in until it can be seen.
        if (close && !s.playing) wanted = Math.max(wanted, zoomFor(Math.hypot(to.x - from.x, to.y - from.y) / drawn));
      }
      else overlay.hide();
    } else overlay.hide();
    // A miss drawn at the same moment points at the same head.
    const spot = miss || over ? null : spotAt(spots, s.time);
    const shown = spot && scene.screen(spot.at);
    if (shown) aimHere.draw(shown);
    else aimHere.hide();
    zoom = Math.abs(wanted - zoom) < 0.01 ? wanted : zoom + (wanted - zoom) * Math.min(1, elapsed / (s.playing ? 200 : 120));
    if (size) drawInset(inset, inset.clientWidth, clip, s.time, art);
    frameId = requestAnimationFrame(frame);
  };
  frameId = requestAnimationFrame(frame);

  return () => {
    cancelAnimationFrame(frameId);
    window.removeEventListener('keydown', onKey);
    unsubscribe();
    for (const cleanup of cleanups) cleanup();
    scene.dispose();
    container.replaceChildren();
  };
}

function header(clip: DuelClip, sides: [DuelSide, DuelSide], end: DuelEnd | null, players: readonly Player[], catalog: Catalog, link?: Node): HTMLElement {
  const winner = clip.outcome.winner_id;
  const person = ({ playerId }: DuelSide, fallback: string) => {
    const player = clip.players.find(p => p.player_id === playerId);
    const died = end?.victim_id === playerId;
    const result = winner === playerId ? h('span', { class: 'dv-result won' }, glyph('trophy'), 'Won')
      : winner ? h('span', { class: 'dv-result lost' }, glyph('skull'), 'Lost')
      : died ? h('span', { class: 'dv-result' }, glyph('skull'), end.killer_id ? `Killed by ${playerName(players, end.killer_id)}` : 'Died')
      : null;
    return h('div', { class: died ? 'dv-person dv-dead' : 'dv-person' }, avatar(catalog, player, 'md'),
      h('div', { class: 'dv-who' }, h('strong', {}, player?.agent ? playerName(clip.players, playerId) : fallback), result));
  };
  const metres = distanceAt(clip, clip.key_ms);
  return h('header', { class: 'dv-head' },
    person(sides[0], 'Player'),
    h('div', { class: 'dv-between' },
      winner ? gunToward(catalog, end?.weapon ?? null, winner === sides[0].playerId ? 'right' : 'left') : null,
      metres === null ? 'vs' : h('span', { class: 'num', 'data-tip': 'Distance at the first hit', tabindex: '0' }, `${metres.toFixed(0)} m`),
      winner ? null : h('small', {}, 'No kill')),
    person(sides[1], 'Opponent'),
    link ? h('div', { class: 'dv-link' }, link) : null);
}

const REACTIONS: Record<Exclude<Reaction, 'measured'>, [text: string, tip: string] | null> = {
  pre_aimed: ['Pre-aimed', 'The crosshair was already near the opponent when they came into view, so there was nothing to react to'],
  already_turning: ['Turning', 'Was already turning towards the opponent before they came into view'],
  no_turn: ['No turn', 'Fired without turning towards the opponent'],
  no_sight: null,
  no_map: null,
};

interface Fact { label: string; tip: string; value(side: DuelSide, catalog: Catalog): Node | string | null; /** Lower is better unless told otherwise. */ rank?(side: DuelSide): number | null; more?: boolean }

const heads = (widths: number | null | undefined) => (widths == null ? null : `${widths.toFixed(1)} heads`);
/** The analysis counts head radii. A head on screen is its full width. */
const widths = (radii: number | null | undefined) => (radii == null ? null : radii / 2);
const seconds = (ms: number | null | undefined) => (ms == null ? null : `${(ms / 1000).toFixed(2)} s`);

const FACTS: Fact[] = [
  { label: 'Gun', tip: 'The first gun each player fired', value: (s, catalog) => s.weapon && weaponIcon(catalog, s.weapon) },
  { label: 'First shot off by', tip: 'How far off the head the first shot was aimed, in head widths', value: s => heads(s.firstShotErrorHeads), rank: s => s.firstShotErrorHeads },
  { label: 'Hits', tip: 'Shots that hit the opponent, out of every shot fired', value: s => (!s.shots ? null : s.hits === null ? `${s.shots}` : `${s.hits}/${s.shots}`) },
  { label: 'Damage', tip: 'Damage to the opponent in this duel', value: s => String(Math.round(s.damage)), rank: s => s.damage, more: true },
  { label: 'Time to kill', tip: 'From the first shot to the kill', value: s => (s.toKillMs === 0 ? '1 shot' : seconds(s.toKillMs)) },
  {
    label: 'Reaction', tip: 'From the opponent coming into view to the crosshair turning towards them. Includes network delay',
    value: ({ engagement: e }) => {
      if (!e) return null;
      if (e.reaction === 'measured') return e.reaction_ms === null ? null : `${Math.round(e.reaction_ms)} ms`;
      const state = REACTIONS[e.reaction];
      return state && h('span', { class: 'dv-word', 'data-tip': state[1], tabindex: '0' }, state[0]);
    },
    rank: s => s.engagement?.reaction_ms ?? null,
  },
  { label: 'Crosshair placement', tip: 'How far off the head the crosshair was when the opponent came into view', value: s => (s.placementDeg == null ? null : `${s.placementDeg.toFixed(1)}°`), rank: s => s.placementDeg ?? null },
  {
    label: 'Overflick', tip: 'How far the flick went past the head, in head widths',
    value: ({ engagement: e }) => (!e?.flick ? null : e.flick.overshoot_deg > 0 ? `${heads(widths(e.flick.overshoot_heads))}${e.flick.overshoot_side ? ` ${e.flick.overshoot_side}` : ''}` : 'None'),
    rank: s => s.engagement?.flick?.overshoot_heads ?? null,
  },
  { label: 'Flick settled in', tip: 'From starting the flick to holding steady near the head', value: ({ engagement: e }) => (!e?.flick ? null : seconds(e.flick.settle_ms) ?? 'Never'), rank: s => s.engagement?.flick?.settle_ms ?? null },
  { label: 'Rushed the shot', tip: 'Fired before the crosshair settled on the head', value: ({ engagement: e }) => (!e?.flick ? null : e.flick.fired_early ? 'Yes' : 'No') },
];

/** Both players' numbers under each other. A fact neither player has is left out. */
function compare(clip: DuelClip, sides: [DuelSide, DuelSide], catalog: Catalog): HTMLElement {
  const head = (side: DuelSide) => {
    const player = clip.players.find(p => p.player_id === side.playerId);
    return h('div', { role: 'columnheader' }, avatar(catalog, player), h('span', { class: 'visually-hidden' }, playerName(clip.players, side.playerId)));
  };
  const rows = FACTS.flatMap(fact => {
    const cells = sides.map(side => fact.value(side, catalog));
    if (cells.every(cell => cell === null)) return [];
    const [a, b] = sides.map(side => fact.rank?.(side) ?? null);
    const better = a === null || b === null || a === b ? -1 : (a < b) !== !!fact.more ? 0 : 1;
    return h('div', { role: 'row', class: 'dv-fact' },
      h('div', { role: 'rowheader', 'data-tip': fact.tip, tabindex: '0' }, fact.label),
      ...cells.map((cell, i) => h('div', { role: 'cell', class: cell === null ? 'none' : i === better ? 'better num' : 'num' }, cell ?? '–')));
  });
  return h('div', { class: 'dv-compare', role: 'table', 'aria-label': 'Both players in this duel' },
    h('div', { role: 'row', class: 'dv-fact dv-fact-head' }, h('div', { role: 'columnheader' }), ...sides.map(head)), ...rows);
}
