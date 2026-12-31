import { describe, expect, it } from 'vitest';
import type { Track } from '@roost/match/types';
import { airTimes, deathClip, deathOf, mixFor, motionOf } from './motion';

const total = (mix: Map<string, number>) => [...mix.values()].reduce((sum, part) => sum + part, 0);

/** Someone facing along +x, moving at a speed in cm/s, with their height above the floor given by `z`. */
function walker(speed: number, z: (t: number) => number = () => 0): Track {
  const t_ms = Array.from({ length: 126 }, (_, i) => i * 16);
  return {
    t_ms, x: t_ms.map(t => (t / 1000) * speed), y: t_ms.map(() => 0), z: t_ms.map(z),
    yaw: t_ms.map(() => 0), pitch: t_ms.map(() => 0), eye_height: t_ms.map(() => 175),
  } as unknown as Track;
}

describe('motion', () => {
  it('always plays exactly one whole pose', () => {
    for (const speed of [0, 60, 200, 330, 540]) for (const heading of [0, 40, 180, 300]) for (const crouch of [0, 0.5, 1]) for (const aim of [0, 0.4, 1]) {
      expect(total(mixFor({ speed, heading, crouch, aim }))).toBeCloseTo(1, 1);
    }
  });

  it('runs forwards, and steps sideways to the right', () => {
    expect(mixFor({ speed: 540, heading: 0, crouch: 0, aim: 0 }).get('run')).toBeCloseTo(1);
    expect(mixFor({ speed: 540, heading: 90, crouch: 0, aim: 0 }).get('runE')).toBeCloseTo(1);
    expect(mixFor({ speed: 0, heading: 0, crouch: 1, aim: 0 }).get('crouch')).toBeCloseTo(1);
  });

  it('sees a jump, and none while someone only runs', () => {
    expect(airTimes(walker(540))).toEqual([]);
    const jump = airTimes(walker(0, t => (t < 500 || t > 1100 ? 0 : 0.5 * 1700 * ((t - 500) / 1000) * ((1100 - t) / 1000))));
    expect(jump).toHaveLength(1);
    expect(jump[0].up).toBe(true);
  });

  it('plays a reload that was cut short only as far as it got', () => {
    const at = motionOf({ track: walker(0), reloads: [{ from: 400, to: 900, whole: 2500 }] });
    expect(at(399).reload).toBeNull();
    expect(at(899).reload).toBeCloseTo(0.2, 2);
    expect(at(900).reload).toBeNull();
  });

  it('falls away from where the bullet came from', () => {
    const me = { yaw: 0, position: { x: 0, y: 0, z: 0 } };
    expect(deathClip(me, { x: 100, y: 0, z: 0 }, { bone: 'Spine', damage: 40 })).toBe('deathBodyFrontLG');
    expect(deathClip(me, { x: -100, y: 0, z: 0 }, null, true)).toBe('deathHeadBackLG');
    expect(deathClip(me, { x: 0, y: 100, z: 0 }, { bone: 'L_Knee', damage: 10 })).toBe('deathLegRightLG');
  });

  it('lets only the victim die', () => {
    const clip = { hits: [], tracks: { a: walker(0), b: walker(100) } };
    const end = { t_ms: 1000, victim_id: 'a', killer_id: 'b' };
    expect(deathOf(clip, 'b', end)).toBeNull();
    expect(deathOf(clip, 'a', end)?.t_ms).toBe(1000);
  });
});
