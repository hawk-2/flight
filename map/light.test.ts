import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Probes } from './light';

/** Readings as a map file stores them: place in 2 cm steps, colour, and where the light comes from. */
function stored(readings: { at: [number, number, number]; color: number }[]) {
  const bytes = new Uint8Array(readings.length * 12);
  const view = new DataView(bytes.buffer);
  readings.forEach(({ at, color }, i) => {
    at.forEach((v, k) => view.setInt16(i * 12 + k * 2, v / PROBE_CM, true));
    bytes.fill(color, i * 12 + 6, i * 12 + 9);
    bytes.fill(128, i * 12 + 9, i * 12 + 12);
  });
  return { scale: 1, range: 1, probes: { count: readings.length, data: btoa(String.fromCharCode(...bytes)) } };
}
const PROBE_CM = 2;

describe('Probes', () => {
  const probes = new Probes(stored([{ at: [0, 0, 0], color: 255 }, { at: [100, 0, 0], color: 0 }, { at: [0, -400, 0], color: 0 }]) as never);

  it('mixes the readings around a place, and leaves out the floor below', () => {
    expect(probes.near(new THREE.Vector3(0, 0, 0))!.color.x).toBeGreaterThan(0.6);
    expect(probes.near(new THREE.Vector3(50, 0, 0))!.color.x).toBeCloseTo(0.5, 1);
  });

  it('knows nothing far from every reading', () => {
    expect(probes.near(new THREE.Vector3(5000, 0, 0))).toBeNull();
  });
});
