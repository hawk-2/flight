/** Draws the coach's plan on the map, one mark after another: where to smoke, where enemies usually are, where to stand. */
import type { FindingMark, Place, PlanMark } from '@roost/match/types';
import type { Box, Point } from './camera';
import { BAD, badge, drawBetterSpots, drawMarks, GOOD, markPlaces, type ShareOf } from './marks';
import { INK, MUTED, TEXT } from './minimap';

export type { PlanMark };
export interface Size { width: number; height: number }

export interface PlanOptions {
  /** What to draw. `ground` goes under the players and `top` over them. Both when left out. */
  layer?: 'ground' | 'top';
  /** Beats so far of the ring around common spots. Without it there's no ring. */
  pulse?: number;
  /** What the labels keep inside of. The whole canvas when left out. */
  within?: Box;
  /** What labels should rather not cover, such as players. */
  avoid?: readonly Box[];
  /** Keep the same one between frames, so a label stays on its side while the map moves. */
  sides?: Map<number, Side>;
}

const MARKER = 11;
const PAD_X = 8;
const PAD_Y = 5;
const NAME_LINE = 16;
const SEEN_LINE = 14;
const LABEL_MAX = 200;
const MARGIN = 6;
const NAME_FONT = '650 13px Archivo, system-ui, sans-serif';
const SEEN_FONT = '550 11.5px Archivo, system-ui, sans-serif';

type Extra = Exclude<PlanMark, FindingMark>;
const isExtra = (mark: PlanMark): mark is Extra => mark.type === 'smoke' || mark.type === 'common' || mark.type === 'stand';
export const isFindingMark = (mark: PlanMark): mark is FindingMark => !isExtra(mark);

/** Every place the marks touch, to keep them all in view. */
export function planPlaces(marks: readonly PlanMark[]): Place[] {
  return marks.flatMap(mark => {
    if (isFindingMark(mark)) return markPlaces([mark]);
    if (mark.type !== 'smoke') return [mark.at];
    const { at: { x, y }, radius } = mark;
    return [{ x: x - radius, y }, { x: x + radius, y }, { x, y: y - radius }, { x, y: y + radius }];
  });
}

// ---------- one after another ----------

/** How much later each mark starts, as a share of the time one takes. */
const LAG = 0.6;

/** How far mark `index` of `count` is, when all of them together are at `share`. */
export function markShare(share: number, index: number, count: number): number {
  const each = 1 / (1 + LAG * (count - 1));
  const linear = Math.min(1, Math.max(0, (share - index * LAG * each) / each));
  return share >= 1 ? 1 : 1 - (1 - linear) ** 3;
}

export function markShares(marks: readonly PlanMark[], share: number): ShareOf {
  const shares = new Map<PlanMark, number>(marks.map((mark, i) => [mark, markShare(share, i, marks.length)]));
  return mark => shares.get(mark) ?? 1;
}

// ---------- labels ----------

/** Which of the places around its marker a label took. */
export type Side = number;
export interface LabelRequest {
  /** The marker's middle, and how far it reaches. */
  at: Point; reach: number;
  full: Size;
  /** Without the second line. */
  short: Size | null;
}
export interface PlacedLabel { box: Box; short: boolean; side: Side; /** So far from its marker that it needs a line to it. */ apart: boolean }

/** Right, left, under, over, then the corners. */
const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
const NUDGES = [4, 18, 36, 58];

const overlap = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const around = ({ at, reach }: LabelRequest): Box => ({ left: at.x - reach, top: at.y - reach, right: at.x + reach, bottom: at.y + reach });

/**
 * A place for each label: inside `within`, clear of the markers and the other labels, and of `avoid` if it can.
 * One that doesn't fit loses its second line first, then goes over `avoid`, and is null when even that has no room.
 */
