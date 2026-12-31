import { describe, expect, it } from 'vitest';
import { AIMING_PACE, paceOf, SHOOTING_PACE } from './pace';

const pace = (shots: number[], first_sight_ms = 1000) => paceOf({ key_ms: 2000, first_sight_ms }, shots);

describe('the pace of a duel', () => {
  it('slows down to aim and again to shoot', () => {
    expect([0, 1399, 1400, 1859, 1860, 1950, 2169, 2300, 2700].map(pace([1900, 2000, 2700]))).toEqual(
      [1, 1, AIMING_PACE, AIMING_PACE, SHOOTING_PACE, SHOOTING_PACE, SHOOTING_PACE, AIMING_PACE, SHOOTING_PACE]);
  });
  it('waits for first sight', () => {
    expect([1600, 1700].map(pace([1900], 1700))).toEqual([1, AIMING_PACE]);
  });
  it('uses the first hit when there are no shots', () => {
    expect(pace([])(2000)).toBe(SHOOTING_PACE);
  });
});
