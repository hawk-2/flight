import { expect, it } from 'vitest';
import { timeScale } from './time-scale';

it('gives a long way in less of the width than the fight', () => {
  const scale = timeScale({ start_ms: 1000, end_ms: 8000, key_ms: 7000, first_sight_ms: 6500 });
  expect(scale.fight).toBe(5500);
  expect([1000, 3250, 5500, 8000].map(scale.at)).toEqual([0, 0.15, 0.3, 1]);
  expect([0, 0.15, 0.3, 1].map(scale.time)).toEqual([1000, 3250, 5500, 8000]);
  expect([scale.at(0), scale.at(9000)]).toEqual([0, 1]);
});

it('is even when the clip is all fight, or nearly', () => {
  const all = timeScale({ start_ms: 1000, end_ms: 3000, key_ms: 2000, first_sight_ms: null });
  expect([all.at(2000), all.time(0.5)]).toEqual([0.5, 2000]);
  const nearly = timeScale({ start_ms: 0, end_ms: 4000, key_ms: 3000, first_sight_ms: 2000 });
  expect(nearly.at(3000)).toBeCloseTo(0.75);
});
