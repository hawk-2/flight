import { aimOf } from './duel';
import { timeScale, type TimeScale } from './time-scale';
import type { Playback } from './state';
import type { Aim, DuelClip } from '@roost/match/types';
import { h, info } from '@roost/ui/dom';
import './aim-graph.css';

/**
 * How far the crosshair was from the opponent's head, lined up with the timeline above it, with a mark
 * for each shot. Click or drag to seek. Returns a cleanup function.
 */

/** Matches the timeline's marks in duel-view.css, which match the range input's thumb travel. */
export const PLOT_INSET_PX = 8;
export const GRAPH_HEIGHT_PX = 84;
const PAD_TOP = 8;
const PAD_BOTTOM = 7;
export const Y_MIN_MAX_DEG = 10;
export const Y_CAP_DEG = 45;
export const CAPTION = 'Angle from the crosshair to the opponent\u2019s head. Dots are shots that hit, crosses are misses. The way in, up to the notch on the timeline, is drawn shorter than it ran. Drag to scrub.';
export const EMPTY_TEXT = 'No aim data for this duel';

/** The same values as the tokens in style.css, which a canvas can't read. */
const COLORS = {
  line: '#edf1f3',
  hit: '#f2c14e',
  miss: '#9aa8b2',
  text: '#6b7984',
  guide: '#27323b',
  baseline: '#3a4853',
  playhead: '#9aa8b2',
  surface: '#131a20',
};

export interface AimSeries { t_ms: number[]; error_deg: number[] }
export interface Plot { left: number; right: number; top: number; bottom: number }

/** Drops samples that are not finite numbers (or have no partner), then sorts by time. */
export function cleanAim(aim: Pick<Aim, 't_ms' | 'error_deg'> | null | undefined): AimSeries {
  const t_ms: number[] = [];
  const error_deg: number[] = [];
  if (!aim || !Array.isArray(aim.t_ms) || !Array.isArray(aim.error_deg)) return { t_ms, error_deg };
  const pairs: [number, number][] = [];
  const n = Math.min(aim.t_ms.length, aim.error_deg.length);
  for (let i = 0; i < n; i++) {
    const t = aim.t_ms[i];
    const e = aim.error_deg[i];
    if (Number.isFinite(t) && Number.isFinite(e)) pairs.push([t, e]);
  }
  pairs.sort((a, b) => a[0] - b[0]);
  for (const [t, e] of pairs) {
    t_ms.push(t);
    error_deg.push(e);
  }
  return { t_ms, error_deg };
}

/** Nearest-rank percentile, p in [0, 1]. NaN for an empty list. */
export function percentile(values: readonly number[], p: number): number {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil(Math.max(0, Math.min(1, p)) * sorted.length);
  return sorted[Math.max(0, rank - 1)];
}

/** Top of the y axis: a multiple of 5 at or above the 95th percentile, at least 10, at most 45. */
export function chooseYMax(errors: readonly number[]): number {
  const p95 = percentile(errors.filter(Number.isFinite), 0.95);
  if (!Number.isFinite(p95)) return Y_MIN_MAX_DEG;
  return Math.min(Y_CAP_DEG, Math.max(Y_MIN_MAX_DEG, Math.ceil(p95 / 5) * 5));
}

/** Degrees at which to draw a guide line: every 5 up to 20, every 10 above that. Always starts at 0. */
export function guideValues(yMax: number): number[] {
  const step = yMax <= 20 ? 5 : 10;
  const out: number[] = [];
  for (let v = 0; v <= yMax; v += step) out.push(v);
  return out;
}

/** Plot rectangle inside a canvas of the given CSS size. */
export function plotRect(width: number, height: number): Plot {
  const left = PLOT_INSET_PX;
  return { left, right: Math.max(left + 1, width - PLOT_INSET_PX), top: PAD_TOP, bottom: Math.max(PAD_TOP + 1, height - PAD_BOTTOM) };
}

/** Clip time to x. Times outside the clip land on the plot edges. */
export function timeToX(t: number, scale: TimeScale, plot: Pick<Plot, 'left' | 'right'>): number {
  return plot.left + scale.at(t) * (plot.right - plot.left);
}

/** Inverse of timeToX. x outside the plot gives the clip start or end. */
export function xToTime(x: number, scale: TimeScale, plot: Pick<Plot, 'left' | 'right'>): number {
  const width = plot.right - plot.left;
  const f = width > 0 ? (x - plot.left) / width : 0;
  return scale.time(Math.max(0, Math.min(1, f)));
}

/** Degrees to y. 0 is the bottom of the plot; anything above yMax is held at the top. */
export function degToY(deg: number, yMax: number, plot: Pick<Plot, 'top' | 'bottom'>): number {
  const f = yMax > 0 ? deg / yMax : 0;
  return plot.bottom - Math.max(0, Math.min(1, f)) * (plot.bottom - plot.top);
}

/** Index of the sample nearest to t in an ascending time list, or -1 when empty. */
export function sampleIndexAt(times: readonly number[], t: number): number {
  if (!times.length) return -1;
  let lo = 0;
  let hi = times.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && t - times[lo - 1] <= times[lo] - t) return lo - 1;
  return lo;
}

const deg1 = (v: number) => `${v.toFixed(1)}°`;

/** Plain-text summary for the canvas aria-label. */
export function summarizeAim(aim: AimSeries, firstShotMs: number | null): string {
  if (!aim.error_deg.length) return EMPTY_TEXT;
  const smallest = Math.min(...aim.error_deg);
  if (firstShotMs !== null && Number.isFinite(firstShotMs)) {
    const at = aim.error_deg[sampleIndexAt(aim.t_ms, firstShotMs)];
    return `Crosshair error: ${deg1(at)} at the first shot, smallest ${deg1(smallest)}`;
  }
  return `Crosshair error: smallest ${deg1(smallest)}, largest ${deg1(Math.max(...aim.error_deg))}, no shots fired`;
}

