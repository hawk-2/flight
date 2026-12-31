import { describe, expect, it } from 'vitest';
import { scopedAt } from './scope';

const clip = (item: string, zoomed: { t_ms: number; level: number }[]) => ({ shots: [], held: { me: [{ t_ms: 0, item }] }, zoomed: { me: zoomed } });

describe('scopedAt', () => {
  it('magnifies as much as the gun does, easing in and out', () => {
    const op = clip('Operator', [{ t_ms: 1000, level: 1 }, { t_ms: 2000, level: 2 }, { t_ms: 3000, level: 0 }]);
    expect(scopedAt(op, 'me', 999)).toEqual({ magnifies: 1, up: 0, scope: false });
    expect(scopedAt(op, 'me', 1500)).toEqual({ magnifies: 2.5, up: 1, scope: true });
    expect(scopedAt(op, 'me', 2500).magnifies).toBe(5);
    expect(scopedAt(op, 'me', 3500)).toEqual({ magnifies: 1, up: 0, scope: false });
    const early = scopedAt(op, 'me', 1100);
    expect(early.up).toBeCloseTo(0.5);
    expect(early.magnifies).toBe(1); // the gun comes up before the view closes in
    expect(scopedAt(op, 'me', 1185).magnifies).toBeCloseTo(1.75);
    expect(scopedAt(op, 'me', 2100).magnifies).toBeCloseTo(3.75); // already up, so nothing to wait for
  });

  it('has a scope only on snipers, and nothing to go by in older clips', () => {
    expect(scopedAt(clip('Vandal', [{ t_ms: 0, level: 1 }]), 'me', 500)).toEqual({ magnifies: 1.25, up: 1, scope: false });
    expect(scopedAt(clip('Tour de Force', [{ t_ms: 0, level: 1 }]), 'me', 500)).toEqual({ magnifies: 2.5, up: 1, scope: false });
    expect(scopedAt(clip('Melee', [{ t_ms: 0, level: 1 }]), 'me', 500).magnifies).toBe(1);
    expect(scopedAt({ shots: [] }, 'me', 500).magnifies).toBe(1);
  });
});
