/** What the duel page shows about one clip, from either player's side. */
import { otherPlayer, HEAD_ABOVE_EYE, distanceAt, headRadiusAngleDeg } from '@roost/match/duel';
import { firedMoving, MOVING_MPS, speedAt } from './movement';
import { summarizeShots } from './shot-summary';
import { sampleTrack } from '@roost/match/track';
import type { Aim, DuelClip, Engagement, InsightKill } from '@roost/match/types';

const DEG = 180 / Math.PI;

/**
 * The angle from a player's crosshair to the other's head. Clips carry it for the reviewed player only,
 * so for the other one it's worked out from the tracks the same way the analysis does it.
 */
export function aimOf(clip: DuelClip, playerId: string): Aim | null {
  const stored = clip.aim?.[playerId];
  if (stored) return stored;
  const mine = clip.tracks[playerId];
  const theirs = clip.tracks[otherPlayer(clip, playerId)];
  if (!mine?.t_ms.length || !theirs?.t_ms.length) return null;
  const t_ms: number[] = [];
  const error_deg: number[] = [];
  for (const t of mine.t_ms) {
    if (t < clip.start_ms || t > clip.end_ms) continue;
    const me = sampleTrack(mine, t)!;
    const them = sampleTrack(theirs, t)!;
    const x = them.position.x - me.position.x;
    const y = them.position.y - me.position.y;
    const z = them.position.z + them.eyeHeight + HEAD_ABOVE_EYE - me.position.z - me.eyeHeight;
    const length = Math.hypot(x, y, z);
    if (!length) continue;
    const yaw = me.yaw / DEG;
    const pitch = me.pitch / DEG;
    const cos = (Math.cos(pitch) * (Math.cos(yaw) * x + Math.sin(yaw) * y) + Math.sin(pitch) * z) / length;
    t_ms.push(t);
    error_deg.push(Math.acos(Math.max(-1, Math.min(1, cos))) * DEG);
  }
  return { t_ms, error_deg };
}

/** The death that ends a duel. The killer can be someone outside it. */
export interface DuelEnd { t_ms: number; killer_id: string | null; victim_id: string; /** Null for abilities, or when it isn't known. */ weapon: string | null; headshot: boolean | null }

/** The insights put the same kill a tick or so away from the clip. */
const SAME_KILL_MS = 50;

/** Who died in this duel: by the other player if there was such a kill, else by anyone while the clip ran. */
export function duelEnd(clip: DuelClip, kills: readonly InsightKill[] = []): DuelEnd | null {
  const own = clip.hits.find(hit => hit.killed);
  if (own) {
    const known = kills.find(kill => kill.attacker_id === own.attacker_id && kill.victim_id === own.victim_id && Math.abs(kill.t_ms - own.t_ms) <= SAME_KILL_MS);
    const lastShot = clip.shots.filter(shot => shot.player_id === own.attacker_id && shot.t_ms <= own.t_ms).sort((a, b) => a.t_ms - b.t_ms).at(-1);
    return { t_ms: own.t_ms, killer_id: own.attacker_id, victim_id: own.victim_id, weapon: known ? known.weapon : lastShot?.weapon ?? null, headshot: known?.headshot ?? null };
  }
  // Both players were alive at the first hit, so an earlier death belongs to something before this duel.
  const other = kills.filter(kill => (kill.victim_id === clip.subject_id || kill.victim_id === clip.opponent_id) && kill.t_ms >= clip.key_ms - SAME_KILL_MS && kill.t_ms <= clip.end_ms)
    .sort((a, b) => a.t_ms - b.t_ms)[0];
  return other ? { t_ms: other.t_ms, killer_id: other.attacker_id === other.victim_id ? null : other.attacker_id, victim_id: other.victim_id!, weapon: other.weapon, headshot: other.headshot } : null;
}

/** The clip up to `t`, without the shots, hits and aim after it. */
export function clipUntil(clip: DuelClip, t: number): DuelClip {
  if (t >= clip.end_ms) return clip;
  const aim = clip.aim && Object.fromEntries(Object.entries(clip.aim).map(([id, trace]) => {
    const kept = trace.t_ms.flatMap((at, i) => (at <= t ? [i] : []));
    return [id, { ...trace, t_ms: kept.map(i => trace.t_ms[i]), error_deg: kept.map(i => trace.error_deg[i]) }];
  }));
  return { ...clip, end_ms: t, shots: clip.shots.filter(shot => shot.t_ms <= t), hits: clip.hits.filter(hit => hit.t_ms <= t), aim };
}

/** Shot times in order, with a shot's pellets and double entries counted once. */
export function shotTimes(clip: Pick<DuelClip, 'shots'>): number[] {
  return [...new Set(clip.shots.map(shot => shot.t_ms))].sort((a, b) => a - b);
}

