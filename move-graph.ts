/** How fast the player ran, under the aim graph and on the same scale, with every shot on it: green when they had stopped, red when not. */
import { MOVING_MPS, speedAt } from './movement';
import type { ShotMark } from './crosshair';
import { timeScale } from './time-scale';
import type { Playback } from './state';
import type { DuelClip } from '@roost/match/types';
import { h, info } from '@roost/ui/dom';
import { plotRect, timeToX, xToTime } from './aim-graph';
import './move-graph.css';

const HEIGHT_PX = 56;
/** Running with a rifle, the least the scale goes up to. */
const RUN_MPS = 5.4;
const CAPTION = `The player’s speed. Below the dashed line, ${MOVING_MPS} m/s, bullets go close to where you aim. Above it, you get movement inaccuracy. Dots are shots: green when stopped, red when moving.`;
/** The same values as the tokens in style.css, which a canvas can't read. */
const INK = { line: '#edf1f3', still: '#46c98b', moving: '#f0855c', neutral: '#9aa8b2', band: 'rgb(70 201 139 / .13)', limit: 'rgb(70 201 139 / .7)', edge: '#131a20' };

export function mountMoveGraph(slot: HTMLElement, clip: DuelClip, shots: readonly ShotMark[], playback: Playback): () => void {
  const track = clip.tracks[clip.subject_id];
  const points = (track?.t_ms ?? []).flatMap(t => {
    const mps = t >= clip.start_ms && t <= clip.end_ms ? speedAt(track, t) : null;
    return mps === null ? [] : [{ t, mps }];
  });
  if (!points.length) return () => {};
  const top = Math.max(RUN_MPS, ...points.map(p => Math.min(p.mps, 8)));
  const scale = timeScale(clip);
  const moving = shots.filter(shot => shot.moving).length;
  const canvas = h('canvas', { role: 'img', 'aria-label': shots.length ? `Speed. Moving at ${moving} of ${shots.length} shots` : 'Speed. No shots' });
  const now = h('span', { class: 'aim-graph__now num', 'aria-hidden': 'true' });
  slot.replaceChildren(h('div', { class: 'aim-graph move-graph' }, h('div', { class: 'aim-graph__side' }, info(CAPTION), now), canvas));

  const ctx = canvas.getContext('2d');
  const draw = () => {
    const { time } = playback.state;
    const speed = speedAt(track, time);
    now.textContent = speed === null ? '' : `${speed.toFixed(1)} m/s`;
    const width = canvas.clientWidth;
    if (!ctx || !width) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(width * ratio)) { canvas.width = Math.round(width * ratio); canvas.height = Math.round(HEIGHT_PX * ratio); }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, HEIGHT_PX);
    const plot = plotRect(width, HEIGHT_PX);
    const x = (t: number) => timeToX(t, scale, plot);
    const y = (mps: number) => plot.bottom - (Math.min(mps, top) / top) * (plot.bottom - plot.top);
    ctx.fillStyle = INK.band;
    ctx.fillRect(plot.left, y(MOVING_MPS), plot.right - plot.left, plot.bottom - y(MOVING_MPS));
    ctx.strokeStyle = INK.limit;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(plot.left, y(MOVING_MPS));
    ctx.lineTo(plot.right, y(MOVING_MPS));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = INK.line;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    points.forEach((p, i) => { if (i) ctx.lineTo(x(p.t), y(p.mps)); else ctx.moveTo(x(p.t), y(p.mps)); });
    ctx.stroke();
    ctx.strokeStyle = INK.neutral;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(x(time)) + 0.5, 0);
    ctx.lineTo(Math.round(x(time)) + 0.5, HEIGHT_PX);
    ctx.stroke();
    for (const shot of shots) {
      if (shot.mps === null) continue;
      ctx.beginPath();
      ctx.arc(x(shot.t_ms), y(shot.mps), 4, 0, 2 * Math.PI);
      ctx.fillStyle = shot.moving === null ? INK.neutral : shot.moving ? INK.moving : INK.still;
      ctx.strokeStyle = INK.edge;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fill();
    }
  };
  const observer = new ResizeObserver(draw);
  observer.observe(canvas);
  const unsubscribe = playback.subscribe((_, changed) => { if (changed.has('time')) draw(); });
  const seek = (event: PointerEvent) => {
    const box = canvas.getBoundingClientRect();
    playback.set({ time: Math.round(xToTime(event.clientX - box.left, scale, plotRect(box.width, HEIGHT_PX))), playing: false });
  };
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    seek(event);
  });
  canvas.addEventListener('pointermove', event => { if (canvas.hasPointerCapture(event.pointerId)) seek(event); });
  draw();
  return () => { observer.disconnect(); unsubscribe(); slot.replaceChildren(); };
}
