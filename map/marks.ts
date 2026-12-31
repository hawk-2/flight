/** Draws what a finding points at: angles somebody checked or didn't, and better places to stand. */
import type { FindingMark, Place } from '@roost/match/types';
import { drawMarker, INK, SHOT, TEXT } from './minimap';
import { drawCross } from './position-map';

export const GOOD = '#46c98b';
export const BAD = '#f0855c';
/** Colour is never the only cue: an unchecked angle is also dashed and ends in "!", a checked one in a tick. */
const LINES = {
  unchecked: { color: BAD, dash: [7, 6], sign: '!' },
  checked: { color: GOOD, dash: [], sign: '✓' },
  teammate: { color: TEXT, dash: [2, 6], sign: '✓' },
} as const;

/** How far a mark has been drawn in, 0 to 1. */
export type ShareOf = (mark: FindingMark) => number;
const DONE: ShareOf = () => 1;

export function drawMarks(ctx: CanvasRenderingContext2D, marks: readonly FindingMark[], project: (at: Place) => Place, shareOf = DONE): void {
  // The analysis puts the angle that mattered last. The others are what else was open.
  const main = marks.filter(mark => mark.type === 'line').at(-1);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const mark of marks) {
    const share = shareOf(mark);
    if (!share) continue;
    if (mark.type === 'path') {
      const points = partOf(mark.points.map(project), share);
      const enemy = mark.state === 'enemy';
      // A walk others could hear is dotted like footprints, so its colour isn't the only cue.
      stroke(ctx, points, enemy || mark.state === 'loud' ? BAD : GOOD, mark.state === 'loud' ? [1, 7] : [], mark.state === 'loud' ? 5 : 3);
      if (enemy) arrow(ctx, points, BAD);
    } else if (mark.type === 'sound') {
      const at = project(mark.at);
      const edge = project({ ...mark.at, x: mark.at.x + mark.radius });
      ripple(ctx, at, Math.hypot(edge.x - at.x, edge.y - at.y) * share);
    } else if (mark.type === 'line') {
      const { color, dash, sign } = LINES[mark.state];
      const from = project(mark.from);
      const to = partOf([from, project(mark.to)], share).at(-1)!;
      stroke(ctx, [from, to], color, dash, mark === main ? 3.5 : 1.5);
      badge(ctx, to, color, sign, mark === main ? 9 : 6);
    }
  }
  // Places go on top of the lines that lead to them.
  for (const mark of marks) {
    if (mark.type !== 'spot') continue;
    ctx.globalAlpha = shareOf(mark);
    const at = project(mark.at);
    if (mark.state === 'enemy') drawCross(ctx, at.x, at.y, BAD, 6);
    else if (mark.state === 'stood') ring(ctx, at);
    else if (mark.state === 'trap') badge(ctx, at, TEXT, 'T', 8);
  }
  ctx.restore();
}

/** Better places to stand are often a step away, so they go over the players. The numbers of corners sit above whoever holds them. */
export function drawBetterSpots(ctx: CanvasRenderingContext2D, marks: readonly FindingMark[], project: (at: Place) => Place, shareOf = DONE): void {
  ctx.save();
  for (const mark of marks) {
    if (mark.type !== 'spot' || mark.state !== 'better') continue;
    ctx.globalAlpha = shareOf(mark);
    badge(ctx, project(mark.at), GOOD, '★');
  }
  for (const mark of marks) {
    if (mark.type !== 'step') continue;
    ctx.globalAlpha = shareOf(mark);
    const { x, y } = project(mark.at);
    drawStep(ctx, { x, y: y - 14 }, mark.order);
  }
  ctx.restore();
}

/** A corner's place in the order to clear them. */
export function drawStep(ctx: CanvasRenderingContext2D, at: Place, order: number, radius = 9, color: string = SHOT): void {
  badge(ctx, at, color, String(order), radius);
}

/** A walk, with an arrow at its end. */
export function drawPath(ctx: CanvasRenderingContext2D, points: Place[], color: string): void {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  stroke(ctx, points, color, [], 3);
  arrow(ctx, points, color);
  ctx.restore();
}

