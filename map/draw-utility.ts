/** Draws abilities on the map from above: to scale where they cover ground, as their icon where they don't. */
import type { UtilityItem } from '@roost/match/types';
import { INK } from './minimap';
import { guessed, isOn, liveItems, popAge, poseAt, trailAt, utilityColor, type Pose } from './utility';

interface Point { x: number; y: number }

export interface UtilityLook {
  project(at: Point): Point;
  /** Screen direction of a yaw. */
  heading(yaw: number): Point;
  /** Pixels per unit of the map. */
  scale: number;
  /** The caster's team colour. */
  team(playerId: string): string;
  icon(item: UtilityItem): HTMLImageElement | undefined;
  /** How strongly to draw a player's things. */
  emphasis(playerId: string): number;
}

const TRAIL_MS = 700;
/** Traps wait all round, so they stay small and quiet. */
const CHIP = { trap: 8, summon: 12, flash: 10, projectile: 8 } as const;
const BLAST_UNITS = 300;
const DASH = [5, 4];

/** Everything on the ground: goes under the players. */
export function drawGround(ctx: CanvasRenderingContext2D, items: readonly UtilityItem[], t: number, look: UtilityLook): void {
  ctx.save();
  ctx.lineJoin = ctx.lineCap = 'round';
  for (const item of liveItems(items, t)) {
    const strength = look.emphasis(item.player_id);
    const color = utilityColor(item);
    ctx.setLineDash(guessed(item) ? DASH : []);
    if (item.line) drawLine(ctx, item, t, look, color, strength);
    else if (item.size) drawBlock(ctx, item, look, color, strength);
    else if (item.cells) drawCells(ctx, item, t, look, color, strength);
    else if (item.radius) drawBall(ctx, item, t, look, color, strength);
    else if (item.kind === 'blast') drawBlast(ctx, look.project(item.at), t, item, look.scale * BLAST_UNITS, color, strength);
  }
  ctx.restore();
}

/** Everything that flies, walks or waits, and flashes going off: goes under the players' icons, over the ground. */
export function drawMovers(ctx: CanvasRenderingContext2D, items: readonly UtilityItem[], t: number, look: UtilityLook): void {
  ctx.save();
  ctx.lineJoin = ctx.lineCap = 'round';
  for (const item of liveItems(items, t)) {
    const strength = look.emphasis(item.player_id);
    const age = popAge(item, t);
    if (age !== null) drawPop(ctx, look.project(poseAt(item, item.pop_ms!)), age, look.scale, strength);
    if (item.kind === 'flash' && item.pop_ms !== undefined && t >= item.pop_ms) continue;
    if (!(item.kind in CHIP)) {
      // A size alone doesn't say what it is.
      if (item.radius || item.cells) drawChip(ctx, look.project(item.at), 8, look.team(item.player_id), look.icon(item), strength * 0.9);
      continue;
    }
    const pose = poseAt(item, t);
    drawTrail(ctx, trailAt(item, t, TRAIL_MS), look, look.team(item.player_id), strength, guessed(item));
    const at = look.project(pose);
    const size = CHIP[item.kind as keyof typeof CHIP];
    if (item.kind === 'summon') drawPointer(ctx, at, look.heading(pose.yaw), size, look.team(item.player_id), strength);
    drawChip(ctx, at, size, look.team(item.player_id), look.icon(item), strength * (item.kind === 'trap' ? 0.65 : 1));
  }
  ctx.restore();
}

/** Over a player who can't see: their icon goes white, and clears as their sight comes back. */
export function drawBlinded(ctx: CanvasRenderingContext2D, at: Point, radius: number, blind: number): void {
  if (blind <= 0) return;
  ctx.save();
  ctx.globalAlpha = 0.25 + 0.65 * blind;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(at.x, at.y, radius, 0, Math.PI * 2);
  ctx.fill();
  // A crossed-out eye, so white alone doesn't have to say it.
  ctx.globalAlpha = 1;
  ctx.strokeStyle = INK;
  ctx.lineWidth = Math.max(1.5, radius / 7);
  const r = radius * 0.6;
  ctx.beginPath();
  ctx.moveTo(at.x - r, at.y);
  ctx.quadraticCurveTo(at.x, at.y - r, at.x + r, at.y);
  ctx.quadraticCurveTo(at.x, at.y + r, at.x - r, at.y);
  ctx.moveTo(at.x - r * 0.8, at.y + r * 0.8);
  ctx.lineTo(at.x + r * 0.8, at.y - r * 0.8);
  ctx.stroke();
  ctx.restore();
}

