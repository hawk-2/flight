import { describe, expect, it } from 'vitest';
import { between, centreIn, coast, driftOf, ease, frameOn, freeBox, throughCamera, wholeMap, zoomSquare } from './camera';

const [W, H] = [800, 600];

describe('camera', () => {
  it('leaves the whole map as it is', () => {
    expect(throughCamera(wholeMap(W, H), { x: 10, y: 20 }, W, H)).toEqual({ x: 10, y: 20 });
    expect(frameOn([], W, H)).toEqual(wholeMap(W, H));
  });

  it('keeps every framed point on screen, around the middle', () => {
    const points = [{ x: 100, y: 100 }, { x: 160, y: 140 }];
    const camera = frameOn(points, W, H);
    expect(camera.k).toBeGreaterThan(1);
    const [a, b] = points.map(p => throughCamera(camera, p, W, H));
    expect((a.x + b.x) / 2).toBeCloseTo(W / 2);
    for (const p of [a, b]) {
      expect(p.x).toBeGreaterThan(0); expect(p.x).toBeLessThan(W);
      expect(p.y).toBeGreaterThan(0); expect(p.y).toBeLessThan(H);
    }
  });

  it('starts and ends where asked, and keeps the target still or closing in', () => {
    const from = wholeMap(W, H);
    const to = frameOn([{ x: 700, y: 500 }], W, H);
    expect(between(from, to, 0)).toEqual(from);
    expect(between(from, to, 1)).toEqual(to);
    const gap = (share: number) => Math.hypot(...Object.values(throughCamera(between(from, to, share), { x: 700, y: 500 }, W, H)).map((v, i) => v - [W / 2, H / 2][i]));
    const gaps = [0, 0.25, 0.5, 0.75, 1].map(gap);
    expect(gaps).toEqual([...gaps].sort((a, b) => b - a));
  });

  it('zooms the minimap with the points on it', () => {
    const camera = { k: 2, x: 100, y: 100 };
    const square = zoomSquare(camera, { left: 100, top: 100, size: 50 }, W, H);
    expect(square).toEqual({ left: W / 2, top: H / 2, size: 100 });
  });

  it('frames its target in what the panels leave free', () => {
    const free = freeBox(W, H, { top: 0, right: 300, bottom: 100, left: 0 });
    expect(free).toEqual({ left: 0, top: 0, right: 500, bottom: 500 });
    const target = { x: 700, y: 100 };
    const at = throughCamera(centreIn(frameOn([target], 500, 500, 0.6), free, W, H), target, W, H);
    expect(at.x).toBeCloseTo(250);
    expect(at.y).toBeCloseTo(250);
    expect(centreIn(wholeMap(W, H), freeBox(W, H, undefined), W, H)).toEqual(wholeMap(W, H));
  });

  it('still has somewhere to look when panels cover everything', () => {
    const { left, right, top, bottom } = freeBox(W, H, { top: 400, right: 800, bottom: 400, left: 100 });
    expect(right - left).toBeGreaterThanOrEqual(W / 4);
    expect(bottom - top).toBeGreaterThanOrEqual(H / 4);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(bottom).toBeLessThanOrEqual(H);
  });

  it('carries its speed into the zoom that interrupts it', () => {
    const [a, b, c] = [wholeMap(W, H), { k: 3, x: 700, y: 500 }, { k: 2, x: 100, y: 300 }];
    const first = (t: number) => between(a, b, ease(t / 700));
    const from = first(300);
    const drift = driftOf(from, first(301), 1);
    const second = (t: number) => between(coast(from, drift, t), c, ease(t / 700));
    expect(second(0)).toEqual(from);
    expect(second(700)).toEqual(c);
    const after = driftOf(second(0), second(1), 1);
    expect(after.x).toBeCloseTo(drift.x, 1);
    expect(after.k).toBeCloseTo(drift.k, 3);
  });
});
