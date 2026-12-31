import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { gunAt, gunsOf, heldAt, muzzleOf, reloadsOf } from './guns';
import type { Shot } from '@roost/match/types';
import { handLight, kick, movesAt, viewUp } from './viewmodel';

const shot = (player_id: string, t_ms: number, weapon: string) => ({ player_id, t_ms, weapon }) as Shot;
const shots = [shot('a', 1000, 'Ghost'), shot('b', 1500, 'Odin'), shot('a', 3000, 'Vandal')];

describe('gunAt', () => {
  it('holds the next gun fired, else the last', () => {
    expect(gunAt(shots, 'a', 500)).toBe('Ghost');
    expect(gunAt(shots, 'a', 2000)).toBe('Vandal');
    expect(gunAt(shots, 'a', 9000)).toBe('Vandal');
    expect(gunAt(shots, 'c', 0)).toBeNull();
  });
});

describe('heldAt', () => {
  const held = { a: [{ t_ms: 0, item: 'Melee' }, { t_ms: 800, item: 'Ability' }, { t_ms: 2000, item: 'Warden' }, { t_ms: 4000, item: null }] };
  it('follows what the replay says is in hand', () => {
    expect(heldAt({ shots, held }, 'a', 900)).toEqual({ item: 'Ability', since: 800 });
    expect(heldAt({ shots, held }, 'a', 2000)).toEqual({ item: 'Warden', since: 2000 });
  });
  it('keeps the last item after death, and the first before the clip', () => {
    expect(heldAt({ shots, held }, 'a', 5000).item).toBe('Warden');
    expect(heldAt({ shots, held }, 'a', -50).item).toBe('Melee');
  });
  it('goes by shots in clips made before the replay was read for this', () => {
    expect(heldAt({ shots }, 'a', 500).item).toBe('Ghost');
    expect(heldAt({ shots, held }, 'b', 500).item).toBe('Odin');
  });
  it('lists what needs a model once', () => {
    expect(gunsOf({ shots, held }, 'a')).toEqual(['Melee', 'Warden']);
    expect(gunsOf({ shots }, 'a')).toEqual(['Ghost', 'Vandal']);
  });
});

it('finds the end of the barrel, also when the gun is turned', () => {
  const barrel = new THREE.Mesh(new THREE.BoxGeometry(2, 40, 2));
  barrel.position.set(0, 20, -5);
  const gun = new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(4, 10, 14)), barrel);
  gun.rotation.x = 1;
  const { x, y, z } = muzzleOf(gun);
  expect([x, y, z].map(v => Math.round(v * 100) / 100 + 0)).toEqual([0, 40, -5]);
});

it('kicks at each shot and settles', () => {
  expect(kick([100, 200], 50)).toBe(0);
  expect(kick([100, 200], 200)).toBe(1);
  expect(kick([100, 200], 255)).toBeCloseTo(0.25);
  expect(kick([100, 200], 900)).toBe(0);
});

it('shows as much of the gun from side to side on a narrower screen', () => {
  expect(viewUp(80, 16 / 9)).toBeCloseTo(50.5, 1);
  expect(viewUp(80, 21 / 9)).toBeCloseTo(50.5, 1);
  expect(viewUp(80, 1)).toBeCloseTo(80);
});

it('evens out the light on the gun', () => {
  const lit = (x: number, y: number, z: number) => handLight({ color: new THREE.Vector3(x, y, z), from: new THREE.Vector3(0, 1, 0) });
  const [dark, bright, red] = [lit(0.2, 0.2, 0.2), lit(4, 4, 4), lit(3, 1, 1)];
  expect(bright.color.x / dark.color.x).toBeGreaterThan(1);
  expect(bright.color.x / dark.color.x).toBeLessThan(4);
  expect(red.color.x / red.color.y).toBeLessThan(3);
  expect(bright.from.length()).toBeLessThan(1);
});

describe('reloadsOf', () => {
  it('knows how long a reload that was cut short would have been', () => {
    const clip = { shots, held: { a: [{ t_ms: 0, item: 'Vandal' }] }, reloading: { a: [[100, 500], [3000, 5600]] as [number, number][] } };
    expect(reloadsOf(clip, 'a')).toEqual([{ from: 100, to: 500, whole: 2508 }, { from: 3000, to: 5600, whole: 2600 }]);
    expect(reloadsOf(clip, 'b')).toEqual([]);
  });
});

describe('movesAt', () => {
  const seconds = { idle: 0.03, aim: 0.03, fire: 0.3, reload: 2.9, draw: 1 };
  const still = { sights: 0, sinceShot: Infinity, sinceDrawn: Infinity, reload: null as number | null };
  const parts = (now: Partial<typeof still>) => Object.fromEntries(movesAt({ seconds }, { ...still, ...now }).map(m => [m.move, m.part]));

  it('adds up to one whole pose', () => {
    for (const now of [{}, { sights: 0.5 }, { sinceShot: 0.2 }, { reload: 0.01 }, { sinceDrawn: 0.9, sights: 0.3 }]) {
      expect(Object.values(parts(now)).reduce((sum, part) => sum + part, 0)).toBeCloseTo(1);
    }
  });

  it('fires at once, and shows only the sights while they are up', () => {
    expect(parts({ sinceShot: 0 })).toEqual({ fire: 1 });
    expect(parts({ sinceShot: 0, sights: 1 })).toEqual({ aim: 1 });
  });

  it('goes as far into a reload as the player was', () => {
    expect(movesAt({ seconds }, { ...still, reload: 0.5 })).toEqual([{ move: 'reload', part: 1, at: 1.45 }]);
  });

  it('leaves out what a gun has no animation for', () => {
    expect(movesAt({ seconds: { idle: 0.03 } }, { ...still, reload: 0.5, sights: 1, sinceShot: 0 })).toEqual([{ move: 'idle', part: 1, at: 0 }]);
  });
});