/** Around a player who is concussed. */
export function drawConcussed(ctx: CanvasRenderingContext2D, at: Point, radius: number, t: number): void {
  ctx.save();
  ctx.strokeStyle = '#ffd27a';
  ctx.lineWidth = 2.5;
  ctx.setLineDash([4, 5]);
  ctx.lineDashOffset = -t / 40;
  ctx.beginPath();
  ctx.arc(at.x, at.y, radius + 5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawBall(ctx: CanvasRenderingContext2D, item: UtilityItem, t: number, look: UtilityLook, color: string, strength: number): void {
  const at = look.project(item.at);
  const radius = item.radius! * look.scale;
  if (item.kind === 'blast') return drawBlast(ctx, at, t, item, radius, color, strength);
  if (item.kind === 'trap') return outline(ctx, () => ctx.arc(at.x, at.y, radius, 0, Math.PI * 2), color, 0.05, strength);
  // It opens over a moment and thins out at the end.
  const open = Math.min(1, (t - item.start_ms) / 300);
  const left = Math.min(1, (item.end_ms - t) / 500);
  outline(ctx, () => ctx.arc(at.x, at.y, radius * open, 0, Math.PI * 2), color, item.kind === 'smoke' ? 0.55 : 0.28, strength * left);
}

function drawBlast(ctx: CanvasRenderingContext2D, at: Point, t: number, item: UtilityItem, radius: number, color: string, strength: number): void {
  const age = (t - item.start_ms) / Math.max(1, item.end_ms - item.start_ms);
  outline(ctx, () => ctx.arc(at.x, at.y, radius * Math.min(1, 0.3 + 2 * age), 0, Math.PI * 2), color, 0.35, strength * (1 - age));
}

function drawCells(ctx: CanvasRenderingContext2D, item: UtilityItem, t: number, look: UtilityLook, color: string, strength: number): void {
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.45 * strength;
  // One path, so the seams between patches don't show.
  ctx.beginPath();
  for (const cell of item.cells!) {
    if (cell.t_ms > t) continue;
    cell.hull.forEach(([x, y], i) => {
      const p = look.project({ x, y });
      if (i) ctx.lineTo(p.x, p.y);
      else ctx.moveTo(p.x, p.y);
    });
    ctx.closePath();
  }
  ctx.fill();
}

function drawLine(ctx: CanvasRenderingContext2D, item: UtilityItem, t: number, look: UtilityLook, color: string, strength: number): void {
  const up = item.line!.filter(point => point[0] <= t);
  const points = (up.length > 1 ? up : []).map(([, x, y]) => look.project({ x, y }));
  if (!points.length) return;
  const on = isOn(item, t);
  const width = Math.max(item.kind === 'barrier' ? 2 : 4, 60 * look.scale);
  for (const [style, extra] of [[INK, 2], [color, 0]] as const) {
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.strokeStyle = style;
    // Lowered, it is a thin line of emitters.
    ctx.lineWidth = (on ? width : 1.5) + extra;
    ctx.globalAlpha = (on ? 0.9 : 0.35) * strength;
    ctx.setLineDash(on ? [] : DASH);
    ctx.stroke();
  }
}

function drawBlock(ctx: CanvasRenderingContext2D, item: UtilityItem, look: UtilityLook, color: string, strength: number): void {
  const [width, thick] = item.size!;
  const facing = ((item.yaw ?? 0) * Math.PI) / 180;
  const [fx, fy] = [Math.cos(facing), Math.sin(facing)];
  outline(ctx, () => {
    for (const [ahead, aside] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) {
      const [a, b] = [(ahead * thick) / 2, (aside * width) / 2];
      const p = look.project({ x: item.at.x + fx * a - fy * b, y: item.at.y + fy * a + fx * b });
      ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
  }, color, 0.85, strength);
}

function outline(ctx: CanvasRenderingContext2D, shape: () => void, color: string, fill: number, strength: number): void {
  ctx.beginPath();
  shape();
  ctx.fillStyle = ctx.strokeStyle = color;
  ctx.globalAlpha = fill * strength;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.globalAlpha = 0.9 * strength;
  ctx.stroke();
}

function drawPop(ctx: CanvasRenderingContext2D, at: Point, age: number, scale: number, strength: number): void {
  const radius = Math.max(18, 500 * scale) * (0.5 + 0.5 * age);
  const light = ctx.createRadialGradient(at.x, at.y, 0, at.x, at.y, radius);
  light.addColorStop(0, 'rgba(255,255,255,1)');
  light.addColorStop(0.35, 'rgba(255,255,255,.75)');
  light.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.globalAlpha = (1 - age) * strength;
  ctx.fillStyle = light;
  ctx.beginPath();
  ctx.arc(at.x, at.y, radius, 0, Math.PI * 2);
  ctx.fill();
}

function drawTrail(ctx: CanvasRenderingContext2D, trail: readonly Pose[], look: UtilityLook, color: string, strength: number, guess: boolean): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.setLineDash(guess ? DASH : []);
  ctx.globalAlpha = 0.6 * strength;
  if (trail.length < 2) return;
  ctx.beginPath();
  trail.forEach((pose, i) => {
    const p = look.project(pose);
    if (i) ctx.lineTo(p.x, p.y);
    else ctx.moveTo(p.x, p.y);
  });
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawPointer(ctx: CanvasRenderingContext2D, at: Point, dir: Point, size: number, color: string, strength: number): void {
  const [nx, ny] = [-dir.y, dir.x];
  ctx.globalAlpha = strength;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(at.x + dir.x * (size + 7), at.y + dir.y * (size + 7));
  ctx.lineTo(at.x + dir.x * (size - 2) + nx * 6, at.y + dir.y * (size - 2) + ny * 6);
  ctx.lineTo(at.x + dir.x * (size - 2) - nx * 6, at.y + dir.y * (size - 2) - ny * 6);
  ctx.closePath();
  ctx.fill();
}

/** The ability's icon on a square tile, so it can't be taken for a player, who is round. */
function drawChip(ctx: CanvasRenderingContext2D, at: Point, half: number, color: string, icon: HTMLImageElement | undefined, strength: number): void {
  ctx.globalAlpha = strength;
  ctx.beginPath();
  ctx.roundRect(at.x - half, at.y - half, half * 2, half * 2, half / 2);
  ctx.fillStyle = INK;
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  const inner = half * 0.75;
  if (icon) ctx.drawImage(icon, at.x - inner, at.y - inner, inner * 2, inner * 2);
}
