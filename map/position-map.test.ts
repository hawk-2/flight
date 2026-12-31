import { expect, it, vi } from 'vitest';
vi.mock('./position-map.css', () => ({}));
vi.mock('../../ui/ui.css', () => ({}));
import { spread } from './position-map';

it('pushes overlapping numbers apart and leaves the rest alone', () => {
  const [a, b, c] = spread([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 100, y: 0 }], 10);
  expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(9.5);
  expect(c).toEqual({ x: 100, y: 0 });
});
