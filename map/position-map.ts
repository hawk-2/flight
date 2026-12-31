/** A still minimap with marked positions and a tooltip on each. Shared by the screens that plot where things happened. */
import './position-map.css';
import { fitView, worldToScreen, type Bounds } from '@roost/match/tracks';
import type { Place } from '@roost/match/types';
import { h } from '@roost/ui/dom';
import { drawHeat } from './heat';
import { INK, SHOT, TEXT, autoSizeCanvas, contentBox, drawMarker, drawMinimap, fitMap, type MapLayer } from './minimap';
import { minimapPoint } from './projection';

export interface Mark {
  x: number;
  y: number;
  color: string;
  /** Kills are dots and deaths are crosses, so colour is never the only cue. */
  shape: 'dot' | 'cross' | 'spike';
  label: string;
  /** Written inside a dot, e.g. the order of a kill in its round. */
  text?: string;
  icon?: HTMLImageElement;
  /** The other end of the fight. A line runs from there while the mark is highlighted. */
  from?: Place | null;
}

export interface PositionMapOptions {
  layer: MapLayer | null;
  bounds: Bounds;
  marks: Mark[];
  summary: string;
  /** Also shade where the marks crowd together. The marks get smaller to make room. */
  heat?: boolean;
  /** Places to shade in place of the marks, such as everywhere someone stood. */
  shade?: readonly Place[];
  /** Called when a mark is clicked, or chosen with Enter. */
  onSelect?: (index: number) => void;
  /** Called when the pointer or the arrow keys reach another mark, and with null when they leave. */
  onHover?: (index: number | null) => void;
}

/** Call it to remove the map. `highlight` picks out one mark, as hovering it does. */
export type PositionMap = (() => void) & { highlight(index: number | null): void };

const REACH_PX = 14;
/** Two numbers closer than this hide each other. */
const NUMBER_GAP_PX = 17;

export function mountPositionMap(slot: HTMLElement, options: PositionMapOptions): PositionMap {
  const { layer, marks, onSelect, onHover } = options;
  const canvas = h('canvas', { role: 'img', 'aria-label': options.summary, tabindex: onSelect && marks.length ? '0' : undefined });
  const tip = h('div', { class: 'map-tip', role: 'status', hidden: true });
  const frame = h('div', { class: 'position-map' }, canvas, tip);
  if (layer) {
    const box = contentBox(layer);
    frame.style.aspectRatio = String((box.right - box.left) / (box.bottom - box.top));
  }
  slot.replaceChildren(frame);
  if (!layer) slot.append(h('p', { class: 'note' }, 'No minimap for this map.'));

  let points: { x: number; y: number }[] = [];
  let active: number | null = null;

  const { stop, redraw } = autoSizeCanvas(canvas, (ctx, width, height) => {
    ctx.clearRect(0, 0, width, height);
    const square = layer ? fitMap(layer, width, height) : { left: 0, top: 0, size: Math.min(width, height) };
    const view = fitView(options.bounds, width, height);
    const project = (at: Place) => (layer ? minimapPoint(layer.asset, square, at.x, at.y) : worldToScreen(view, at.x, at.y));
    if (layer) drawMinimap(ctx, layer, square, options.heat || options.shade ? 0.36 : undefined);
    points = marks.map(project);
    if (marks.some(mark => mark.text)) points = spread(points, NUMBER_GAP_PX);
    if (options.heat || options.shade) drawHeat(ctx, options.shade?.map(project) ?? points, square, width, height, layer?.image);

    const size = options.heat ? 0.7 : 1;
    const drawMark = (index: number, scale: number) => {
      const mark = marks[index];
      const at = points[index];
      if (mark.shape === 'cross') drawCross(ctx, at.x, at.y, mark.color, 5 * scale);
      else if (mark.shape === 'spike') drawSpike(ctx, at.x, at.y, 8 * scale);
      else if (mark.text) drawNumber(ctx, at.x, at.y, mark.color, mark.text, 9 * scale);
      else drawMarker(ctx, at.x, at.y, mark.color, mark.icon, 10 * scale);
    };
    marks.forEach((_, index) => {
      if (index === active) return;
      ctx.globalAlpha = active === null ? 1 : 0.35;
      drawMark(index, size);
    });
    ctx.globalAlpha = 1;
    if (active === null) return;
    const { from } = marks[active];
    if (from) drawFight(ctx, project(from), points[active]);
    drawMark(active, 1.35);
  });

  const show = (index: number | null) => {
    if (index === active) return;
    active = index;
    redraw();
    tip.hidden = index === null;
    if (index === null) return;
    const at = points[index];
    tip.textContent = marks[index].label;
    const { width, height } = canvas.getBoundingClientRect();
    tip.style.left = `${Math.max(0, Math.min(at.x + 14, width - tip.offsetWidth))}px`;
    tip.style.top = `${at.y + 16 + tip.offsetHeight > height ? Math.max(0, at.y - 16 - tip.offsetHeight) : at.y + 16}px`;
  };
  const pick = (index: number | null) => {
    if (index === active) return;
    show(index);
    onHover?.(index);
  };
  const nearest = (event: MouseEvent): number | null => {
    const rect = canvas.getBoundingClientRect();
    let best: number | null = null;
    let reach = REACH_PX;
    points.forEach((point, index) => {
      const distance = Math.hypot(point.x - event.clientX + rect.left, point.y - event.clientY + rect.top);
      if (distance <= reach) { best = index; reach = distance; }
    });
    return best;
  };

  let armed: number | null = null;
  canvas.addEventListener('pointerdown', event => { armed = active; if (event.pointerType !== 'mouse') pick(nearest(event)); });
  canvas.addEventListener('pointermove', event => {
    const index = nearest(event);
    canvas.style.cursor = onSelect && index !== null ? 'pointer' : '';
    pick(index);
  });
  canvas.addEventListener('pointerleave', event => { if (event.pointerType === 'mouse') pick(null); });
  canvas.addEventListener('click', event => {
    const index = nearest(event);
    // The first tap on a touch screen shows what a mark is, the second opens it.
    const touch = (event as PointerEvent).pointerType === 'touch';
    if (index !== null && (!touch || armed === index)) onSelect?.(index);
  });
  canvas.addEventListener('blur', () => pick(null));
  canvas.addEventListener('keydown', event => {
    if (!onSelect || !marks.length) return;
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (step) pick(active === null ? (step > 0 ? 0 : marks.length - 1) : (active + step + marks.length) % marks.length);
    else if (event.key === 'Enter' && active !== null) onSelect(active);
    else return;
    event.preventDefault();
  });

  return Object.assign(() => { stop(); slot.replaceChildren(); }, { highlight: show });
}

