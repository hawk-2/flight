/** The crosshair up close: a picture that follows it around the opponent's head, and what it did before and during the duel. */
import { BODY, onBody, STEP_MS, type CrosshairStory, type Offset, type Placed } from './crosshair';
import { duelColors } from './inset';
import type { Playback } from './state';
import type { DuelClip } from '@roost/match/types';
import { h, info } from '@roost/ui/dom';
import { glyph, type GlyphName } from '@roost/ui/glyphs';
import './crosshair-panel.css';

const ABOUT = 'The crosshair beside the opponent’s head, as the player saw it, with a normal connection delay. The outline is where they were about to appear. Dots are bullets: yellow hit, grey missed. Smokes and flashes aren’t known.';

/** The most the 3D view magnifies, and how much of its height the head may be away from the middle. */
const MAX_ZOOM = 6;
const KEEP_HEAD = 0.3;
/** Never so close that the opponent fills more than about two thirds of the height: this many cm away for each step of zoom. */
const CM_PER_ZOOM = 185;

/** How far to magnify so that the head, `length` pixels from the crosshair without any zoom, stays in the view. `distance` is in cm. */
export function closeUp(length: number, height: number, distance: number): number {
  return Math.max(1, Math.min(MAX_ZOOM, distance / CM_PER_ZOOM, (KEEP_HEAD * height) / Math.max(length, 1)));
}

/** Half the picture's width, in head widths: tight when the crosshair is on them, wide when it's far away. */
const NEAREST = 3;
const FURTHEST = 40;
const LOOK_MS = 120;

export function reach(story: Pick<CrosshairStory, 'at' | 'shots'>, t: number, from: number, to: number): number {
  // An average over a moment, so the picture doesn't jump.
  let [sum, n] = [0, 0];
  for (let u = t - LOOK_MS; u <= t + LOOK_MS; u += STEP_MS * 3, n++) {
    const { x, y } = story.at(Math.max(from, Math.min(to, u)));
    sum += Math.max(NEAREST, Math.min(FURTHEST, 1.35 * Math.max(Math.abs(x), Math.abs(y))));
  }
  const base = sum / n;
  // Room for a bullet that has just gone, more of it the more recent it is.
  return story.shots.reduce((most, shot) => {
    const near = 1 - Math.abs(shot.t_ms - t) / LOOK_MS;
    const need = Math.min(FURTHEST, 1.2 * Math.max(Math.abs(shot.x), Math.abs(shot.y)));
    return near > 0 && need > base ? Math.max(most, base + (need - base) * near) : most;
  }, base);
}

const deg = (value: number) => `${Math.abs(value) < 9.95 ? Math.abs(value).toFixed(1) : Math.abs(value).toFixed(0)}°`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const PLACED: Record<Placed, string> = { on: 'Pre-aimed', near: 'Slightly off', wide: 'Bad placement', off_screen: 'Looking away' };

/** "4.2° left, 1.5 heads low" */
export function whereText({ xDeg, y }: Offset, placed: Placed): string {
  const side = Math.abs(xDeg) < 0.5 ? null : `${deg(xDeg)} ${xDeg < 0 ? 'left' : 'right'}`;
  if (placed === 'off_screen') return side ?? '';
  const height = Math.abs(y) <= 1 ? 'head height' : `${Math.abs(y).toFixed(1)} heads ${y > 0 ? 'high' : 'low'}`;
  return [side, height].filter(Boolean).join(', ');
}

/** Where the crosshair was at a shot, in words. */
export function aimedText(aim: Offset): string {
  if (Math.hypot(aim.x, aim.y) <= 0.5) return 'On the head';
  if (onBody(aim)) return 'On the body';
  if (Math.abs(aim.x) > BODY.side) return aim.x < 0 ? 'Left of them' : 'Right of them';
  return aim.y > 0 ? 'Over the head' : 'Under them';
}

