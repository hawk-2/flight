/** Where the crosshair should have been, drawn on the 3D view as the player walks into the fight. */
import type { Finding, FindingMark, Vec3 } from '@roost/match/types';
import { s } from '@roost/ui/svg';
import type { ScreenPoint } from './duel-findings';
import './aim-here.css';

/** The spot shows from this long before the enemy comes into view until this long after. */
const BEFORE_MS = 1500;
const AFTER_MS = 400;
/** Room left for the ring and its label when the spot is outside the view. */
const EDGE_PX = 34;

export interface AimSpot { t_ms: number; at: Vec3 }

export function aimSpots(found: readonly Finding[]): AimSpot[] {
  return found.flatMap(finding => finding.marks)
    .filter((mark): mark is Extract<FindingMark, { type: 'aim' }> => mark.type === 'aim')
    .map(({ t_ms, at }) => ({ t_ms, at }));
}

export const spotAt = (spots: readonly AimSpot[], time: number): AimSpot | null =>
  spots.find(spot => time >= spot.t_ms - BEFORE_MS && time <= spot.t_ms + AFTER_MS) ?? null;

/** Where to draw a spot: in its place, or at the edge of the view on the way to it. */
export function inView(at: ScreenPoint, width: number, height: number): ScreenPoint & { outside: boolean } {
  const [x, y] = [at.x - width / 2, at.y - height / 2];
  const over = Math.max(Math.abs(x) / Math.max(1, width / 2 - EDGE_PX), Math.abs(y) / Math.max(1, height / 2 - EDGE_PX));
  return over <= 1 ? { ...at, outside: false } : { x: width / 2 + x / over, y: height / 2 + y / over, outside: true };
}

export function mountAimHere(stage: HTMLElement): { draw(at: ScreenPoint): void; hide(): void } {
  const line = s('line', { class: 'ah-line' });
  const ring = s('circle', { class: 'ah-ring', r: 11 });
  const dot = s('circle', { class: 'ah-dot', r: 3 });
  const text = s('text', { class: 'ah-label' });
  text.textContent = 'Aim here';
  const root = s('svg', { class: 'ah', 'aria-hidden': 'true' }, line, ring, dot, text);
  root.style.display = 'none';
  stage.append(root);
  const place = (element: SVGElement, values: Record<string, number>) => {
    for (const [name, value] of Object.entries(values)) element.setAttribute(name, value.toFixed(1));
  };
  return {
    draw(target) {
      const [width, height] = [stage.clientWidth, stage.clientHeight];
      const at = inView(target, width, height);
      root.style.display = '';
      root.classList.toggle('ah-outside', at.outside);
      place(line, { x1: width / 2, y1: height / 2, x2: at.x, y2: at.y });
      place(ring, { cx: at.x, cy: at.y });
      place(dot, { cx: at.x, cy: at.y });
      place(text, { x: Math.max(40, Math.min(width - 40, at.x)), y: at.y < 40 ? at.y + 30 : at.y - 19 });
    },
    hide() { root.style.display = 'none'; },
  };
}
