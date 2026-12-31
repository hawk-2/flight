import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BODIES } from './bodies';
import { lookOf, placed } from './looks';
import { noise, patternsUrl, PATTERNS } from './textures';

describe('ability looks', () => {
  it('gives an ability it does not know a look in its own colour', () => {
    const look = lookOf({ ability: 'Something New', kind: 'smoke' });
    expect(look.layers.every(([pattern]) => PATTERNS.includes(pattern))).toBe(true);
    expect(look.mid).toMatch(/^#[0-9a-f]{6}$/i);
    expect(lookOf({ ability: 'High Tide', kind: 'wall' })).not.toEqual(lookOf({ ability: 'Toxic Screen', kind: 'wall' }));
  });

  it('writes where each corner is on the pattern', () => {
    const places = placed(new THREE.PlaneGeometry(200, 100), (i, p) => [p.getX(i) / 100, p.getY(i) / 100]).getAttribute('place');
    expect([places.getX(0), places.getY(0)]).toEqual([-1, 0.5]);
    expect(places.count).toBe(4);
  });

  it('has stand-in patterns that repeat without a seam', () => {
    for (const y of [0, 0.3, 0.77]) {
      expect(noise(0, y, 8, 3)).toBeCloseTo(noise(1, y, 8, 3), 6);
      expect(noise(y, 0, 8, 3)).toBeCloseTo(noise(y, 1, 8, 3), 6);
    }
  });

  it('reads the patterns from the server or the static site', () => {
    expect(patternsUrl(false)).toBe('/api/geometry/abilities.glb');
    expect(patternsUrl(true)).toBe('/geometry/abilities.glb');
  });

  it('builds every creature, with parts that move', () => {
    const paint = { skin: new THREE.MeshBasicMaterial(), light: new THREE.MeshBasicMaterial(), metal: new THREE.MeshBasicMaterial() };
    for (const [ability, { build }] of Object.entries(BODIES)) {
      const body = build(paint);
      body.stride?.(500, 600);
      const size = new THREE.Box3().setFromObject(body.object).getSize(new THREE.Vector3());
      expect(Math.max(size.x, size.y, size.z), ability).toBeGreaterThan(20);
      expect(Math.max(size.x, size.y, size.z), ability).toBeLessThan(250);
    }
  });
});
