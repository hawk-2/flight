import { describe, expect, it } from 'vitest';
import { aimOf } from './duel';
import type { DuelClip, Overview, Track, Utility } from '@roost/match/types';
import { peekDemo, utilityBefore } from './peek-demo';

const track = (x: number, y: number) => ({ t_ms: [0, 5000], x: [x, x], y: [y, y], z: [100, 100], yaw: [0, 0], pitch: [0, 0], eye_height: [76, 76] });
const clip = { subject_id: 'foe', opponent_id: 'me', players: [], tracks: { me: track(0, 900), foe: track(2000, 0) }, shots: [], hits: [], end_ms: 3000 } as unknown as DuelClip;
const peek = { from: { x: 0, y: -170, z: 176 }, to: { x: 0, y: 0, z: 176 }, seen_ms: 2000, gun: 'Vandal' };
const bait = { weapon: 'Operator', again_ms: 1667, edge: { x: 0, y: -90, z: 176 } };
const fastest = ({ t_ms, x, y }: Track) => Math.max(...x.slice(1).map((_, i) => Math.hypot(x[i + 1] - x[i], y[i + 1] - y[i]) / (t_ms[i + 1] - t_ms[i])));

describe('peekDemo', () => {
  it('swings out with the crosshair set, stops on the head, then shoots', () => {
    const demo = peekDemo(clip, 'me', peek)!.clip;
    const me = demo.tracks.me;
    expect(new Set(me.yaw).size).toBe(1);
    expect([me.y[0], me.y.at(-1)]).toEqual([-170, 0]);
    // Standing still for a moment before the shot.
    const [shot] = demo.shots;
    const still = me.t_ms.findIndex((_, i) => Math.abs(me.y[i]) < 0.01);
    expect(shot.t_ms - me.t_ms[still]).toBeGreaterThanOrEqual(100);
    expect(aimOf(demo, 'me')!.error_deg.at(-1)).toBeCloseTo(0, 1);
    expect(demo.hits[0]).toMatchObject({ victim_id: 'foe', killed: true, t_ms: demo.end_ms });
    expect(fastest(me)).toBeLessThanOrEqual(5.41);
  });

  it('makes a sniper fire at a shoulder, and swings before the next shot', () => {
    const { clip: demo, beats } = peekDemo(clip, 'me', { ...peek, bait })!;
    const [theirs, mine] = demo.shots;
    expect(theirs).toMatchObject({ player_id: 'foe', weapon: 'Operator', hit: false });
    expect(mine.t_ms - theirs.t_ms).toBeLessThan(bait.again_ms);
    // Out of their sight until they have fired.
    const { t_ms, y } = demo.tracks.me;
    expect(Math.max(...y.filter((_, i) => t_ms[i] <= theirs.t_ms))).toBeLessThanOrEqual(-90);
    expect(fastest(demo.tracks.me)).toBeLessThanOrEqual(5.45);
    expect(beats.map(b => b.t_ms)).toEqual(beats.map(b => b.t_ms).sort((a, b) => a - b));
    expect(peekDemo(clip, 'me', { ...peek, bait: { ...bait, again_ms: 300 } })).toBeNull();
  });

  it('walks the real way in, with the gun out', () => {
    // Runs along x to just behind the corner with a knife, looking the wrong way.
    const run = { t_ms: [0, 2000], x: [-1300, 0], y: [-200, -200], z: [100, 100], yaw: [90, 90], pitch: [-20, -20], eye_height: [76, 76] };
    const { clip: demo } = peekDemo({ ...clip, tracks: { ...clip.tracks, me: run }, held: { me: [{ t_ms: 0, item: 'Melee' }] } }, 'me', peek)!;
    const me = demo.tracks.me;
    expect(me.x[0]).toBeLessThan(-900);
    expect(me.yaw[0]).toBeCloseTo(90);
    expect(me.x.at(-1)).toBe(0);
    expect(aimOf(demo, 'me')!.error_deg.at(-1)).toBeCloseTo(0, 1);
    expect(demo.held!.me.map(h => h.item)).toEqual(['Melee', 'Vandal']);
    expect(fastest(me)).toBeLessThanOrEqual(5.41);
  });

  it('never snaps round where the player had stood still to turn', () => {
    const stood = { t_ms: [0, 1000, 1010, 2000], x: [-1300, -600, -600, 0], y: [-200, -200, -200, -200], z: [100, 100, 100, 100], yaw: [0, 0, 170, 170], pitch: [0, 0, 0, 0], eye_height: [76, 76, 76, 76] };
    const { yaw, t_ms } = peekDemo({ ...clip, tracks: { ...clip.tracks, me: stood } }, 'me', peek)!.clip.tracks.me;
    const turns = yaw.slice(1).map((y, i) => Math.abs(((y - yaw[i] + 540) % 360) - 180) / Math.max(1, t_ms[i + 1] - t_ms[i]));
    expect(Math.max(...turns)).toBeLessThan(1);
  });

  it('keeps everyone else where they really went', () => {
    const others = [{ player: { player_id: 'pal' }, track: { ...track(0, 0), t_ms: [0, 3000] }, held: [], alive: [[0, 3000]] }] as unknown as DuelClip['others'];
    const overview = { start_ms: 0, sample_ms: 1000, events: [], tracks: { pal: { x: [0, 0, 0, 0, 100, 200, 300], y: [0, 0, 0, 0, 0, 0, 0], yaw: [0, 0, 0, 0, 0, 0, 0] } } } as unknown as Overview;
    const pal = peekDemo({ ...clip, others }, 'me', { ...peek, seen_ms: 3000 }, overview)!.clip.others![0];
    expect(pal.track.x.at(-1)).toBeGreaterThan(0);
    expect(pal.alive[0][1]).toBeGreaterThan(3000);
  });

  it('needs both players', () => {
    expect(peekDemo({ ...clip, tracks: { me: track(0, 0) } }, 'me', peek)).toBeNull();
  });
});

describe('utilityBefore', () => {
  it('drops what the two of them used after the round went another way', () => {
    const item = (id: string, player_id: string, start_ms: number) => ({ id, player_id, start_ms });
    const utility = { items: [item('a', 'foe', 100), item('b', 'foe', 900), item('c', 'pal', 900)], blinds: [], concusses: [], damages: [] } as unknown as Utility;
    expect(utilityBefore(utility, ['me', 'foe'], 500)!.items.map(i => i.id)).toEqual(['a', 'c']);
  });
});
