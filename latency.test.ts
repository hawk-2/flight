import { describe, expect, it } from 'vitest';
import { badgeText, DELAY_DEFAULT_MS, formatDelay, parseDelayParam, readDelayFromSearch, snapDelay, withDelayParam } from './latency';

describe('snapDelay', () => {
  it('clamps to 0..200', () => {
    expect(snapDelay(-40)).toBe(0);
    expect(snapDelay(999)).toBe(200);
  });
  it('rounds to the nearest 10', () => {
    expect(snapDelay(84)).toBe(80);
    expect(snapDelay(85)).toBe(90);
    expect(snapDelay(4.9)).toBe(0);
    expect(snapDelay(195)).toBe(200);
  });
  it('turns non-finite input into 0', () => {
    expect(snapDelay(NaN)).toBe(0);
    expect(snapDelay(Infinity)).toBe(0);
  });
});

describe('parseDelayParam', () => {
  it('accepts plain numbers and snaps them', () => {
    expect(parseDelayParam('80')).toBe(80);
    expect(parseDelayParam(' 80 ')).toBe(80);
    expect(parseDelayParam('0')).toBe(0);
    expect(parseDelayParam('73.4')).toBe(70);
    expect(parseDelayParam('+30')).toBe(30);
  });
  it('clamps out-of-range values', () => {
    expect(parseDelayParam('500')).toBe(200);
    expect(parseDelayParam('-20')).toBe(0);
  });
  it('ignores invalid values', () => {
    for (const bad of [null, undefined, '', ' ', 'abc', '80ms', '1e2', '0x50', 'NaN', 'Infinity', '8 0', '--5', '.']) {
      expect(parseDelayParam(bad)).toBeNull();
    }
  });
});

describe('formatting', () => {
  it('shows Off at 0 and milliseconds otherwise', () => {
    expect(formatDelay(0)).toBe('Off');
    expect(formatDelay(80)).toBe('80 ms');
  });
  it('shows the badge only when delayed', () => {
    expect(badgeText(0)).toBe('');
    expect(badgeText(80)).toBe('Enemy shown 80 ms late');
  });
});

describe('URL param', () => {
  it('reads delay from a query string', () => {
    expect(readDelayFromSearch('?replay=abc&delay=120')).toBe(120);
    expect(readDelayFromSearch('?replay=abc')).toBeNull();
    expect(readDelayFromSearch('?delay=fast')).toBeNull();
    expect(readDelayFromSearch('')).toBeNull();
  });
  it('sets delay and keeps other params', () => {
    expect(withDelayParam('?replay=abc&duel=2', 80)).toBe('?replay=abc&duel=2&delay=80');
    expect(withDelayParam('?delay=40&replay=abc', 80)).toBe('?delay=80&replay=abc');
    expect(withDelayParam('', 50)).toBe('?delay=50');
  });
  it('removes the usual delay and keeps "off"', () => {
    expect(withDelayParam('?replay=abc&delay=80', DELAY_DEFAULT_MS)).toBe('?replay=abc');
    expect(withDelayParam('?delay=80', DELAY_DEFAULT_MS)).toBe('');
    expect(withDelayParam('', DELAY_DEFAULT_MS)).toBe('');
    expect(withDelayParam('?replay=abc', 0)).toBe('?replay=abc&delay=0');
  });
});