interface GraphModel {
  aim: AimSeries;
  yMax: number;
  scale: TimeScale;
  shots: { t: number; hit: boolean }[];
}

function draw(ctx: CanvasRenderingContext2D, width: number, height: number, model: GraphModel, time: number): void {
  const { aim, yMax, scale } = model;
  const plot = plotRect(width, height);
  const x = (t: number) => timeToX(t, scale, plot);
  const y = (d: number) => degToY(d, yMax, plot);
  ctx.clearRect(0, 0, width, height);

  ctx.font = '10px Archivo, system-ui, sans-serif';
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.lineWidth = 1;
  for (const v of guideValues(yMax)) {
    const gy = Math.round(y(v)) + 0.5;
    ctx.strokeStyle = v === 0 ? COLORS.baseline : COLORS.guide;
    ctx.beginPath();
    ctx.moveTo(plot.left, gy);
    ctx.lineTo(plot.right, gy);
    ctx.stroke();
    ctx.fillStyle = COLORS.text;
    if (gy > plot.top + 10) ctx.fillText(`${v}°`, plot.left + 3, gy - 3);
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(plot.left, plot.top - 1, plot.right - plot.left, plot.bottom - plot.top + 2);
  ctx.clip();
  ctx.strokeStyle = COLORS.line;
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  aim.t_ms.forEach((t, i) => {
    if (i === 0) ctx.moveTo(x(t), y(aim.error_deg[i]));
    else ctx.lineTo(x(t), y(aim.error_deg[i]));
  });
  ctx.stroke();
  ctx.restore();

  const px = Math.round(x(time)) + 0.5;
  ctx.strokeStyle = COLORS.playhead;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(px, 0);
  ctx.lineTo(px, height);
  ctx.stroke();

  for (const { t, hit } of model.shots) {
    const sx = x(t);
    const sy = y(aim.error_deg[sampleIndexAt(aim.t_ms, t)]);
    ctx.beginPath();
    if (hit) {
      ctx.arc(sx, sy, 4, 0, Math.PI * 2);
      ctx.fillStyle = COLORS.hit;
      ctx.strokeStyle = COLORS.surface;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fill();
    } else {
      ctx.moveTo(sx - 3.5, sy - 3.5); ctx.lineTo(sx + 3.5, sy + 3.5);
      ctx.moveTo(sx + 3.5, sy - 3.5); ctx.lineTo(sx - 3.5, sy + 3.5);
      ctx.strokeStyle = COLORS.surface;
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.strokeStyle = COLORS.miss;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
}

export function mountAimGraph(slot: HTMLElement, clip: DuelClip, playback: Playback, trace: Pick<Aim, 't_ms' | 'error_deg'> | null = aimOf(clip, clip.subject_id)): () => void {
  const aim = cleanAim(trace);
  if (!aim.error_deg.length) {
    slot.replaceChildren(h('p', { class: 'aim-graph__empty' }, EMPTY_TEXT));
    return () => slot.replaceChildren();
  }

  // Clips made from damage alone only hold shots that hit, and don't say so.
  const shots = clip.shots.filter(shot => shot.player_id === clip.subject_id).map(shot => ({ t: shot.t_ms, hit: shot.hit !== false }));
  const scale = timeScale(clip);
  // On the way in the opponent can be anywhere behind a wall. Those angles would flatten the fight's.
  const model: GraphModel = { aim, yMax: chooseYMax(aim.error_deg.filter((_, i) => aim.t_ms[i] >= scale.fight)), scale, shots };

  const canvas = h('canvas', { role: 'img', 'aria-label': summarizeAim(aim, shots.length ? Math.min(...shots.map(shot => shot.t)) : null) });
  const now = h('span', { class: 'aim-graph__now num', 'aria-hidden': 'true' });
  slot.replaceChildren(h('div', { class: 'aim-graph' }, h('div', { class: 'aim-graph__side' }, info(CAPTION), now), canvas));

  const ctx = canvas.getContext('2d');
  let width = 0;
  let lastDrawnTime = NaN;

  const render = () => {
    now.textContent = deg1(aim.error_deg[sampleIndexAt(aim.t_ms, playback.state.time)]);
    if (!ctx || !width) return;
    lastDrawnTime = playback.state.time;
    draw(ctx, width, GRAPH_HEIGHT_PX, model, lastDrawnTime);
  };

  const resize = (cssWidth: number) => {
    if (!ctx || !(cssWidth > 0)) return;
    const dpr = window.devicePixelRatio || 1;
    width = cssWidth;
    canvas.width = Math.round(cssWidth * dpr);
    canvas.height = Math.round(GRAPH_HEIGHT_PX * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    render();
  };

  const observer = new ResizeObserver((entries) => {
    const entry = entries[entries.length - 1];
    if (entry) resize(entry.contentRect.width);
  });
  observer.observe(canvas);
  resize(canvas.getBoundingClientRect().width);

  const unsubscribe = playback.subscribe((state, changed) => {
    if (changed.has('time') && state.time !== lastDrawnTime) render();
  });

  const seek = (event: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    const t = xToTime(event.clientX - rect.left, model.scale, plotRect(rect.width, GRAPH_HEIGHT_PX));
    playback.set({ time: Math.round(t), playing: false });
  };
  const onDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    seek(event);
  };
  const onMove = (event: PointerEvent) => {
    if (canvas.hasPointerCapture(event.pointerId)) seek(event);
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);

  return () => {
    observer.disconnect();
    unsubscribe();
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointermove', onMove);
    slot.replaceChildren();
  };
}
