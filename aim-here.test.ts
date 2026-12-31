import { expect, it } from 'vitest';
import type { Finding } from '@roost/match/types';
import { aimSpots, inView, spotAt } from './aim-here';

const at = { x: 1, y: 2, z: 180 };
const spots = aimSpots([{ marks: [{ type: 'aim', at, t_ms: 5000 }] }, { marks: [] }] as unknown as Finding[]);

it('shows the spot around the moment the enemy came into view', () => {
  expect(spots).toEqual([{ t_ms: 5000, at }]);
  expect([3499, 3500, 5400, 5401].map(t => spotAt(spots, t) !== null)).toEqual([false, true, true, false]);
});

it('keeps a spot outside the view at the edge, in its own direction', () => {
  expect(inView({ x: 500, y: 200 }, 800, 400)).toEqual({ x: 500, y: 200, outside: false });
  expect(inView({ x: 2000, y: 200 }, 800, 400)).toEqual({ x: 766, y: 200, outside: true });
});
