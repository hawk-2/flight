import { describe, expect, it } from 'vitest';
import type { MapAsset } from '@roost/match/catalog';
import { fromMinimap, headingOnMinimap, squareFit, toMinimap } from './projection';

const haven: MapAsset = { name: 'Haven', minimap: '', xMultiplier: 0.000075, yMultiplier: -0.000075, xScalarToAdd: 1.09345, yScalarToAdd: 0.642728 };

describe('minimap projection', () => {
  it('swaps the world axes and round-trips', () => {
    const { u, v } = toMinimap(haven, 2000, -10000);
    expect(u).toBeCloseTo(1.09345 - 0.75);
    expect(v).toBeCloseTo(0.642728 - 0.15);
    const back = fromMinimap(haven, u, v);
    expect(back.x).toBeCloseTo(2000);
    expect(back.y).toBeCloseTo(-10000);
  });

  it('turns yaw into a screen direction', () => {
    expect(headingOnMinimap(haven, 0).y).toBeCloseTo(-1); // +X is up on Haven
    expect(headingOnMinimap(haven, 90).x).toBeCloseTo(1); // +Y is right
  });

  it('fits a centered square', () => {
    expect(squareFit(300, 200, 10)).toEqual({ left: 60, top: 10, size: 180 });
  });
});
