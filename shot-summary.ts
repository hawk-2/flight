import type { DuelClip } from '@roost/match/types';

export interface ShotSummary { shots: number; hits: number; misses: number; accuracy: number | null; complete: boolean }

/**
 * Shots one player fired in a clip. `complete` is false when the clip only has shots that hit
 * (older parser output builds shots from damage), so misses can't be counted.
 */
export function summarizeShots(clip: Pick<DuelClip, 'shots'>, playerId: string): ShotSummary {
  const shots = clip.shots.filter(shot => shot.player_id === playerId);
  const complete = shots.length > 0 && shots.every(shot => typeof shot.hit === 'boolean');
  const hits = shots.filter(shot => shot.hit !== false).length;
  return {
    shots: shots.length,
    hits,
    misses: shots.length - hits,
    accuracy: complete ? hits / shots.length : null,
    complete,
  };
}

/** "7 shots, 3 hit (43%)", "No shots fired", or "3 hits (misses not recorded)". */
export function formatShotSummary(summary: ShotSummary): string {
  if (summary.shots === 0) return 'No shots fired';
  if (!summary.complete) return `${summary.hits} ${summary.hits === 1 ? 'hit' : 'hits'} (misses not recorded)`;
  const pct = Math.round(100 * (summary.accuracy ?? 0));
  return `${summary.shots} ${summary.shots === 1 ? 'shot' : 'shots'}, ${summary.hits} hit (${pct}%)`;
}
