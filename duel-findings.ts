/** What went wrong with a player's aim in a duel: a list that jumps to each moment, and the miss drawn on the view. */
import type { DuelClip, Finding, Shot, Vec3 } from '@roost/match/types';
import { h, info } from '@roost/ui/dom';
import { glyph, type GlyphName } from '@roost/ui/glyphs';
import { s } from '@roost/ui/svg';
import './duel-findings.css';

const KINDS: Record<string, GlyphName> = {
  moving_shot: 'footprints', spray_moving: 'footprints',
  overflicked: 'skipForward', stopped_short: 'clock',
  behind_target: 'trade', ahead_of_target: 'trade', spray_lost_target: 'trade',
  aimed_wide: 'aim', spray_wide: 'aim', aimed_high: 'up', spray_climbed: 'up', aimed_low: 'down', aimed_at_body: 'down',
  snuck_up_on: 'eyeOff', let_them_past: 'eyeOff', clear_order: 'route',
  lurked: 'ghost', lurk_worked: 'ghost', lurk_pulled: 'ghost', lurk_heard: 'volume', lurk_caught: 'ghost', lurk_late: 'clock',
  flank_signs: 'alert', flank_no_signs: 'info',
  long_spray: 'flame', placed_wide: 'eye', slow_reaction: 'clock', waited: 'clock', no_shot: 'weapons',
};
const TOPICS: Record<Finding['topic'], GlyphName> = { aim: 'target', angle: 'eye', choice: 'bulb' };

export const findingGlyph = (finding: Pick<Finding, 'kind' | 'topic'>): GlyphName => KINDS[finding.kind] ?? TOPICS[finding.topic];

const ABOUT = 'Worked out from where the crosshair and each bullet went. A miss is only named when it holds for any normal connection delay. Smokes and flashes aren’t known. The cut-offs are still being checked.';

/** One player's findings in a clip that has ended by `endMs`, worst first. */
export function findingsIn(findings: readonly Finding[], clip: Pick<DuelClip, 'duel_id' | 'start_ms' | 'end_ms'>, playerId: string): Finding[] {
  return findings
    .filter(f => f.duel_id === clip.duel_id && f.player_id === playerId && f.t_ms >= clip.start_ms && f.t_ms <= clip.end_ms)
    .sort((a, b) => b.severity - a.severity || a.t_ms - b.t_ms);
}

export function findingList(found: readonly Finding[], fired: boolean, jump: (finding: Finding) => void): HTMLElement | null {
  if (!found.length && !fired) return null;
  const cards = found.map(finding => h('li', {},
    h('button', { type: 'button', class: `df-card df-${finding.tone}`, 'data-finding': finding.id, click: () => jump(finding) },
      glyph(findingGlyph(finding)),
      h('span', { class: 'df-text' },
        h('strong', {}, finding.title),
        h('span', {}, finding.detail),
        finding.better ? h('span', { class: 'df-better' }, glyph('bulb', 'Instead'), finding.better) : null))));
  return h('section', { class: 'df', 'aria-label': 'What went wrong' },
    found.length ? h('ul', {}, ...cards) : h('p', { class: 'df-none' }, glyph('check'), 'No clear aim mistake'),
    info(ABOUT));
}

/** The miss to draw: from the crosshair to the enemy's head or, for a bullet that strayed, from the bullet to the crosshair. */
export interface MissLine { t_ms: number; /** Null: the line starts at the crosshair. */ shot: Shot | null; to: 'head' | 'crosshair'; label: string }

const FROM_CROSSHAIR = ['placed_wide', 'slow_reaction'];
const STRAYED = ['moving_shot', 'spray_moving', 'long_spray'];

export function missLine(finding: Finding, shots: readonly Shot[]): MissLine | null {
  if (finding.topic !== 'aim') return null;
  const { off_heads: offHeads, off_deg: offDeg } = finding.numbers;
  if (FROM_CROSSHAIR.includes(finding.kind)) return { t_ms: finding.t_ms, shot: null, to: 'head', label: offDeg === undefined ? '' : `${offDeg.toFixed(0)}°` };
  const shot = shots.find(s => s.player_id === finding.player_id && s.t_ms === finding.t_ms && s.directions.length === 1);
  // The size is the crosshair's miss, and the bullet can have gone somewhere else again.
  const strayed = STRAYED.includes(finding.kind);
  return shot && offHeads !== undefined ? { t_ms: finding.t_ms, shot: strayed ? shot : null, to: strayed ? 'crosshair' : 'head', label: `${offHeads.toFixed(1)} heads` } : null;
}

/** Where a shot passed when it was as far away as `target`. */
export function bulletAt(shot: Pick<Shot, 'eye' | 'directions'>, target: Vec3): Vec3 {
  const { eye, directions: [d] } = shot;
  const reach = Math.hypot(target.x - eye.x, target.y - eye.y, target.z - eye.z) / (Math.hypot(d.x, d.y, d.z) || 1);
  return { x: eye.x + d.x * reach, y: eye.y + d.y * reach, z: eye.z + d.z * reach };
}

export interface ScreenPoint { x: number; y: number }

/** A miss is drawn at least this long, by zooming in, but never closer than MAX_ZOOM. */
const CLEAR_PX = 110;
const MAX_ZOOM = 5;

/** How far to zoom in for a miss that is `length` pixels long without any zoom. */
export function zoomFor(length: number): number {
  return Math.max(1, Math.min(MAX_ZOOM, CLEAR_PX / Math.max(length, 1)));
}

/** A line over the 3D view, from the miss to the head. */
export function mountMissOverlay(stage: HTMLElement): { draw(from: ScreenPoint, to: ScreenPoint, label: string): void; hide(): void } {
  const line = s('line', { class: 'df-line' });
  const ring = s('circle', { class: 'df-ring', r: 9 });
  const dot = s('circle', { class: 'df-dot', r: 4 });
  const text = s('text', { class: 'df-label' });
  const root = s('svg', { class: 'df-overlay', 'aria-hidden': 'true' }, line, ring, dot, text);
  root.style.display = 'none';
  stage.append(root);
  const place = (element: SVGElement, values: Record<string, number>) => {
    for (const [name, value] of Object.entries(values)) element.setAttribute(name, value.toFixed(1));
  };
  return {
    draw(from, to, label) {
      root.style.display = '';
      place(line, { x1: from.x, y1: from.y, x2: to.x, y2: to.y });
      place(ring, { cx: to.x, cy: to.y });
      place(dot, { cx: from.x, cy: from.y });
      // Above both ends, so it covers neither the head nor the body, and inside the view when the head isn't.
      const middle = (from.x + to.x) / 2;
      place(text, { x: Math.max(40, Math.min(stage.clientWidth - 40, middle)), y: Math.max(20, Math.min(from.y, to.y) - 20) });
      if (text.textContent !== label) text.textContent = label;
    },
    hide() { root.style.display = 'none'; },
  };
}