export interface Step { id: 'before' | 'adjust' | 'shot' | 'move' | 'spray'; label: string; icon: GlyphName; t_ms: number; title: string; detail: string; tone: 'good' | 'bad' | null }

export function steps(story: CrosshairStory, endMs: number): Step[] {
  const { sight, adjust, shots, held } = story;
  const out: Step[] = [];
  if (sight) {
    out.push({
      id: 'before', label: sight.own ? 'First sight' : 'Fight opens', icon: 'eye', t_ms: sight.t_ms, title: PLACED[sight.placed], detail: whereText(sight.at, sight.placed),
      tone: sight.placed === 'on' ? 'good' : sight.placed === 'near' ? null : 'bad',
    });
  }
  if (adjust) {
    const { moves } = adjust;
    out.push({
      id: 'adjust', label: 'Adjustment', icon: 'trade', t_ms: moves[0]?.to ?? adjust.to, tone: null,
      title: moves.length ? `Turned ${deg(adjust.deg)}` : 'Held still',
      detail: [moves.length > 1 ? `1 turn, ${plural(moves.length - 1, 'micro-adjustment')}` : moves.length ? '1 turn' : null, `${((adjust.to - adjust.from) / 1000).toFixed(2)} s`].filter(Boolean).join(', '),
    });
  }
  const [first] = shots;
  if (first) {
    const title = aimedText(first.aim);
    out.push({ id: 'shot', label: 'First shot', icon: 'target', t_ms: first.t_ms, title, detail: first.hit ? 'Hit' : 'Missed', tone: onBody(first.aim) ? 'good' : 'bad' });
  } else out.push({ id: 'shot', label: 'First shot', icon: 'target', t_ms: endMs, title: 'No shot', detail: 'Never fired at them', tone: null });
  const known = shots.filter(shot => shot.moving !== null);
  if (known.length) {
    const moving = known.filter(shot => shot.moving);
    const shown = moving[0] ?? known[0];
    out.push({
      id: 'move', label: 'Movement', icon: 'footprints', t_ms: shown.t_ms, tone: moving.length ? 'bad' : 'good',
      title: !moving.length ? 'Stopped to shoot' : moving.length === known.length ? 'Movement inaccuracy' : `${moving.length} of ${known.length} shots moving`,
      detail: [`${shown.mps!.toFixed(1)} m/s`, moving.length && shown.stray !== null ? `bullet ${shown.stray.toFixed(1)} heads off` : null].filter(Boolean).join(', '),
    });
  }
  if (shots.length > 1 && held !== null) {
    const last = shots.at(-1)!;
out.push({ id: 'spray', label: 'Spray', icon: 'flame', t_ms: last.t_ms, title: `${Math.round(held * 100)}% on the body`, detail: 'From first shot to last', tone: null });
  }
  return out;
}

const INK = { path: '#edf1f3', faint: 'rgb(237 241 243 / .28)', hit: '#f2c14e', miss: '#9aa8b2', edge: '#0b1014' };

function drawBody(ctx: CanvasRenderingContext2D, unit: number, color: string, ghost: boolean): void {
  const shape = new Path2D();
  const box = (x: number, top: number, width: number, height: number, r: number) => shape.roundRect(x * unit, top * unit, width * unit, height * unit, r * unit);
  box(-1.15, 0.75, 2.3, 3.2, 0.5); // chest and arms
  box(-0.75, 3.7, 0.68, 3.8, 0.25); // legs
  box(0.07, 3.7, 0.68, 3.8, 0.25);
  const head = new Path2D();
  head.arc(0, 0, 0.5 * unit, 0, 2 * Math.PI);
  ctx.save();
  if (ghost) {
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.6;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    ctx.stroke(shape);
    ctx.stroke(head);
  } else {
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.45;
    ctx.fill(shape);
    ctx.globalAlpha = 0.95;
    ctx.fill(head);
  }
  ctx.restore();
}

