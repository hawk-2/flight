/** Where a moment of a duel sits along its timeline. */
import type { DuelClip } from '@roost/match/types';

/** The way in runs longer than the fight and has less in it, so it gets at most this much of the width. */
const APPROACH_SHARE = 0.3;
/** The fight's part opens this long before first sight, as the analysis counts it. */
const LEAD_IN_MS = 1000;

export interface TimeScale {
  /** When the fight's part starts. The clip's start when nothing comes before it. */
  fight: number;
  /** 0 at the start of the clip, 1 at its end. Times outside land on the edges. */
  at(t: number): number;
  /** The inverse of `at`. */
  time(share: number): number;
}

const within = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

export function timeScale(clip: Pick<DuelClip, 'start_ms' | 'end_ms' | 'key_ms' | 'first_sight_ms'>): TimeScale {
  const { start_ms: start, end_ms: end } = clip;
  const sight = clip.first_sight_ms ?? clip.key_ms - LEAD_IN_MS;
  const fight = within(Math.min(sight, clip.key_ms) - LEAD_IN_MS, start, end);
  const [before, during] = [fight - start, end - fight];
  const share = before + during > 0 ? Math.min(APPROACH_SHARE, before / (before + during)) : 0;
  const part = (value: number, of: number) => (of > 0 ? within(value / of, 0, 1) : 0);
  return {
    fight,
    at: t => (t < fight ? share * part(t - start, before) : share + (1 - share) * part(t - fight, during)),
    time: s => (s < share ? start + before * part(s, share) : fight + during * part(s - share, 1 - share)),
  };
}