export function placeLabels(requests: readonly LabelRequest[], within: Box, avoid: readonly Box[] = [], sides?: ReadonlyMap<number, Side>, markers: readonly Box[] = []): (PlacedLabel | null)[] {
  const taken: Box[] = [...markers, ...requests.map(around)];
  return requests.map((request, index) => {
    const { at, reach } = request;
    if (at.x < within.left || at.x > within.right || at.y < within.top || at.y > within.bottom) return null;
    const last = sides?.get(index);
    const order = NUDGES.flatMap((_, n) => AROUND.map((_, i) => n * AROUND.length + i));
    if (last !== undefined) order.unshift(last);
    const find = (size: Size, short: boolean, clear: readonly Box[]): PlacedLabel | null => {
      for (const side of order) {
        const [dx, dy] = AROUND[side % AROUND.length];
        const nudge = NUDGES[Math.floor(side / AROUND.length)];
        // Corners start from the marker's rim rather than from the corner of the box around it.
        const out = (reach + nudge) * (dx && dy ? 0.75 : 1);
        const left = at.x + dx * out - (dx < 0 ? size.width : dx ? 0 : size.width / 2);
        const top = at.y + dy * out - (dy < 0 ? size.height : dy ? 0 : size.height / 2);
        const box = { left, top, right: left + size.width, bottom: top + size.height };
        // Slid along the edge when only that is in the way.
        const slideX = dx ? 0 : Math.max(within.left - box.left, 0) + Math.min(within.right - box.right, 0);
        const slideY = dy ? 0 : Math.max(within.top - box.top, 0) + Math.min(within.bottom - box.bottom, 0);
        const moved = { left: box.left + slideX, right: box.right + slideX, top: box.top + slideY, bottom: box.bottom + slideY };
        if (moved.left < within.left || moved.right > within.right || moved.top < within.top || moved.bottom > within.bottom) continue;
        if (clear.some(other => overlap(moved, other))) continue;
        return { box: moved, short, side, apart: nudge > NUDGES[0] };
      }
      return null;
    };
    const all = [...taken, ...avoid];
    const { full, short } = request;
    const label = find(full, false, all) ?? (short && find(short, true, all)) ?? find(short ?? full, !!short, taken);
    if (label) taken.push(label.box);
    return label;
  });
}

