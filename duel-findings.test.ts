import { describe, expect, it } from 'vitest';
import type { Finding, Shot } from '@roost/match/types';
import { bulletAt, findingGlyph, findingsIn, missLine, zoomFor } from './duel-findings';

const finding = (patch: Partial<Finding> = {}): Finding => ({
  id: 'f1', kind: 'aimed_wide', topic: 'aim', tone: 'fix', player_id: 'p-1', opponent_id: 'p-2', round: 1, duel_id: 'd001',
  t_ms: 1000, until_ms: null, severity: 0.5, title: 'First shot off to the side', detail: '', better: null, numbers: { off_heads: 2.04 }, marks: [], ...patch,
});
const shot = (patch: Partial<Shot> = {}): Shot => ({ t_ms: 1000, player_id: 'p-1', eye: { x: 0, y: 0, z: 0 }, directions: [{ x: 1, y: 0, z: 0 }], weapon: 'Vandal', hit: false, ...patch });

describe('findingsIn', () => {
  it('keeps one player in one duel, worst first, up to the end of the clip', () => {
    const all = [finding({ id: 'a', severity: 0.2 }), finding({ id: 'b', severity: 0.9 }), finding({ id: 'c', player_id: 'p-2' }), finding({ id: 'd', duel_id: 'd002' }), finding({ id: 'e', t_ms: 3000 })];
    expect(findingsIn(all, { duel_id: 'd001', start_ms: 0, end_ms: 2000 }, 'p-1').map(f => f.id)).toEqual(['b', 'a']);
  });
});

describe('missLine', () => {
  it('starts from the crosshair, or from a bullet that left it', () => {
    const own = shot();
    expect(missLine(finding(), [shot({ player_id: 'p-2' }), own])).toEqual({ t_ms: 1000, shot: null, to: 'head', label: '2.0 heads' });
    expect(missLine(finding({ kind: 'moving_shot' }), [own])).toMatchObject({ shot: own, to: 'crosshair' });
  });
  it('starts from the crosshair when nothing was fired yet', () => {
    expect(missLine(finding({ kind: 'placed_wide', numbers: { off_deg: 16.4 } }), [])).toEqual({ t_ms: 1000, shot: null, to: 'head', label: '16°' });
  });
  it('draws nothing without a shot, for a shotgun or for another topic', () => {
    expect(missLine(finding(), [])).toBeNull();
    expect(missLine(finding(), [shot({ directions: [{ x: 1, y: 0, z: 0 }, { x: 1, y: 0.1, z: 0 }] })])).toBeNull();
    expect(missLine(finding({ topic: 'angle' }), [shot()])).toBeNull();
  });
});

describe('bulletAt', () => {
  it('follows the shot as far as the enemy', () => {
    expect(bulletAt(shot(), { x: 0, y: 300, z: 400 })).toEqual({ x: 500, y: 0, z: 0 });
  });
});

it('zooms in on small misses only', () => {
  expect(zoomFor(400)).toBe(1);
  expect(zoomFor(55)).toBe(2);
  expect(zoomFor(0)).toBe(5);
});

it('gives an unknown kind its topic icon', () => {
  expect(findingGlyph({ kind: 'something_new', topic: 'choice' })).toBe('bulb');
});