/** The next moment in an ascending list, or the previous one. Null at the end of the list. */
export function step(times: readonly number[], from: number, direction: 1 | -1): number | null {
  const ahead = direction === 1 ? times.filter(t => t > from + 0.5) : times.filter(t => t < from - 0.5);
  return (direction === 1 ? ahead[0] : ahead.at(-1)) ?? null;
}

export interface DuelSide {
  playerId: string;
  weapon: string | null;
  shots: number;
  firstShotMs: number | null;
  /** Shots that hit the opponent. Null when the clip only has shots that hit, so misses can't be counted. */
  hits: number | null;
  damage: number;
  /** In head widths at that distance, like the aim page. */
  firstShotErrorHeads: number | null;
  /** From the crosshair to the head when the opponent came into view. Only set where the crosshair's story is known. */
  placementDeg?: number | null;
  /** First shot to the kill. Only for the player who got it. */
  toKillMs: number | null;
  engagement: Engagement | null;
}

export function duelSide(clip: DuelClip, playerId: string, engagements: readonly Engagement[] = []): DuelSide {
  const shots = clip.shots.filter(shot => shot.player_id === playerId).sort((a, b) => a.t_ms - b.t_ms);
  const kill = clip.hits.find(hit => hit.killed && hit.attacker_id === playerId);
  const landed = new Set(clip.hits.filter(hit => hit.attacker_id === playerId && hit.victim_id === otherPlayer(clip, playerId)).map(hit => hit.t_ms)).size;
  const summary = summarizeShots(clip, playerId);
  const metres = shots[0] ? distanceAt(clip, shots[0].t_ms) : null;
  const radius = metres === null ? null : headRadiusAngleDeg(metres);
  return {
    playerId,
    weapon: shots.find(shot => shot.weapon)?.weapon ?? null,
    shots: summary.shots,
    firstShotMs: shots[0]?.t_ms ?? null,
    hits: summary.complete || !summary.shots ? Math.min(landed, summary.shots) : null,
    damage: clip.hits.filter(hit => hit.attacker_id === playerId && hit.victim_id === otherPlayer(clip, playerId)).reduce((sum, hit) => sum + hit.damage, 0),
    firstShotErrorHeads: shots[0]?.error_deg == null || !radius ? null : shots[0].error_deg / radius / 2,
    toKillMs: kill && shots[0] && kill.t_ms >= shots[0].t_ms ? kill.t_ms - shots[0].t_ms : null,
    engagement: clip.aim?.[playerId]?.engagement
      ?? engagements.find(e => e.duel_id === clip.duel_id && e.player_id === playerId) ?? null,
  };
}

/** Whether a player was moving at their first shot of the clip. Null when they didn't shoot, or it doesn't matter for the gun. */
export function movingAtShot(clip: Pick<DuelClip, 'shots' | 'tracks'>, playerId: string): boolean | null {
  const first = clip.shots.filter(shot => shot.player_id === playerId).sort((a, b) => a.t_ms - b.t_ms)[0];
  const speed = first && !firedMoving(first.weapon) ? speedAt(clip.tracks[playerId], first.t_ms) : null;
  return speed === null ? null : speed > MOVING_MPS;
}

/** How the duel ended for one of its players. Null when they lived but someone else got the kill. */
export function resultFor(end: DuelEnd, playerId: string): 'won' | 'lost' | null {
  return end.victim_id === playerId ? 'lost' : end.killer_id === playerId ? 'won' : null;
}

/** What decided it, a line each: who shot first, then how each player's shots went, the winner's first. */
export function whatDecided(end: DuelEnd, sides: readonly DuelSide[], name: (playerId: string) => string): string[] {
  const killer = sides.find(side => side.playerId === end.killer_id);
  const victim = sides.find(side => side.playerId === end.victim_id);
  if (!killer || !victim) return [];
  const [winner, loser] = [name(killer.playerId), name(victim.playerId)];
  const reasons: string[] = [];
  if (!victim.shots) reasons.push(`${loser} never fired`);
  else if (killer.firstShotMs !== null && victim.firstShotMs !== null && killer.firstShotMs !== victim.firstShotMs) {
    const by = Math.abs(killer.firstShotMs - victim.firstShotMs) / 1000;
    reasons.push(`${killer.firstShotMs < victim.firstShotMs ? winner : loser} shot first, by ${by.toFixed(2)} s`);
  }
  for (const side of [killer, victim]) {
    if (side.shots && side.hits !== null) reasons.push(`${name(side.playerId)} hit ${side.hits} of ${side.shots}, ${Math.round(side.damage)} damage`);
  }
  return reasons;
}
