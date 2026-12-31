import { describe, expect, it } from 'vitest';
import type { Box } from './camera';
import { partOf } from './marks';
import { markShare, placeLabels, planPlaces, type LabelRequest } from './plan-marks';

const within: Box = { left: 0, top: 0, right: 400, bottom: 300 };
const label = (x: number, y: number, second = true): LabelRequest => ({ at: { x, y }, reach: 12, full: { width: 100, height: second ? 40 : 26 }, short: second ? { width: 80, height: 26 } : null });
const overlap = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const marker = ({ at, reach }: LabelRequest): Box => ({ left: at.x - reach, top: at.y - reach, right: at.x + reach, bottom: at.y + reach });

describe('markShare', () => {
  it('starts one mark after another and has them all done at the end', () => {
    const at = (share: number) => [0, 1, 2].map(i => markShare(share, i, 3));
    expect(at(0)).toEqual([0, 0, 0]);
    expect(at(1)).toEqual([1, 1, 1]);
    const [first, second, third] = at(0.4);
    expect(first).toBeGreaterThan(second);
    expect(second).toBeGreaterThan(third);
    expect(markShare(0.5, 0, 1)).toBeGreaterThan(0);
  });
});

describe('partOf', () => {
  it('cuts a line by its length', () => {
    const line = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 30 }];
    expect(partOf(line, 0.5)).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]);
    expect(partOf(line, 1)).toEqual(line);
    expect(partOf(line, 0)).toEqual([line[0], line[0]]);
  });
});

describe('placeLabels', () => {
  it('goes beside its marker, and to the other side at the edge', () => {
    const [middle, edge] = placeLabels([label(100, 100), label(390, 200)], within);
    expect(middle!.box.left).toBeGreaterThan(112);
    expect(edge!.box.right).toBeLessThan(378);
  });

  it('keeps a crowd inside, off the markers and off each other', () => {
    const requests = [label(200, 150), label(215, 160), label(205, 180), label(190, 140)];
    const placed = placeLabels(requests, within);
    expect(placed.every(Boolean)).toBe(true);
    placed.forEach((a, i) => {
      expect(a!.box.left >= 0 && a!.box.top >= 0 && a!.box.right <= 400 && a!.box.bottom <= 300).toBe(true);
      for (const request of requests) expect(overlap(a!.box, marker(request))).toBe(false);
      placed.slice(i + 1).forEach(b => expect(overlap(a!.box, b!.box)).toBe(false));
    });
  });

  it('drops the second line before it drops a label', () => {
    const slot: Box = { left: 0, top: 0, right: 150, bottom: 30 };
    expect(placeLabels([label(20, 15)], slot)[0]).toMatchObject({ short: true });
    expect(placeLabels([label(20, 15)], { ...slot, right: 60 })[0]).toBeNull();
  });

  it('avoids players when it can, and says nothing about a marker out of sight', () => {
    const player = { left: 120, top: 90, right: 146, bottom: 116 };
    expect(overlap(placeLabels([label(100, 100)], within, [player])[0]!.box, player)).toBe(false);
    expect(placeLabels([label(100, 100)], within, [within])[0]).not.toBeNull();
    expect(placeLabels([label(-5, 100)], within)[0]).toBeNull();
  });

  it('stays on its side while there is room', () => {
    expect(placeLabels([label(200, 150)], within, [], new Map([[0, 3]]))[0]!.side).toBe(3);
  });
});

it('keeps the whole smoke in view', () => {
  expect(planPlaces([{ type: 'smoke', at: { x: 10, y: 20 }, radius: 5 }, { type: 'stand', at: { x: 1, y: 2 }, name: 'Heaven' }]))
    .toEqual([{ x: 5, y: 20 }, { x: 15, y: 20 }, { x: 10, y: 15 }, { x: 10, y: 25 }, { x: 1, y: 2 }]);
});
