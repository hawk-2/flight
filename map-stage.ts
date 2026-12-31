/**
 * The replay's map: a canvas with the players, their abilities, what a finding or the coach points at, and a
 * camera. It plays, zooms and follows. It takes no clicks or keys: what to do with those is up to whoever mounts it.
 */
import './map-stage.css';
import { deadAt, roundTimelines, timelineAt, type RoundTimeline, type TimelineEvent } from '@roost/match/round-timeline';
import type { FindingMark, Match } from '@roost/match/types';
import {
  eventAge, fitView, gridStep, hitTest, resolvePlayers, samplePlayer, sampleTrail, screenToWorld, summaryLabel,
  visibleMarkers, worldBounds, worldToScreen, yawToScreenDir,
  HIT_RADIUS_PX, type Point, type ScreenMarker, type View,
} from '@roost/match/tracks';
import { h } from '@roost/ui/dom';
import { between, centreIn, coast, driftOf, ease, frameOn, freeBox, throughCamera, zoomSquare, type Box, type Camera, type Drift, type Inset } from './map/camera';
import { drawBlinded, drawConcussed, drawGround, drawMovers, type UtilityLook } from './map/draw-utility';
import { drawBetterSpots, drawMarks, drawSeen } from './map/marks';
import { drawMarker, drawMinimap, fitMap, GRID, INK, MUTED, SHOT, TEXT } from './map/minimap';
import { drawPlan, isFindingMark, markShares, type PlanMark, type Side } from './map/plan-marks';
import { drawCross, drawSpike } from './map/position-map';
import { headingOnMinimap, minimapPoint } from './map/projection';
import { blindness, concussed } from './map/utility';
import type { Focus, OverviewData, OverviewState } from './overview';
import { Playback } from './state';

const MAX_FRAME_MS = 100;
const FIGHT_LINE_MS = 1200;
const CAST_MS = 2500;
const MAP_PADDING = 14;
/** One beat of the ring around a common spot. */
const PULSE_MS = 1800;

export type { Inset };
export interface MapStageInput {
  match: Match;
  /** Who is being reviewed. The others fade a little. */
  playerId: string | null;
}

export interface MapStageOptions {
  start?: Partial<OverviewState>;
  /** Whoever the camera follows stands out as much as the reviewed player. */
  guided?: boolean;
  /**
   * The part of the map covered by panels, in px. What's watched is framed in the rest. It is read when a zoom
   * starts and when the map changes size, so give the size the panels will have when the zoom is over.
   */
  inset?(): Inset;
  /** After each step while playing, with the time before it. */
  onTick?(before: number): void;
}

export interface MapStage {
  root: HTMLElement;
  canvas: HTMLCanvasElement;
  playback: Playback;
  timelines: RoundTimeline[];
  /** Zoom in on something, or back out to the whole map. Resolves on arrival, or when another zoom takes over. */
  zoomTo(focus: Focus | null, ms: number): Promise<void>;
  /** Where a player's marker is, or where they died, in px from the top left of the window. */
  whereIs(playerId: string): Point;
  /** What is at a place in the window. */
  under(at: { clientX: number; clientY: number }): { duel?: string; player?: string };
  /** What a finding points at, drawn until the next call. */
  mark(marks: readonly FindingMark[]): void;
  /** What the coach points at, drawn in one after another over `ms`. With 0 it is there at once and nothing pulses. An empty list clears it. */
  plan(marks: readonly PlanMark[], ms: number): void;
  /** Makes one player stand out. */
  hover(playerId: string | null): void;
  /** Whether to draw abilities. They are drawn to begin with. */
  showAbilities(on: boolean): void;
  /** After a picture it was waiting for has loaded. */
  redraw(): void;
  destroy(): void;
}

