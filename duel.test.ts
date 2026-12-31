import { describe, expect, it } from 'vitest';
import { distanceAt, openingTime, seenBy } from '@roost/match/duel';
import type { DuelClip, Engagement, InsightKill } from '@roost/match/types';
import { aimOf, clipUntil, duelEnd, duelSide, movingAtShot, resultFor, shotTimes, step, whatDecided } from './duel';

const still = (x: number, yaw: number) => ({ t_ms: [0, 100, 200], x: [x, x, x], y: [0, 0, 0], z: [0, 0, 0], yaw: [yaw, yaw, yaw], pitch: [0, 0, 0] });
const shot = (player_id: string, t_ms: number, hit?: boolean, error_deg?: number) =>
  ({ t_ms, player_id, eye: { x: 0, y: 0, z: 0 }, directions: [], weapon: 'Vandal', hit, error_deg });
const clip: DuelClip = {
  schema: 'vra.duel-clip', version: 1, duel_id: 'd1', map: { id: 'm', geometry: null }, round: 1, start_ms: 0, end_ms: 200, key_ms: 150,
  subject_id: 'a', opponent_id: 'b', players: [],
  tracks: { a: still(0, 0), b: still(1000, 90) },
  shots: [shot('a', 50, false, 3), shot('b', 60, true, 1), shot('a', 150, true, 2)],
  hits: [{ t_ms: 60, attacker_id: 'b', victim_id: 'a', damage: 40, killed: false }, { t_ms: 150, attacker_id: 'a', victim_id: 'b', damage: 160, killed: true }],
  outcome: { winner_id: 'a', killed: true },
};