/** Nudges points apart until none are closer than `gap`, or a few rounds have passed. */
export function spread(points: readonly { x: number; y: number }[], gap: number): { x: number; y: number }[] {
  const out = points.map(p => ({ ...p }));
  for (let round = 0; round < 12; round++) {
    let moved = false;
    for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const [a, b] = [out[i], out[j]];
        const distance = Math.hypot(b.x - a.x, b.y - a.y);
        if (distance >= gap - 0.5) continue;
        const [dx, dy] = distance ? [(b.x - a.x) / distance, (b.y - a.y) / distance] : [1, 0];
        const push = (gap - distance) / 2;
        a.x -= dx * push; a.y -= dy * push;
        b.x += dx * push; b.y += dy * push;
        moved = true;
      }
    }
    if (!moved) break;
  }
  return out;
}

/** A line from the killer to the victim, with a ring where the killer stood. */
export function drawFight(ctx: CanvasRenderingContext2D, from: Place, to: Place): void {
  for (const [style, width] of [[INK, 5], [TEXT, 2]] as const) {
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y); ctx.lineTo(to.x, to.y);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(from.x, from.y, 4, 0, Math.PI * 2);
  ctx.fillStyle = TEXT;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.stroke();
}

export function drawCross(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, reach = 5): void {
  ctx.lineCap = 'round';
  // A dark outline keeps the cross readable over the floor of the minimap.
  for (const [style, width] of [[INK, reach + 1], [color, reach / 2]] as const) {
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x - reach, y - reach); ctx.lineTo(x + reach, y + reach);
    ctx.moveTo(x + reach, y - reach); ctx.lineTo(x - reach, y + reach);
    ctx.stroke();
  }
}

/** The planted spike: a diamond, in the colour kept for it. */
export function drawSpike(ctx: CanvasRenderingContext2D, x: number, y: number, reach = 8): void {
  ctx.beginPath();
  ctx.moveTo(x, y - reach); ctx.lineTo(x + reach * 0.8, y); ctx.lineTo(x, y + reach); ctx.lineTo(x - reach * 0.8, y);
  ctx.closePath();
  ctx.fillStyle = SHOT;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.stroke();
}

function drawNumber(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, text: string, radius: number): void {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.font = `700 ${radius + 3}px Archivo, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 0.5);
}