/** Fills `slot`, which needs a height of its own. */
export function mountMapStage(slot: HTMLElement, input: MapStageInput, data: OverviewData, options: MapStageOptions = {}): MapStage {
  const { match, playerId: focus } = input;
  const { overview, insights, map, icons } = data;
  const players = resolvePlayers(overview);
  const bounds = worldBounds(overview);
  const timelines = roundTimelines(match, overview, insights, data.report);
  const playback = new Playback(overview.start_ms, overview.end_ms, options.start);
  const roundNow = () => timelineAt(timelines, playback.state.time);
  const canvas = h('canvas', { class: 'map-canvas', role: 'img', 'aria-label': summaryLabel(players.length, overview.events.filter(e => e.kind === 'kill').length, match.duels.length) });
  const root = h('div', { class: 'map-stage' }, canvas);

  const ctx = canvas.getContext('2d');
  let width = 0;
  let height = 0;
  let screenMarkers: ScreenMarker[] = [];
  let screenPlayers: (Point & { id: string })[] = [];
  let toScreen: (at: Point) => Point = at => at;
  let frame = 0;
  let lastFrameTs: number | null = null;
  let destroyed = false;
  let abilities = true;
  let hovered: string | null = null;
  let marks: readonly FindingMark[] = [];
  let plan: { marks: readonly PlanMark[]; start: number; ms: number; sides: Map<number, Side> } | null = null;
  /** Undefined until the first frame, when whoever mounted this has its panels ready. */
  let inset: Inset | null | undefined;
  let camera: Camera | null = null;
  let zoom: { from: Camera | null; drift: Drift; start: number; ms: number; arrive: () => void } | null = null;
  /** The speed of the zoom under way, for the one that takes over from it. */
  let drift: Drift = { k: 0, x: 0, y: 0 };
  let following: Focus | null = null;

  /** Where a player is, or where they died: tracks stop soon after that, and the camera shouldn't lose them. */
  const placeOf = (id: string, now: number): Point | null => {
    const line = roundNow();
    return samplePlayer(overview.tracks[id], overview, now) ?? (line && deadAt(line, now).get(id)?.at) ?? null;
  };

  /** Moves the camera for this frame. `place` puts a spot on the unzoomed map. */
  const aimCamera = (place: (at: Point) => Point, free: Box, whole: number): Camera => {
    const now = playback.state.time;
    const spots = (following?.ids ?? []).map(id => placeOf(id, now)).filter(p => p !== null);
    const points = [...spots, ...(following?.places ?? [])].map(place);
    const [freeWidth, freeHeight] = [free.right - free.left, free.bottom - free.top];
    const framed = frameOn(points, freeWidth, freeHeight, whole);
    // With nothing to frame, the middle of the map is the middle of the picture, not of what is left of it.
    const target = centreIn(points.length ? framed : { k: whole, x: width / 2, y: height / 2 }, free, width, height);
    if (!zoom) return target;
    const { from, start, ms, arrive } = zoom;
    const elapsed = performance.now() - start;
    if (!from || elapsed >= ms) {
      zoom = null;
      drift = { k: 0, x: 0, y: 0 };
      arrive();
      return target;
    }
    const carried = zoom.drift;
    const at = (t: number) => between(coast(from, carried, t), target, ease(t / ms));
    drift = driftOf(at(elapsed), at(elapsed + 1), 1);
    return at(elapsed);
  };

  /** How far the plan has drawn in, or null without one. */
  const planShare = () => plan && (plan.ms ? Math.min(1, (performance.now() - plan.start) / plan.ms) : 1);
  const planMoves = () => !!plan?.ms && (planShare()! < 1 || plan.marks.some(mark => mark.type === 'common'));

  /** Fits the canvas to the page, down to the device pixel, and draws at once: a new size empties it. */
  const resize = (entry?: ResizeObserverEntry) => {
    const box = entry?.contentRect ?? { width: root.clientWidth, height: root.clientHeight };
    if (!box.width || !box.height) return; // hidden
    const dpr = window.devicePixelRatio || 1;
    const device = entry?.devicePixelContentBoxSize?.[0];
    const [w, h] = device ? [device.inlineSize, device.blockSize] : [Math.round(box.width * dpr), Math.round(box.height * dpr)];
    ({ width, height } = box);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    if (!entry) return schedule();
    readInset();
    draw();
  };
  const readInset = () => { inset = options.inset?.() ?? null; };

  const draw = () => {
    if (!ctx || !width) {
      // Hidden from the start. Nobody should wait for a zoom that can't be seen.
      zoom?.arrive();
      zoom = null;
      return;
    }
    if (inset === undefined) readInset();
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const now = playback.state.time;
    const line = roundNow();
    const dead = line ? deadAt(line, now) : new Map<string, TimelineEvent>();
    const flat = fitView(bounds, width, height);
    const flatSquare = map ? fitMap(map, width, height, MAP_PADDING) : null;
    const free = freeBox(width, height, inset ?? undefined);
    const [freeWidth, freeHeight] = [free.right - free.left, free.bottom - free.top];
    const whole = map && flatSquare ? fitMap(map, freeWidth, freeHeight, MAP_PADDING).size / flatSquare.size : fitView(bounds, freeWidth, freeHeight).scale / flat.scale;
    const seen = camera = aimCamera(at => (map && flatSquare ? minimapPoint(map.asset, flatSquare, at.x, at.y) : worldToScreen(flat, at.x, at.y)), free, whole);
    /** How far in it is, whatever room the panels leave. */
    const near = seen.k / whole;
    const corner = throughCamera(seen, { x: flat.offsetX, y: flat.offsetY }, width, height);
    const view: View = { ...flat, scale: flat.scale * seen.k, offsetX: corner.x, offsetY: corner.y };
    const square = flatSquare && zoomSquare(seen, flatSquare, width, height);
    const project = toScreen = (at: Point) => (map && square ? minimapPoint(map.asset, square, at.x, at.y) : worldToScreen(view, at.x, at.y));
    const heading = (yaw: number) => (map ? headingOnMinimap(map.asset, yaw) : yawToScreenDir(yaw));
    const emphasis = (id: string) => (focus && focus !== id && !(options.guided && following?.ids.includes(id)) ? 0.4 : 1);
    // Markers grow a little with the map, so the ones being watched stand out.
    const radius = (width < 500 ? 10 : 13) * (1 + (near - 1) * 0.2);

    if (map && square) drawMinimap(ctx, map, square);
    else drawGrid(ctx, view, width, height);

    const colors = new Map(players.map(p => [p.player_id, p.color]));
    const [origin, away] = [project({ x: bounds.min_x, y: bounds.min_y }), project({ x: bounds.min_x + 1000, y: bounds.min_y })];
    const look: UtilityLook = {
      // Someone else's smoke still blocks the view of the player being watched, so it fades less than people do.
      project, heading, emphasis: id => (emphasis(id) + 1) / 2, scale: Math.hypot(away.x - origin.x, away.y - origin.y) / 1000,
      team: id => colors.get(id) ?? MUTED, icon: data.castIcon,
    };
    const utility = abilities ? data.utility : null;
    if (utility) {
      drawGround(ctx, utility.items, now, look);
      drawMovers(ctx, utility.items, now, look);
    }

    screenMarkers = [];
    screenPlayers = [];
    const spike = line?.events.find(e => e.kind === 'plant' && e.t_ms <= now);
    const over = line?.events.some(e => (e.kind === 'defuse' || e.kind === 'explode') && e.t_ms <= now);
    if (spike?.at) {
      const at = project(spike.at);
      if (!over && line && now < line.end_ms) {
        const pulse = ((now - spike.t_ms) % 1000) / 1000;
        ctx.globalAlpha = 1 - pulse;
        ctx.strokeStyle = SHOT;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(at.x, at.y, 8 + pulse * 14, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = over ? 0.5 : 1;
      drawSpike(ctx, at.x, at.y, 9);
      ctx.globalAlpha = 1;
    }

    for (const [id, event] of dead) {
      if (!event.at) continue;
      const at = project(event.at);
      ctx.globalAlpha = (now - event.t_ms < 3000 ? 1 : 0.6) * emphasis(id);
      drawCross(ctx, at.x, at.y, players.find(p => p.player_id === id)?.color ?? MUTED, 6);
      screenMarkers.push({ ...at, duelId: event.duel_id, kind: 'kill' });
    }
    ctx.globalAlpha = 1;

    const alive = players.filter(p => !dead.has(p.player_id));
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    for (const p of alive) {
      const trail = sampleTrail(overview.tracks[p.player_id], overview, now);
      ctx.strokeStyle = p.color;
      for (let i = 1; i < trail.length; i++) {
        const a = project(trail[i - 1]);
        const b = project(trail[i]);
        ctx.globalAlpha = 0.6 * (1 - trail[i - 1].age) * emphasis(p.player_id);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }

    // The shot behind a fresh kill, from killer to victim.
    for (const event of line?.events ?? []) {
      const age = event.kind === 'kill' ? eventAge(event.t_ms, now, FIGHT_LINE_MS) : null;
      if (age === null || !event.from || !event.at) continue;
      const [a, b] = [project(event.from), project(event.at)];
      ctx.globalAlpha = 1 - age;
      ctx.strokeStyle = TEXT;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    // The coach's ground marks go under the players, the rest over them.
    const planned = planShare();
    const scale = look.scale;
    if (planned !== null) drawPlan(ctx, plan!.marks, project, scale, planned, { width, height }, { layer: 'ground' });

    if (following) for (const p of alive) {
      const sample = following.ids.includes(p.player_id) ? samplePlayer(overview.tracks[p.player_id], overview, now) : null;
      if (sample && sample.yaw !== null) drawSight(ctx, project(sample), heading(sample.yaw), 120 * Math.min(1, near / 2), p.color, Math.min(1, near - 1));
    }
    ctx.globalAlpha = 1;
    drawMarks(ctx, marks, project);
    const color = (id: string) => players.find(p => p.player_id === id)?.color ?? TEXT;
    drawSeen(ctx, marks, project, icons, color);
    if (planned !== null) drawSeen(ctx, plan!.marks.filter(isFindingMark), project, icons, color, markShares(plan!.marks, planned));

    for (const p of alive) {
      const sample = samplePlayer(overview.tracks[p.player_id], overview, now);
      if (!sample) continue;
      const at = project(sample);
      const icon = icons.get(p.player_id);
      screenPlayers.push({ ...at, id: p.player_id });
      ctx.globalAlpha = hovered === p.player_id ? 1 : emphasis(p.player_id);
      if (sample.yaw !== null) drawNose(ctx, at, heading(sample.yaw), icon ? radius : 6, p.color);
      drawMarker(ctx, at.x, at.y, p.color, icon, radius);
      drawBlinded(ctx, at, icon ? radius : 6, blindness(utility, p.player_id, now));
      if (concussed(utility, p.player_id, now)) drawConcussed(ctx, at, radius, now);
      if (hovered === p.player_id || focus === p.player_id) {
        ctx.strokeStyle = TEXT;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(at.x, at.y, radius + 3, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    ctx.globalAlpha = 1;
    drawBetterSpots(ctx, marks, project);

    // Hits flash on the player who took them.
    for (const marker of visibleMarkers(overview, now)) {
      if (marker.kind !== 'hit') continue;
      const at = project(marker);
      screenMarkers.push({ ...at, duelId: marker.duelId, kind: 'hit' });
      ctx.globalAlpha = 1 - 0.7 * marker.age;
      ctx.fillStyle = SHOT;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(at.x, at.y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    if (abilities) {
      for (const cast of insights?.casts ?? []) {
        const age = eventAge(cast.t_ms, now, CAST_MS);
        const icon = age === null ? undefined : data.castIcon(cast);
        if (age === null || !cast.at || !icon) continue;
        const at = project(cast.at);
        ctx.globalAlpha = Math.min(1, 3 * (1 - age)) * emphasis(cast.player_id);
        drawCast(ctx, at.x, at.y - radius - 14 - 6 * age, icon, players.find(p => p.player_id === cast.player_id)?.color ?? MUTED);
      }
    }
    ctx.globalAlpha = 1;

    if (planned !== null) drawPlan(ctx, plan!.marks, project, scale, planned, { width, height }, {
      layer: 'top', within: free, sides: plan!.sides, pulse: plan!.ms ? (performance.now() - plan!.start) / PULSE_MS : undefined,
      avoid: screenPlayers.map(p => ({ left: p.x - radius, top: p.y - radius, right: p.x + radius, bottom: p.y + radius })),
    });
  };

  const onFrame = (ts: number) => {
    frame = 0;
    if (destroyed) return;
    const dt = lastFrameTs === null ? 0 : Math.min(ts - lastFrameTs, MAX_FRAME_MS);
    lastFrameTs = ts;
    if (playback.state.playing) {
      const before = playback.state.time;
      playback.tick(dt);
      if (playback.state.time > before) options.onTick?.(before);
      if (destroyed) return;
    }
    draw();
    if (playback.state.playing || zoom || planMoves()) schedule();
    else lastFrameTs = null;
  };

  /** Draw on the next animation frame. Does nothing while a frame is already queued. */
  function schedule(): void {
    if (destroyed || frame) return;
    frame = requestAnimationFrame(onFrame);
  }

  const unsubscribe = playback.subscribe((_state, changed) => {
    if (changed.has('playing')) lastFrameTs = null;
    schedule();
  });
  const observer = new ResizeObserver(([entry]) => resize(entry));
  try {
    observer.observe(canvas, { box: 'device-pixel-content-box' });
  } catch { // Safari
    observer.observe(canvas);
  }
  slot.replaceChildren(root);
  resize();

  return {
    root, canvas, playback, timelines,
    zoomTo: (to, ms) => new Promise(resolve => {
      const interrupted = zoom?.arrive;
      following = to;
      readInset();
      zoom = { from: ms > 0 ? camera : null, drift, start: performance.now(), ms, arrive: resolve };
      interrupted?.();
      schedule();
    }),
    whereIs: id => {
      if (frame) draw(); // or the marker would be where it was before the last change
      const place = placeOf(id, playback.state.time);
      const at = place ? toScreen(place) : { x: width / 2, y: height / 2 };
      const box = canvas.getBoundingClientRect();
      return { x: box.left + at.x, y: box.top + at.y };
    },
    under: ({ clientX, clientY }) => {
      const rect = canvas.getBoundingClientRect();
      const [x, y] = [clientX - rect.left, clientY - rect.top];
      const player = screenPlayers.find(p => Math.hypot(p.x - x, p.y - y) <= 14)?.id;
      const duel = hitTest(screenMarkers, x, y, HIT_RADIUS_PX)?.duelId;
      return duel ? { duel } : { player };
    },
    mark: next => { marks = next; schedule(); },
    plan: (next, ms) => { plan = next.length ? { marks: next, start: performance.now(), ms, sides: new Map() } : null; schedule(); },
    hover: id => { if (id === hovered) return; hovered = id; schedule(); },
    showAbilities: on => { abilities = on; schedule(); },
    redraw: schedule,
    destroy: () => {
      destroyed = true;
      if (frame) cancelAnimationFrame(frame);
      unsubscribe();
      observer.disconnect();
      zoom?.arrive();
      zoom = null;
      root.remove();
    },
  };
}

/** A pointer on the rim of a player's marker, towards where they look. */
function drawNose(ctx: CanvasRenderingContext2D, at: Point, dir: Point, radius: number, color: string): void {
  const [nx, ny] = [-dir.y, dir.x];
  const base = radius - 1;
  ctx.beginPath();
  ctx.moveTo(at.x + dir.x * (radius + 9), at.y + dir.y * (radius + 9));
  ctx.lineTo(at.x + dir.x * base + nx * 7, at.y + dir.y * base + ny * 7);
  ctx.lineTo(at.x + dir.x * base - nx * 7, at.y + dir.y * base - ny * 7);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

/** What a player sees, fading out: the game's 103 degrees. */
function drawSight(ctx: CanvasRenderingContext2D, at: Point, dir: Point, reach: number, color: string, opacity: number): void {
  const half = (103 / 2) * (Math.PI / 180);
  const facing = Math.atan2(dir.y, dir.x);
  const fade = ctx.createRadialGradient(at.x, at.y, 0, at.x, at.y, reach);
  fade.addColorStop(0, `${color}66`);
  fade.addColorStop(1, `${color}00`);
  ctx.globalAlpha = Math.max(0, opacity);
  ctx.fillStyle = fade;
  ctx.beginPath();
  ctx.moveTo(at.x, at.y);
  ctx.arc(at.x, at.y, reach, facing - half, facing + half);
  ctx.closePath();
  ctx.fill();
}

function drawCast(ctx: CanvasRenderingContext2D, x: number, y: number, icon: HTMLImageElement, color: string): void {
  ctx.beginPath();
  ctx.roundRect(x - 12, y - 12, 24, 24, 6);
  ctx.fillStyle = INK;
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.drawImage(icon, x - 8, y - 8, 16, 16);
}

function drawGrid(ctx: CanvasRenderingContext2D, view: View, width: number, height: number): void {
  const step = gridStep(view.scale);
  const topLeft = screenToWorld(view, 0, 0);
  const bottomRight = screenToWorld(view, width, height);
  if ((bottomRight.x - topLeft.x) / step < 400 && (bottomRight.y - topLeft.y) / step < 400) {
    ctx.strokeStyle = GRID;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = Math.ceil(topLeft.x / step) * step; x <= bottomRight.x; x += step) {
      const sx = Math.round(worldToScreen(view, x, 0).x) + 0.5;
      ctx.moveTo(sx, 0); ctx.lineTo(sx, height);
    }
    for (let y = Math.ceil(topLeft.y / step) * step; y <= bottomRight.y; y += step) {
      const sy = Math.round(worldToScreen(view, 0, y).y) + 0.5;
      ctx.moveTo(0, sy); ctx.lineTo(width, sy);
    }
    ctx.stroke();
  }
  ctx.fillStyle = MUTED;
  ctx.font = '12px Archivo, system-ui, sans-serif';
  ctx.textBaseline = 'bottom';
  ctx.textAlign = 'left';
  ctx.fillText(`${formatMeters(step)} per square`, 10, height - 8);
}

/** World units are centimetres. */
function formatMeters(units: number): string {
  const m = units / 100;
  return `${Number.isInteger(m) ? m : m.toFixed(1)} m`;
}
