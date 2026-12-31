import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { besideEye, hitDistance, mountTracers, wallsOf } from './tracers';
import type { DuelClip, Hit, Shot } from '@roost/match/types';

const eye = { x: 0, y: 0, z: 100 };
const forward = { x: 1, y: 0, z: 0 };
const shot = { eye, player_id: 'a', t_ms: 1000 };
const hit = (more: Partial<Hit>) => ({ attacker_id: 'a', victim_id: 'b', t_ms: 1000, impact: { x: 900, y: 1, z: 100 }, ...more }) as Hit;

describe('hitDistance', () => {
  it('ends a bullet at the player on its path', () => {
    expect(hitDistance(shot, forward, [hit({})])).toBe(900);
    expect(hitDistance(shot, forward, [hit({ t_ms: 1010 })])).toBe(900);
  });
  it("leaves out someone else's hits, other bullets, other times and hits behind", () => {
    expect(hitDistance(shot, forward, [
      hit({ attacker_id: 'c' }), hit({ impact: { x: 900, y: 40, z: 100 } }), hit({ t_ms: 990 }), hit({ t_ms: 1400 }), hit({ impact: { x: -900, y: 0, z: 100 } }),
    ])).toBeNull();
  });
});

it('starts right of and below the eye without a gun model', () => {
  // Looking along x, right is towards larger y.
  expect(besideEye(eye, forward)).toEqual({ x: 50, y: 14, z: 88 });
});

const wall = (z: number, more: THREE.MeshBasicMaterialParameters = {}) => {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(100, 100, 20, 20), new THREE.MeshBasicMaterial(more));
  mesh.position.z = z;
  return mesh;
};
const from = new THREE.Vector3(3, 4, 0);
const ahead = new THREE.Vector3(0, 0, -1);

describe('wallsOf', () => {
  it('finds the nearest solid wall, past glass and in scaled maps', () => {
    const map = new THREE.Group().add(wall(-5), wall(-3), wall(-1, { transparent: true }));
    map.scale.setScalar(100);
    const found = wallsOf(map)(from, ahead)!;
    expect(found.distance).toBeCloseTo(300);
    expect(found.normal.z).toBeCloseTo(1);
    expect(wallsOf(map)(from, new THREE.Vector3(0, 1, 0))).toBeNull();
  });
  it('sees every copy of a prop that repeats', () => {
    const copies = new THREE.InstancedMesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshBasicMaterial(), 2);
    copies.setMatrixAt(0, new THREE.Matrix4().makeTranslation(500, 0, -100));
    copies.setMatrixAt(1, new THREE.Matrix4().makeTranslation(0, 0, -200));
    expect(wallsOf(new THREE.Group().add(copies))(from, ahead)!.distance).toBeCloseTo(200);
  });
});

describe('mountTracers', () => {
  const nowhere = { t_ms: [] };
  const clip = {
    subject_id: 'a', opponent_id: 'b', players: [], tracks: { a: nowhere, b: nowhere },
    shots: [{ ...shot, weapon: 'Vandal', directions: [forward], hit: false }, { ...shot, t_ms: 2000, weapon: 'Vandal', directions: [forward], hit: true }],
    hits: [hit({ t_ms: 2000 })],
  } as unknown as DuelClip;
  const marksAfter = (distance: number, time: number) => {
    const parent = new THREE.Group();
    const tracers = mountTracers(parent, clip);
    tracers.setWalls(() => ({ distance, normal: new THREE.Vector3(1, 0, 0) }));
    tracers.update(time, 800, 600, () => null);
    const holes = parent.children.find((c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh)!;
    const sizes = Array.from({ length: holes.count }, (_, i) => {
      const matrix = new THREE.Matrix4();
      holes.getMatrixAt(i, matrix);
      return matrix.getMaxScaleOnAxis();
    });
    tracers.dispose();
    return sizes.map(size => size > 0);
  };
  it('marks a wall from the shot on, unless the bullet stopped in a player first', () => {
    expect(marksAfter(1500, 900)).toEqual([]);
    expect(marksAfter(1500, 1000)).toEqual([true]);
    expect(marksAfter(1500, 5000)).toEqual([true, false]);
  });
  it('marks a wall that was shot through', () => {
    expect(marksAfter(400, 5000)).toEqual([true, true]);
  });
});
