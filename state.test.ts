import { describe, expect, it, vi } from 'vitest';
import { Playback } from './state';

describe('playback', () => {
  it('clamps time and reports only changed keys', () => {
    const p = new Playback(100, 200);
    const seen: string[][] = [];
    p.subscribe((_, changed) => seen.push([...changed]));
    p.set({ time: 500 });
    p.set({ time: 200 });
    p.set({ xray: true });
    expect(p.state.time).toBe(200);
    expect(seen).toEqual([['time'], ['xray']]);
  });
  it('plays at speed and stops at the end', () => {
    const p = new Playback(0, 1000);
    p.set({ speed: 0.5 });
    p.togglePlay();
    p.tick(400);
    expect(p.state.time).toBe(200);
    p.tick(10_000);
    expect(p.state).toMatchObject({ time: 1000, playing: false });
  });
  it('follows its own pace, and never jumps past a change of it', () => {
    const p = new Playback(0, 1000, { auto: true });
    p.pace = t => (t < 100 ? 1 : 0.1);
    p.togglePlay();
    p.tick(300);
    expect(p.state.time).toBeCloseTo(120);
    expect(p.rate()).toBe(0.1);
    p.set({ auto: false, speed: 0.5 });
    p.tick(100);
    expect(p.state.time).toBeCloseTo(170);
  });
  it('restarts from the beginning when play is pressed at the end', () => {
    const p = new Playback(0, 1000, { time: 1000 });
    p.togglePlay();
    expect(p.state).toMatchObject({ time: 0, playing: true });
  });
  it('unsubscribes', () => {
    const p = new Playback(0, 10);
    const fn = vi.fn();
    const off = p.subscribe(fn);
    off();
    p.set({ time: 5 });
    expect(fn).not.toHaveBeenCalled();
  });
});
