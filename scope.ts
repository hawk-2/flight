/** How far a player is scoped in at a moment, and the black edges of a sniper's scope. */
import type { DuelClip } from '@roost/match/types';
import { h } from '@roost/ui/dom';
import { heldAt } from './guns';

/** Magnification of the first and second zoom, as in the game's files. */
const MAGNIFIES: Record<string, readonly [number, number?]> = {
  Stinger: [1.15], Spectre: [1.15], Ares: [1.15], Odin: [1.15],
  Bulldog: [1.25], Phantom: [1.25], Vandal: [1.25],
  Guardian: [1.5], Headhunter: [1.5], Warden: [2], Marshal: [3.5], Outlaw: [3.5], Operator: [2.5, 5], 'Tour de Force': [2.5],
};
/** Black fills the screen around their scope. The others are aimed down their sights (viewmodel.ts). */
const SCOPES = new Set(['Marshal', 'Outlaw', 'Operator']);
/** How long each gun takes to come up and go down, as in the game's files. */
const RAISE_MS: Record<string, readonly [number, number]> = {
  Stinger: [125, 100], Spectre: [125, 100], Ares: [250, 100], Odin: [250, 100],
  Guardian: [150, 150], Headhunter: [150, 150], Warden: [100, 0], Marshal: [100, 0], Outlaw: [100, 0], Operator: [200, 0], 'Tour de Force': [100, 0],
};
const RAISE_USUAL = [150, 100] as const;
/** The gun moves first: the view only magnifies after this share of that time. */
const HOLDS: Record<string, number> = { Odin: 0.1, Marshal: 0.5, Outlaw: 0.5, Operator: 0.85 };
const HOLDS_USUAL = 0.6;

export interface Scoped {
  /** 1 when not scoped in. */
  magnifies: number;
  /** 0 from the hip to 1 with the sights up. */
  up: number;
  /** Looking through a sniper's scope. */
  scope: boolean;
}
const HIP: Scoped = { magnifies: 1, up: 0, scope: false };

export function scopedAt(clip: Pick<DuelClip, 'zoomed' | 'held' | 'shots'>, player: string, time: number): Scoped {
  const changes = clip.zoomed?.[player] ?? [];
  const now = changes.filter(z => z.t_ms <= time).length - 1;
  if (now < 0) return HIP;
  const { item } = heldAt(clip, player, time);
  const zooms = item ? MAGNIFIES[item] : undefined;
  if (!zooms) return HIP;
  const { t_ms, level } = changes[now];
  const before = changes[now - 1]?.level ?? 0;
  const length = (RAISE_MS[item!] ?? RAISE_USUAL)[level > 0 ? 0 : 1];
  const share = length ? Math.min(1, (time - t_ms) / length) : 1;
  const holds = level > 0 && before === 0 ? HOLDS[item!] ?? HOLDS_USUAL : 0;
  const closer = Math.max(0, share - holds) / (1 - holds);
  const at = (n: number) => (n > 0 ? zooms[Math.min(n, zooms.length) - 1]! : 1);
  const up = (before > 0 ? 1 - share : 0) + (level > 0 ? share : 0);
  return { magnifies: at(before) + (at(level) - at(before)) * closer, up, scope: SCOPES.has(item!) && up > 0.5 };
}

/** `sighted`: the gun's own sight marks the middle, so the crosshair goes. */
export interface ScopeOverlay { update(scoped: Scoped, sighted: boolean): void }

export function mountScope(stage: HTMLElement): ScopeOverlay {
  const lens = h('div', { class: 'dv-scope', 'aria-hidden': 'true', hidden: true });
  stage.append(lens);
  return {
    update({ scope }, sighted) {
      lens.hidden = !scope;
      stage.classList.toggle('dv-sighted', sighted);
    },
  };
}
