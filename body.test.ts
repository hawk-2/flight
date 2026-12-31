import { expect, it } from 'vitest';
import { isThere } from './body';

it('someone is there while they are alive', () => {
  const alive = [[100, 200], [300, 400]] as const;
  expect([99, 100, 199, 200, 350, 400].map(t => isThere(alive, t))).toEqual([false, true, true, false, true, false]);
  expect(isThere(undefined, 5)).toBe(true);
});
