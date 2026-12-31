import { expect, it } from 'vitest';
import type { Utility, UtilityItem } from '@roost/match/types';
import { blindness, concussed, goneAt, guessed, isOn, liveItems, POP_MS, popAge, poseAt, trailAt } from './utility';

const item = (extra: Partial<UtilityItem> = {}): UtilityItem => ({
  id: 'u1', player_id: 'p-1', slot: 'Q', ability: 'Trailblazer', kind: 'summon',
  start_ms: 1000, end_ms: 5000, at: { x: 0, y: 0, z: 0 }, ...extra,
});

it('moves along its path and turns the short way round', () => {
  const dog = item({ path: [[1000, 0, 0, 0, 170], [2000, 100, 200, 50, -170]] });
  expect(poseAt(dog, 500)).toEqual({ x: 0, y: 0, z: 0, yaw: 170 });
  expect(poseAt(dog, 1500)).toEqual({ x: 50, y: 100, z: 25, yaw: 180 });
  expect(poseAt(dog, 9000)).toEqual({ x: 100, y: 200, z: 50, yaw: -170 });
  expect(trailAt(dog, 1500, 700).map(p => p.x)).toEqual([0, 50]);
});

it('stays where it stands without a path', () => {
  expect(poseAt(item({ at: { x: 7, y: 8, z: 9 }, yaw: 30 }), 2000)).toEqual({ x: 7, y: 8, z: 9, yaw: 30 });
  expect(trailAt(item(), 2000, 700)).toEqual([]);
});

it('drops a flash once its light is gone, even if the game keeps it', () => {
  const flash = item({ kind: 'flash', pop_ms: 2000 });
  expect(goneAt(flash)).toBe(2000 + POP_MS);
  expect(liveItems([flash], 2000 + POP_MS - 1)).toHaveLength(1);
  expect(liveItems([flash], 2000 + POP_MS)).toHaveLength(0);
  expect(popAge(flash, 1999)).toBeNull();
  expect(popAge(flash, 2000)).toBe(0);
});

it('follows the switches of a wall, and is always on without any', () => {
  const wall = item({ kind: 'wall', switches: [[2000, true], [3000, false]] });
  expect([1500, 2000, 2999, 3000].map(t => isOn(wall, t))).toEqual([false, true, true, false]);
  expect(isOn(item(), 1500)).toBe(true);
});

it('gives sight back over the last half second of a blind', () => {
  const utility = {
    blinds: [{ player_id: 'p-1', start_ms: 1000, end_ms: 2500 }],
    concusses: [{ player_id: 'p-2', start_ms: 1000, end_ms: 2000 }],
  } as unknown as Utility;
  expect([999, 1000, 2000, 2250, 2500].map(t => blindness(utility, 'p-1', t))).toEqual([0, 1, 1, 0.5, 0]);
  expect(blindness(utility, 'p-2', 1500)).toBe(0);
  expect(blindness(null, 'p-1', 1500)).toBe(0);
  expect([concussed(utility, 'p-2', 1999), concussed(utility, 'p-2', 2000)]).toEqual([true, false]);
});

it("calls only what isn't the game's own number a guess", () => {
  expect(guessed(item())).toBe(false);
  expect(guessed(item({ estimated: ['published_size'] }))).toBe(false);
  expect(guessed(item({ estimated: ['path'] }))).toBe(true);
});
