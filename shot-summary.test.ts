import { describe, expect, it } from 'vitest';
import { formatShotSummary, summarizeShots } from './shot-summary';
import type { Shot } from '@roost/match/types';

const shot = (player_id: string, hit?: boolean | null): Shot => ({ t_ms: 0, player_id, eye: { x: 0, y: 0, z: 0 }, directions: [], weapon: null, ...(hit === undefined ? {} : { hit }) });

describe('shot summary', () => {
  it('counts hits and misses for one player', () => {
    const s = summarizeShots({ shots: [shot('you', true), shot('you', false), shot('you', false), shot('them', true)] }, 'you');
    expect(s).toEqual({ shots: 3, hits: 1, misses: 2, accuracy: 1 / 3, complete: true });
    expect(formatShotSummary(s)).toBe('3 shots, 1 hit (33%)');
  });
  it('does not invent misses when shots came from damage only', () => {
    const s = summarizeShots({ shots: [shot('you'), shot('you')] }, 'you');
    expect(s.complete).toBe(false);
    expect(s.accuracy).toBeNull();
    expect(formatShotSummary(s)).toBe('2 hits (misses not recorded)');
  });
  it('treats a null hit as unknown', () => {
    expect(summarizeShots({ shots: [shot('you', true), shot('you', null)] }, 'you').complete).toBe(false);
  });
  it('handles no shots', () => {
    expect(formatShotSummary(summarizeShots({ shots: [] }, 'you'))).toBe('No shots fired');
  });
});
