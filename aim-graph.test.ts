import { describe, expect, it } from 'vitest';
import {
  chooseYMax, cleanAim, degToY, guideValues, percentile, plotRect, sampleIndexAt, summarizeAim, timeToX, xToTime,
} from './aim-graph';
import { timeScale } from './time-scale';

const clip = (start_ms: number, end_ms: number) => timeScale({ start_ms, end_ms, key_ms: start_ms, first_sight_ms: null });

describe('plot scales', () => {
  const plot = plotRect(208, 90);
  it('insets the plot by 8px on each side', () => {
    expect(plot.left).toBe(8);
    expect(plot.right).toBe(200);
  });
  it('maps clip time to x and back', () => {
    expect(timeToX(1000, clip(1000, 3000), plot)).toBe(8);
    expect(timeToX(3000, clip(1000, 3000), plot)).toBe(200);
    expect(timeToX(2000, clip(1000, 3000), plot)).toBe(104);
    expect(xToTime(104, clip(1000, 3000), plot)).toBe(2000);
  });
  it('clamps outside the clip and the plot', () => {
    expect(timeToX(0, clip(1000, 3000), plot)).toBe(8);
    expect(timeToX(9000, clip(1000, 3000), plot)).toBe(200);
    expect(xToTime(-50, clip(1000, 3000), plot)).toBe(1000);
    expect(xToTime(999, clip(1000, 3000), plot)).toBe(3000);
  });
  it('survives a zero-length clip', () => {
    expect(timeToX(5, clip(5, 5), plot)).toBe(8);
    expect(xToTime(100, clip(5, 5), plot)).toBe(5);
  });
  it('puts 0 degrees at the bottom and holds big values at the top', () => {
    expect(degToY(0, 20, plot)).toBe(plot.bottom);
    expect(degToY(20, 20, plot)).toBe(plot.top);
    expect(degToY(10, 20, plot)).toBe((plot.top + plot.bottom) / 2);
    expect(degToY(500, 20, plot)).toBe(plot.top);
    expect(degToY(-3, 20, plot)).toBe(plot.bottom);
  });
});

describe('y axis', () => {
  it('uses nearest-rank percentiles', () => {
    const v = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(percentile(v, 0.95)).toBe(19);
    expect(percentile([3], 0.95)).toBe(3);
    expect(percentile([], 0.95)).toBeNaN();
  });
  it('is at least 10', () => {
    expect(chooseYMax([])).toBe(10);
    expect(chooseYMax([0.5, 1, 2])).toBe(10);
  });
  it('rounds the 95th percentile up to a multiple of 5', () => {
    expect(chooseYMax([10.2, 10.2, 10.2])).toBe(15);
    expect(chooseYMax([12, 12, 12])).toBe(15);
    expect(chooseYMax([20, 20])).toBe(20);
  });
  it('ignores a few outliers above the 95th percentile', () => {
    const v = [...Array.from({ length: 98 }, () => 6), 80, 90];
    expect(chooseYMax(v)).toBe(10);
  });
  it('caps at 45', () => {
    expect(chooseYMax([120, 150, 170])).toBe(45);
  });
  it('lists guide lines', () => {
    expect(guideValues(10)).toEqual([0, 5, 10]);
    expect(guideValues(20)).toEqual([0, 5, 10, 15, 20]);
    expect(guideValues(45)).toEqual([0, 10, 20, 30, 40]);
  });
});

describe('samples', () => {
  const times = [100, 200, 300, 500];
  it('finds the nearest sample', () => {
    expect(sampleIndexAt(times, 0)).toBe(0);
    expect(sampleIndexAt(times, 100)).toBe(0);
    expect(sampleIndexAt(times, 149)).toBe(0);
    expect(sampleIndexAt(times, 151)).toBe(1);
    expect(sampleIndexAt(times, 390)).toBe(2);
    expect(sampleIndexAt(times, 410)).toBe(3);
    expect(sampleIndexAt(times, 9999)).toBe(3);
    expect(sampleIndexAt([], 5)).toBe(-1);
  });
  it('cleans bad samples and sorts by time', () => {
    const out = cleanAim({ t_ms: [300, 100, 200, 400], error_deg: [3, 1, Number.NaN, 4] });
    expect(out).toEqual({ t_ms: [100, 300, 400], error_deg: [1, 3, 4] });
  });
  it('tolerates missing or mismatched arrays', () => {
    expect(cleanAim(undefined).t_ms).toEqual([]);
    expect(cleanAim(null).error_deg).toEqual([]);
    expect(cleanAim({ t_ms: [1, 2, 3], error_deg: [5] })).toEqual({ t_ms: [1], error_deg: [5] });
  });
});

describe('summary', () => {
  const aim = { t_ms: [0, 100, 200, 300], error_deg: [20, 12.44, 2.84, 6] };
  it('reports the error at the first shot and the smallest', () => {
    expect(summarizeAim(aim, 100)).toBe('Crosshair error: 12.4° at the first shot, smallest 2.8°');
  });
  it('still reads sensibly with no shots', () => {
    expect(summarizeAim(aim, null)).toBe('Crosshair error: smallest 2.8°, largest 20.0°, no shots fired');
  });
  it('says so when there is no data', () => {
    expect(summarizeAim({ t_ms: [], error_deg: [] }, 100)).toBe('No aim data for this duel');
  });
});
