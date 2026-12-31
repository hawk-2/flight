import { describe, expect, it } from 'vitest';
import { duelGuns, duelOrder, duelResult, filterDuels, formatTime, sortDuels, type DuelSummary } from './duel-list';

const duel = (changes: Partial<DuelSummary> = {}): DuelSummary => ({ duel_id: 'a', round: null, start_ms: 0, end_ms: 1000, key_ms: 1000, subject_id: 'you', opponent_id: 'them', winner_id: null, importance: .5, clip: 'a.json', ...changes });
describe('duel list helpers', () => {
  it('formats match time', () => { expect(formatTime(65000)).toBe('1:05'); expect(formatTime(0)).toBe('0:00'); });
  it('reports the subject’s result', () => {
    expect(duelResult(duel({ winner_id: 'you' }))).toBe('Won');
    expect(duelResult(duel({ winner_id: 'them' }))).toBe('Lost');
    expect(duelResult(duel({ winner_id: 'someone' }))).toBe('No kill');
    expect(duelResult(duel())).toBe('No kill');
  });
  it('reports the result for whoever is asked about', () => {
    expect(duelResult(duel({ winner_id: 'you' }), 'them')).toBe('Lost');
    expect(duelResult(duel({ winner_id: 'them' }), 'them')).toBe('Won');
  });
  it('filters by the focused player, and leaves duels without a kill out of both', () => {
    const all = [duel({ duel_id: 'w', winner_id: 'you' }), duel({ duel_id: 'l', winner_id: 'them' }), duel({ duel_id: 'n' })];
    const ids = (...args: Parameters<typeof filterDuels>) => filterDuels(...args).map(d => d.duel_id);
    expect(ids(all, 'won', 'you')).toEqual(['w']);
    expect(ids(all, 'lost', 'you')).toEqual(['l']);
    expect(ids(all, 'won', 'them')).toEqual(['l']);
    expect(ids(all, 'all', 'you')).toHaveLength(3);
    expect(ids(all, 'won', null)).toHaveLength(3);
  });
  it('puts the focused player on the left, else the winner', () => {
    expect(duelOrder(duel({ winner_id: 'them' }), null)).toEqual(['them', 'you']);
    expect(duelOrder(duel({ winner_id: 'them' }), 'you')).toEqual(['you', 'them']);
    expect(duelOrder(duel({ winner_id: 'you' }), 'them')).toEqual(['them', 'you']);
    expect(duelOrder(duel(), null)).toEqual(['you', 'them']);
  });
  it('keeps the last gun each player fired in a duel', () => {
    const shot = { duel_id: 'a', player_id: 'you', t_ms: 0, round: 1, n: 1, weapon: 'Vandal', hit: false, distance_m: 9, error_deg: 1, error_yaw_deg: 1, error_pitch_deg: 0 };
    expect(duelGuns([shot, { ...shot, n: 2, weapon: 'Ghost' }]).get('a you')).toBe('Ghost');
  });
  it('sorts without changing the input', () => {
    const input = [duel({ duel_id: 'a', importance: .5, key_ms: 500 }), duel({ duel_id: 'b', importance: .8, key_ms: 2000 }), duel({ duel_id: 'c', importance: .8, key_ms: 1000 })];
    expect(sortDuels(input, 'importance').map(d => d.duel_id)).toEqual(['c', 'b', 'a']);
    expect(sortDuels(input, 'time').map(d => d.duel_id)).toEqual(['a', 'c', 'b']);
    expect(input[0].duel_id).toBe('a');
  });
});
