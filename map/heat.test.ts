import { expect, it } from 'vitest';
import { heat } from './heat';

it('peaks on a point, adds up where points overlap and fades to nothing', () => {
  const map = heat([{ x: 5, y: 5 }, { x: 5, y: 5 }, { x: 15, y: 5 }], 30, 11, 3);
  const at = (x: number, y: number) => map[y * 30 + x];
  expect(at(5, 5)).toBeCloseTo(2);
  expect(at(15, 5)).toBeCloseTo(1);
  expect(at(7, 5)).toBeLessThan(2);
  expect(at(25, 5)).toBe(0);
});

it('ignores points outside the picture', () => {
  expect(Math.max(...heat([{ x: -50, y: -50 }], 10, 10, 2))).toBe(0);
});
