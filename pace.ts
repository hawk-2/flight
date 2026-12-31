/** How fast a duel plays by itself: normal on the way in, slow once they can see each other, and very slow around every shot. */
import type { DuelClip } from '@roost/match/types';

export const AIMING_PACE = 0.4;
export const SHOOTING_PACE = 0.15;
/** Aiming is slowed for at most this long before the first shot, so a long wait doesn't drag. */
const AIMING_MS = 500;
/** Around each shot. Longer than the gap between two shots of a spray, so a spray plays evenly. */
const BEFORE_SHOT_MS = 40;
const AFTER_SHOT_MS = 170;

export type Pace = (t: number) => number;

/** `shots` holds the times both players fired at each other: being shot at is part of the fight too. */
export function paceOf(clip: Pick<DuelClip, 'first_sight_ms' | 'key_ms'>, shots: readonly number[]): Pace {
  const first = Math.min(...shots, clip.key_ms);
  const from = Math.max(first - AIMING_MS, clip.first_sight_ms ?? -Infinity);
  const slow = shots.length ? shots : [clip.key_ms];
  return t => (slow.some(shot => t >= shot - BEFORE_SHOT_MS && t < shot + AFTER_SHOT_MS) ? SHOOTING_PACE : t >= from ? AIMING_PACE : 1);
}