describe('duel', () => {
  it('works out the aim of the player the clip has none for', () => {
    // a looks straight at b, whose head is 5 cm above eye level 10 m away. b looks 90 degrees off.
    expect(aimOf(clip, 'a')!.error_deg[0]).toBeCloseTo(0.286, 2);
    expect(aimOf(clip, 'b')!.error_deg[0]).toBeCloseTo(90, 0);
    expect(aimOf({ ...clip, tracks: { a: clip.tracks.a } }, 'a')).toBeNull();
  });
  it('uses the stored aim when there is one', () => {
    const stored = { t_ms: [0], error_deg: [7] };
    expect(aimOf({ ...clip, aim: { a: stored } }, 'a')).toBe(stored);
  });
  it('swaps sides only for the opponent', () => {
    expect(seenBy(clip, 'b')).toMatchObject({ subject_id: 'b', opponent_id: 'a' });
    expect(seenBy(clip, 'a')).toBe(clip);
    expect(seenBy(clip, 'someone')).toBe(clip);
  });
  it('sums up each side', () => {
    const engagement = { duel_id: 'd1', player_id: 'b' } as Engagement;
    expect(duelSide(clip, 'a')).toEqual({ playerId: 'a', weapon: 'Vandal', shots: 2, firstShotMs: 50, hits: 1, damage: 160, firstShotErrorHeads: expect.any(Number), toKillMs: 100, engagement: null });
    expect(duelSide(clip, 'b', [engagement])).toMatchObject({ hits: 1, damage: 40, toKillMs: null, engagement });
    expect(duelSide({ ...clip, shots: [shot('a', 50)] }, 'a').hits).toBeNull();
  });
  it('measures distance in metres', () => { expect(distanceAt(clip, 100)).toBe(10); });
  it('opens at first sight, else a second before the first hit', () => {
    expect(openingTime({ start_ms: 0, first_sight_ms: 40, key_ms: 2000 }, 'a')).toBe(40);
    expect(openingTime({ start_ms: 0, first_sight_ms: null, key_ms: 2000 }, 'a')).toBe(1000);
    expect(openingTime({ start_ms: 1500, first_sight_ms: null, key_ms: 2000 }, 'a')).toBe(1500);
  });
  it('opens on the way in of the player being watched', () => {
    const duel = { start_ms: 100, first_sight_ms: 1500, key_ms: 2000, approach_ms: { a: 100, b: 900 } };
    expect([openingTime(duel, 'a'), openingTime(duel, 'b'), openingTime(duel, 'c')]).toEqual([100, 900, 1500]);
  });
  it('steps between shots', () => {
    const times = shotTimes(clip);
    expect(times).toEqual([50, 60, 150]);
    expect(step(times, 60, 1)).toBe(150);
    expect(step(times, 60, -1)).toBe(50);
    expect(step(times, 150, 1)).toBeNull();
    expect(step(times, 0, -1)).toBeNull();
  });

  const kill = (attacker_id: string, victim_id: string, t_ms: number, weapon: string | null = 'Ghost'): InsightKill =>
    ({ t_ms, round: 1, attacker_id, victim_id, weapon, headshot: null, distance_m: null, attacker_at: null, victim_at: null });
  const noKill: DuelClip = { ...clip, key_ms: 60, hits: [clip.hits[0]], outcome: { winner_id: null, killed: false } };

  it('ends at the kill, with the gun it was made with', () => {
    expect(duelEnd(clip)).toEqual({ t_ms: 150, killer_id: 'a', victim_id: 'b', weapon: 'Vandal', headshot: null });
    expect(duelEnd(clip, [kill('a', 'b', 142, null)])).toEqual({ t_ms: 150, killer_id: 'a', victim_id: 'b', weapon: null, headshot: null });
    expect(duelEnd(clip, [kill('c', 'a', 100)])!.killer_id).toBe('a');
  });
  it('ends when someone outside the duel kills either player', () => {
    expect(duelEnd(noKill, [kill('c', 'b', 180), kill('d', 'a', 120)])).toEqual({ t_ms: 120, killer_id: 'd', victim_id: 'a', weapon: 'Ghost', headshot: null });
    expect(duelEnd(noKill, [kill('c', 'd', 120), kill('c', 'a', 5), kill('c', 'b', 900)])).toBeNull();
    expect(duelEnd(noKill, [kill('a', 'a', 120, null)])!.killer_id).toBeNull();
  });
  it('drops everything after the death', () => {
    const late = { ...clip, shots: [...clip.shots, shot('b', 170, false)], aim: { a: { t_ms: [100, 150, 160], error_deg: [3, 2, 1], reaction_ms: 200 } } };
    const cut = clipUntil(late, 150);
    expect(cut.end_ms).toBe(150);
    expect(cut.shots.map(s => s.t_ms)).toEqual([50, 60, 150]);
    expect(cut.hits).toHaveLength(2);
    expect(cut.aim!.a).toEqual({ t_ms: [100, 150], error_deg: [3, 2], reaction_ms: 200 });
    expect(clipUntil(clip, 200)).toBe(clip);
  });
  it('tells whether the first shot was fired on the move', () => {
    expect(movingAtShot({ ...clip, shots: [shot('a', 100)] }, 'a')).toBe(false);
    const run = { ...still(0, 0), x: [0, 40, 80] }; // 4 m/s
    expect(movingAtShot({ ...clip, shots: [shot('a', 100)], tracks: { a: run } }, 'a')).toBe(true);
    expect(movingAtShot({ ...clip, shots: [{ ...shot('a', 100), weapon: 'Melee' }], tracks: { a: run } }, 'a')).toBeNull();
    expect(movingAtShot({ ...clip, shots: [] }, 'a')).toBeNull();
    // No track 60 ms before the shot.
    expect(movingAtShot({ ...clip, shots: [shot('a', 50)] }, 'a')).toBeNull();
  });

  it('says who won, for either player', () => {
    const end = duelEnd(clip)!;
    expect([resultFor(end, 'a'), resultFor(end, 'b')]).toEqual(['won', 'lost']);
    expect(resultFor({ ...end, killer_id: 'c' }, 'a')).toBeNull();
  });
  it('says what decided it', () => {
    const end = duelEnd(clip)!;
    const why = (from: DuelClip, ending = end) => whatDecided(ending, [duelSide(from, 'b'), duelSide(from, 'a')], id => id.toUpperCase());
    expect(why(clip)).toEqual(['A shot first, by 0.01 s', 'A hit 1 of 2, 160 damage', 'B hit 1 of 1, 40 damage']);
    expect(why({ ...clip, shots: clip.shots.filter(s => s.player_id === 'a') })).toEqual(['B never fired', 'A hit 1 of 2, 160 damage']);
    expect(why(clip, { ...end, killer_id: 'c' })).toEqual([]);
  });
});
