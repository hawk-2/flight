/** How fast a player ran, and whether that spoils a shot. The rule is the report's (docs/match-report.md). */
import { sampleTrack } from '@roost/match/track';
import type { Track } from '@roost/match/types';

/** Faster than this over the 60 ms before a shot counts as moving, in metres a second. */
export const MOVING_MPS = 1.35;
export const SPEED_WINDOW_MS = 60;
/** Fine to use while moving, so it isn't held against anyone. Shotguns aren't since patch 12.09 (docs/guns.md). */
export const firedMoving = (weapon: string | null | undefined) => weapon === 'Melee';

/** Speed along the ground in metres a second. Null when the track starts too late to tell. */
export function speedAt(track: Track | undefined, t: number): number | null {
  if (!track?.t_ms.length || track.t_ms[0] > t - SPEED_WINDOW_MS) return null;
  const [from, to] = [sampleTrack(track, t - SPEED_WINDOW_MS)!.position, sampleTrack(track, t)!.position];
  return Math.hypot(to.x - from.x, to.y - from.y) / 100 / (SPEED_WINDOW_MS / 1000);
}