export function mountCrosshairPanel(slot: HTMLElement, clip: DuelClip, story: CrosshairStory | null, playback: Playback, pick: (t: number) => void): () => void {
  if (!story) return () => {};
  const color = duelColors(clip)[1];
  const list = steps(story, clip.end_ms);
  const canvas = h('canvas', { class: 'xh-view', role: 'img', 'aria-label': `The crosshair up close. ${list.map(step => `${step.label}: ${step.title}, ${step.detail}`).join('. ')}` });
  const cards = list.map(step => h('button', { type: 'button', class: `xh-step${step.tone ? ` xh-${step.tone}` : ''}`, click: () => pick(step.t_ms) },
    h('span', { class: 'xh-label' }, glyph(step.icon), step.label), h('strong', {}, step.title), h('span', { class: 'xh-detail' }, step.detail)));
  slot.replaceChildren(h('section', { class: 'xh', 'aria-label': 'Crosshair' }, canvas, h('div', { class: 'xh-steps' }, ...cards), info(ABOUT)));

  const sightAt = story.sight?.t_ms ?? null;
  const from = clip.start_ms;
  const times: number[] = [];
  for (let t = from; t <= clip.end_ms; t += STEP_MS) times.push(t);
  const trail = times.map(t => ({ t, ...story.at(t) }));
  /** How much of the trail stays behind the crosshair. */
  const TRAIL_MS = 500;

  const ctx = canvas.getContext('2d');
  const draw = () => {
    const now = playback.state.time;
    list.forEach((step, i) => { if (Math.abs(step.t_ms - now) < 1) cards[i].setAttribute('aria-current', 'true'); else cards[i].removeAttribute('aria-current'); });
    const size = canvas.clientWidth;
    if (!ctx || !size) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(size * ratio)) canvas.width = canvas.height = Math.round(size * ratio);
    const unit = size / 2 / reach(story, now, from, clip.end_ms);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, size, size);
    ctx.translate(size / 2, size / 2);
    drawBody(ctx, unit, color, sightAt !== null && now < sightAt);

    const place = ({ x, y }: { x: number; y: number }) => [x * unit, -y * unit] as const;
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2;
    for (const past of [false, true]) {
      ctx.strokeStyle = past ? INK.path : INK.faint;
      ctx.beginPath();
      let drawing = false;
      for (const point of trail) {
        if (Math.abs(point.t - now) > TRAIL_MS || (past ? point.t > now : point.t < now)) continue;
        if (drawing) ctx.lineTo(...place(point)); else ctx.moveTo(...place(point));
        drawing = true;
      }
      ctx.stroke();
    }
    for (const shot of story.shots) {
      if (shot.t_ms > now + 0.5) break;
      const [x, y] = place(shot);
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, 2 * Math.PI);
      ctx.fillStyle = shot.hit ? INK.hit : INK.miss;
      ctx.strokeStyle = INK.edge;
      ctx.lineWidth = 1.5;
      ctx.fill();
      ctx.stroke();
    }
    // The crosshair itself, held at the edge when it's further away than the picture goes.
    const edge = size / 2 - 10;
    const [cx, cy] = place(story.at(now)).map(v => Math.max(-edge, Math.min(edge, v)));
    for (const [width, ink] of [[4.5, INK.edge], [2, '#fff']] as const) {
      ctx.beginPath();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { ctx.moveTo(cx + 3 * dx, cy + 3 * dy); ctx.lineTo(cx + 9 * dx, cy + 9 * dy); }
      ctx.lineWidth = width;
      ctx.strokeStyle = ink;
      ctx.stroke();
    }
  };
  const observer = new ResizeObserver(draw);
  observer.observe(canvas);
  const unsubscribe = playback.subscribe((_, changed) => { if (changed.has('time')) draw(); });
  draw();
  return () => { observer.disconnect(); unsubscribe(); };
}
