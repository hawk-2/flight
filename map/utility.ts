/** What abilities are doing at one moment, for the map replay and the 3D view to draw. */
import type { Utility, UtilityEffect, UtilityItem } from '@roost/match/types';

export interface Pose { x: number; y: number; z: number; yaw: number }

/** How long the light of a flash stays drawn. */
export const POP_MS = 350;
/** Sight comes back gradually over the end of a blind. */
const RETURN_MS = 500;

/** What is on the map at `t`. A flash goes with its light, however long the game keeps the leftovers. */
export function liveItems(items: readonly UtilityItem[], t: number): UtilityItem[] {
  return items.filter(item => t >= item.start_ms && t < goneAt(item));
}

export function goneAt(item: UtilityItem): number {
  return item.kind === 'flash' && item.pop_ms !== undefined ? item.pop_ms + POP_MS : item.end_ms;
}

/** Where a moving thing is, or where a still one stands. */
export function poseAt(item: UtilityItem, t: number): Pose {
  const path = item.path;
  const still = { ...item.at, yaw: item.yaw ?? 0 };
  if (!path?.length) return still;
  const next = path.findIndex(row => row[0] > t);
  if (next === 0) return pose(path[0]);
  if (next < 0) return pose(path[path.length - 1]);
  const [a, b] = [path[next - 1], path[next]];
  const share = (t - a[0]) / (b[0] - a[0]);
  const between = (i: 1 | 2 | 3) => a[i] + (b[i] - a[i]) * share;
  const turn = ((((b[4] - a[4]) % 360) + 540) % 360) - 180;
  return { x: between(1), y: between(2), z: between(3), yaw: a[4] + turn * share };
}

function pose([, x, y, z, yaw]: [number, number, number, number, number]): Pose {
  return { x, y, z, yaw };
}

/** Where it was over the last `ms`, oldest first, ending where it is now. */
export function trailAt(item: UtilityItem, t: number, ms: number): Pose[] {
  const passed = (item.path ?? []).filter(row => row[0] > t - ms && row[0] <= t).map(pose);
  return passed.length ? [...passed, poseAt(item, t)] : [];
}

/** 0 as a flash goes off, 1 when its light is gone. Null at any other time. */
export function popAge(item: UtilityItem, t: number): number | null {
  if (item.pop_ms === undefined || t < item.pop_ms || t >= item.pop_ms + POP_MS) return null;
  return (t - item.pop_ms) / POP_MS;
}

/** Whether it blocks the view now. Viper's wall is there all round, but only up when she says so. */
export function isOn(item: UtilityItem, t: number): boolean {
  if (!item.switches) return true;
  return item.switches.filter(([at]) => at <= t).at(-1)?.[1] ?? false;
}

/** How much of a player's sight is gone: 1 is all of it, and it comes back over the last half second. */
export function blindness(utility: Utility | null | undefined, playerId: string, t: number): number {
  return strongest(utility?.blinds, playerId, t, RETURN_MS);
}

export function concussed(utility: Utility | null | undefined, playerId: string, t: number): boolean {
  return strongest(utility?.concusses, playerId, t, 1) > 0;
}

function strongest(effects: readonly UtilityEffect[] | undefined, playerId: string, t: number, fade: number): number {
  let most = 0;
  for (const effect of effects ?? []) {
    if (effect.player_id !== playerId || t < effect.start_ms || t >= effect.end_ms) continue;
    // A glance at the edge of a flash is short, and is never fully white.
    most = Math.max(most, Math.min(1, (effect.end_ms - t) / fade));
  }
  return most;
}

/** Whether a part of it was guessed. The game's own published sizes don't count as one. */
export function guessed(item: UtilityItem): boolean {
  return !!item.estimated?.some(what => what !== 'published_size');
}

/** What a thing is made of, where the game has a colour people know it by. */
const COLORS: Record<string, string> = {
  Blaze: '#ff8a3c', 'Hot Hands': '#ff8a3c', Incendiary: '#ff6a2c', 'Snake Bite': '#7ddc4a', 'Mosh Pit': '#9be04a', Nanoswarm: '#ffd84a',
  'Toxic Screen': '#4fb84a', 'Poison Cloud': '#4fb84a', 'High Tide': '#3fa9d8', Cove: '#3fa9d8', Ruse: '#b779d8', 'Dark Cover': '#5b4a9c',
  Waveform: '#8a78e0', Nebula: '#7a5ae0', Dissipate: '#7a5ae0', 'Sky Smoke': '#c98a5a', Cloudburst: '#c9dce4', 'Cyber Cage': '#4a90b8',
  'Barrier Orb': '#8fe3e8', 'Slow Orb': '#8fe3e8', 'Barrier Mesh': '#7fd0ff', GravNet: '#7fd0ff', Shear: '#b8a0d8', Razorvine: '#b8a0d8',
  Trailblazer: '#7be0a0', Seekers: '#7be0a0', 'Guiding Light': '#b8f0c8', FAKEOUT: '#5a78ff', GATECRASH: '#5a78ff', BLINDSIDE: '#8aa0ff',
  Curveball: '#ffc070', Leer: '#d04a9c', 'M-pulse': '#7fe0c0', 'Stim Beacon': '#ffa040', Trademark: '#e0c060', Rendezvous: '#e0c060',
};
const BY_KIND: Record<UtilityItem['kind'], string> = {
  projectile: '#e8eef2', smoke: '#aab6be', wall: '#aab6be', barrier: '#9fc8d8', fire: '#ff8a3c', field: '#7fc8ff', flash: '#ffffff', blast: '#ffd27a', trap: '#c8d4dc', summon: '#c8d4dc',
};

export function utilityColor(item: Pick<UtilityItem, 'ability' | 'kind'>): string {
  return COLORS[item.ability] ?? BY_KIND[item.kind];
}