function fitText(ctx: CanvasRenderingContext2D, text: string, most: number): string {
  if (ctx.measureText(text).width <= most) return text;
  let cut = text;
  while (cut && ctx.measureText(`${cut}…`).width > most) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

// ---------- drawing ----------

/** `scale` is px per game unit. `share`, 0 to 1, is how far the plan has drawn in: at 1 only the pulse moves. */
export function drawPlan(ctx: CanvasRenderingContext2D, marks: readonly PlanMark[], project: (at: Place) => Point, scale: number, share: number, size: Size, options: PlanOptions = {}): void {
  const { layer } = options;
  const shareOf = markShares(marks, share);
  const of = (mark: PlanMark) => shareOf(mark as FindingMark);
  const found = marks.filter(isFindingMark);
  ctx.save();
  ctx.globalAlpha = 1;
  if (layer !== 'top') {
    for (const mark of marks) if (mark.type === 'smoke' && of(mark)) drawSmoke(ctx, project(mark.at), mark.radius * scale, of(mark));
    drawMarks(ctx, found, project, shareOf);
  }
  if (layer !== 'ground') {
    drawBetterSpots(ctx, found, project, shareOf);
    const named = marks.filter(mark => mark.type === 'common' || mark.type === 'stand');
    const labels = layLabels(ctx, named, project, size, options, found);
    labels.forEach((label, i) => { if (label?.apart) drawLeader(ctx, project(named[i].at), label.box, named[i].type === 'stand' ? GOOD : BAD, labelShare(of(named[i]))); });
    // The first is the most important, so it goes on top.
    for (const mark of [...named].reverse()) {
      const at = project(mark.at);
      if (mark.type === 'common' && options.pulse !== undefined && of(mark) === 1) drawPulse(ctx, at, options.pulse % 1);
      const radius = MARKER * of(mark);
      if (radius < 1) continue;
      if (mark.type === 'stand') badge(ctx, at, GOOD, '★', radius);
      else if (mark.order !== null) badge(ctx, at, BAD, String(mark.order), radius);
      else drawPerson(ctx, at, radius);
    }
    labels.forEach((label, i) => { if (label) drawLabel(ctx, label, labelShare(of(named[i]))); });
  }
  ctx.restore();
}

/** The marker first, then its name. */
const labelShare = (share: number) => Math.max(0, (share - 0.4) / 0.6);

interface Label extends PlacedLabel { name: string; seen: string | null }

function layLabels(ctx: CanvasRenderingContext2D, named: readonly Exclude<Extra, { type: 'smoke' }>[], project: (at: Place) => Point, size: Size, options: PlanOptions, found: readonly FindingMark[]): (Label | null)[] {
  const area = options.within ?? { left: 0, top: 0, right: size.width, bottom: size.height };
  const within = { left: area.left + MARGIN, top: area.top + MARGIN, right: area.right - MARGIN, bottom: area.bottom - MARGIN };
  const most = Math.max(40, Math.min(LABEL_MAX, within.right - within.left) - 2 * PAD_X);
  const texts: { name: string; seen: string | null }[] = [];
  const requests = named.map((mark): LabelRequest => {
    ctx.font = NAME_FONT;
    const name = fitText(ctx, mark.name, most);
    const seen = mark.type === 'common' && mark.seen ? `${mark.seen.count} of ${mark.seen.of} rounds` : null;
    const short = { width: ctx.measureText(name).width + 2 * PAD_X, height: NAME_LINE + 2 * PAD_Y };
    texts.push({ name, seen });
    const at = project(mark.at);
    if (!seen) return { at, reach: MARKER + 1, full: short, short: null };
    ctx.font = SEEN_FONT;
    return { at, reach: MARKER + 1, full: { width: Math.max(short.width, ctx.measureText(seen).width + 2 * PAD_X), height: short.height + SEEN_LINE }, short };
  });
  const signs = found.flatMap((mark): Box[] => {
    if (mark.type !== 'line' && mark.type !== 'spot' && mark.type !== 'step') return [];
    const { x, y } = project(mark.type === 'line' ? mark.to : mark.at);
    const lift = mark.type === 'step' ? 14 : 0;
    return [{ left: x - 10, right: x + 10, top: y - lift - 10, bottom: y - lift + 10 }];
  });
  return placeLabels(requests, within, options.avoid, options.sides, signs).map((label, i) => {
    if (label) options.sides?.set(i, label.side);
    return label && { ...label, ...texts[i] };
  });
}

function drawLabel(ctx: CanvasRenderingContext2D, { box: { left, top, right, bottom }, short, name, seen }: Label, share: number): void {
  ctx.save();
  ctx.globalAlpha = share;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.beginPath();
  ctx.roundRect(left, top, right - left, bottom - top, 6);
  ctx.fillStyle = 'rgba(11, 16, 20, .9)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(237, 241, 243, .16)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = TEXT;
  ctx.font = NAME_FONT;
  ctx.fillText(name, left + PAD_X, top + PAD_Y + NAME_LINE / 2 + 0.5);
  if (seen && !short) {
    ctx.fillStyle = MUTED;
    ctx.font = SEEN_FONT;
    ctx.fillText(seen, left + PAD_X, top + PAD_Y + NAME_LINE + SEEN_LINE / 2);
  }
  ctx.restore();
}

/** Goes under the markers. */
function drawLeader(ctx: CanvasRenderingContext2D, at: Point, box: Box, color: string, share: number): void {
  ctx.save();
  ctx.globalAlpha = share;
  for (const [style, width] of [[INK, 4], [color, 1.5]] as const) {
    ctx.beginPath();
    ctx.moveTo(at.x, at.y);
    ctx.lineTo(Math.min(box.right, Math.max(box.left, at.x)), Math.min(box.bottom, Math.max(box.top, at.y)));
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  ctx.restore();
}

/** A light disc of its true size, with a cloud in the middle. */
function drawSmoke(ctx: CanvasRenderingContext2D, at: Point, radius: number, share: number): void {
  const reach = radius * share;
  const fill = ctx.createRadialGradient(at.x, at.y, 0, at.x, at.y, reach);
  fill.addColorStop(0, 'rgba(226, 234, 240, .62)');
  fill.addColorStop(0.7, 'rgba(226, 234, 240, .46)');
  fill.addColorStop(1, 'rgba(226, 234, 240, .3)');
  ctx.beginPath();
  ctx.arc(at.x, at.y, reach, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  for (const [style, width] of [[INK, 5], [TEXT, 2.5]] as const) {
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  const cloud = Math.min(12, radius * 0.5);
  if (cloud < 5) return;
  ctx.save();
  ctx.globalAlpha = share;
  ctx.fillStyle = INK;
  ctx.translate(at.x, at.y);
  ctx.scale(cloud / 12, cloud / 12);
  ctx.beginPath();
  for (const [x, y, r] of [[-6, 2, 5], [0, -2.5, 6.5], [6.5, 2, 5]]) { ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, Math.PI * 2); }
  ctx.rect(-6, 1, 12.5, 6);
  ctx.fill();
  ctx.restore();
}

/** An enemy's head and shoulders, where there's no number to show. */
function drawPerson(ctx: CanvasRenderingContext2D, at: Point, radius: number): void {
  badge(ctx, at, BAD, '', radius);
  const unit = radius / MARKER;
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.arc(at.x, at.y - 3 * unit, 3 * unit, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(at.x, at.y + 6 * unit, 5.2 * unit, Math.PI, 0);
  ctx.closePath();
  ctx.fill();
}

function drawPulse(ctx: CanvasRenderingContext2D, at: Point, beat: number): void {
  ctx.save();
  ctx.globalAlpha = 0.55 * (1 - beat);
  ctx.strokeStyle = BAD;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(at.x, at.y, MARKER + 14 * beat, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}