/** What someone sees from a place: a dashed line of sight, with a ring where they stand. */
export function drawView(ctx: CanvasRenderingContext2D, from: Place, to: Place, color: string): void {
  ctx.save();
  stroke(ctx, [from, to], color, [7, 6], 3);
  ring(ctx, from);
  ctx.restore();
}

/** Where the team last saw enemies: faded, because they had moved on since. */
export function drawSeen(ctx: CanvasRenderingContext2D, marks: readonly FindingMark[], project: (at: Place) => Place, icons: ReadonlyMap<string, HTMLImageElement>, color: (playerId: string) => string, shareOf = DONE): void {
  ctx.save();
  for (const mark of marks) {
    if (mark.type !== 'spot' || mark.state !== 'seen' || !mark.player_id) continue;
    ctx.globalAlpha = 0.6 * shareOf(mark);
    const at = project(mark.at);
    drawMarker(ctx, at.x, at.y, color(mark.player_id), icons.get(mark.player_id), 9);
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = TEXT;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(at.x, at.y, 13, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
}

/** The first part of a line, by its length. */
export function partOf(points: readonly Place[], share: number): Place[] {
  if (share >= 1 || points.length < 2) return [...points];
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y));
  let left = share * lengths.reduce((a, b) => a + b, 0);
  const part = [points[0]];
  for (const [i, length] of lengths.entries()) {
    const at = length ? Math.min(1, left / length) : 1;
    part.push({ x: points[i].x + (points[i + 1].x - points[i].x) * at, y: points[i].y + (points[i + 1].y - points[i].y) * at });
    left -= length;
    if (left <= 0) break;
  }
  return part;
}

function stroke(ctx: CanvasRenderingContext2D, points: Place[], color: string, dash: readonly number[], width: number): void {
  if (points.length < 2) return;
  for (const [style, thick] of [[INK, width + 3], [color, width]] as const) {
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.setLineDash([...dash]);
    ctx.strokeStyle = style;
    ctx.lineWidth = thick;
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

/** Which way a walk went, at its end. */
function arrow(ctx: CanvasRenderingContext2D, points: Place[], color: string): void {
  const tip = points.at(-1);
  // The last few pixels can turn any way, so the direction comes from a bit further back.
  const from = tip && points.filter(p => Math.hypot(p.x - tip.x, p.y - tip.y) > 8).at(-1);
  if (!tip || !from) return;
  const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
  const wing = (turn: number): Place => ({ x: tip.x - 12 * Math.cos(angle + turn), y: tip.y - 12 * Math.sin(angle + turn) });
  stroke(ctx, [wing(0.5), tip, wing(-0.5)], color, [], 3);
}

export function badge(ctx: CanvasRenderingContext2D, at: Place, color: string, sign: string, radius = 9): void {
  ctx.beginPath();
  ctx.arc(at.x, at.y, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.font = `800 ${Math.round(radius * 1.35)}px Archivo, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(sign, at.x, at.y + 0.5);
}

/** How far a sound carried. */
function ripple(ctx: CanvasRenderingContext2D, at: Place, radius: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(at.x, at.y, radius, 0, Math.PI * 2);
  ctx.globalAlpha = 0.1;
  ctx.fillStyle = BAD;
  ctx.fill();
  ctx.globalAlpha = 0.8;
  ctx.setLineDash([4, 5]);
  ctx.strokeStyle = BAD;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

function ring(ctx: CanvasRenderingContext2D, at: Place): void {
  for (const [style, width] of [[INK, 5], [TEXT, 2]] as const) {
    ctx.beginPath();
    ctx.arc(at.x, at.y, 9, 0, Math.PI * 2);
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

/** Every place a mark touches, to keep them all in view. */
export function markPlaces(marks: readonly FindingMark[]): Place[] {
  return marks.flatMap(mark => (mark.type === 'line' ? [mark.from, mark.to] : mark.type === 'path' ? mark.points : [mark.at]));
}
