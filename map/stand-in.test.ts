import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { MapAsset } from '@roost/match/catalog';
import { toThree } from '@roost/match/coords';
import type { Terrain } from '@roost/match/types';
import { fromMinimap, toMinimap } from './projection';
import {
  buildFloor, buildWalls, fillFloor, floorHeight, groundCells, loopArea, maskFromAlpha, simplifyLoop, traceOutlines, wallSegments,
  WALL_HEIGHT, type Mask, type Pixel, type Triangles,
} from './stand-in';

/** `#` is playable. */
function mask(...rows: string[]): Mask {
  return { width: rows[0].length, height: rows.length, inside: Uint8Array.from(rows.join(''), c => (c === '#' ? 1 : 0)) };
}

/** A minimap of `size` pixels, 50 cm each, with Haven's axes: up is +X and right is +Y. World (0, 0) is the bottom left corner. */
const asset = (size: number): MapAsset => ({
  name: 'Test', minimap: '', xMultiplier: 1 / (50 * size), yMultiplier: -1 / (50 * size), xScalarToAdd: 0, yScalarToAdd: 1,
});

/** Cells of 100 cm, so two pixels each. */
const terrain = (...cells: [x: number, y: number, z: number][]): Terrain => ({
  schema: 'vra.terrain', version: 1, cell: 100, x: cells.map(c => c[0]), y: cells.map(c => c[1]), z: cells.map(c => c[2]),
});

const filled = (size: number) => mask(...Array<string>(size).fill('#'.repeat(size)));

function vertices({ positions }: Triangles): { x: number; y: number; z: number }[] {
  return Array.from({ length: positions.length / 3 }, (_, i) => ({ x: positions[i * 3], y: positions[i * 3 + 1], z: positions[i * 3 + 2] }));
}

/** For each triangle, how far the normal its winding gives agrees with the stored one: 1 is the same way. */
function windingAgreement({ positions, normals, indices }: Triangles): number[] {
  const corner = (i: number) => new THREE.Vector3().fromArray(positions, indices[i] * 3);
  return Array.from({ length: indices.length / 3 }, (_, t) => {
    const normal = new THREE.Triangle(corner(t * 3), corner(t * 3 + 1), corner(t * 3 + 2)).getNormal(new THREE.Vector3());
    return normal.dot(new THREE.Vector3().fromArray(normals, indices[t * 3] * 3));
  });
}

describe('mask', () => {
  it('is playable where the image is mostly opaque', () => {
    expect([...maskFromAlpha([0, 0, 0, 255, 9, 9, 9, 0, 0, 0, 0, 128, 0, 0, 0, 127], 2, 2).inside]).toEqual([1, 0, 1, 0]);
  });
});

describe('outlines', () => {
  it('goes round a block with the playable side on the right', () => {
    expect(traceOutlines(mask('....', '.##.', '.##.', '....'))).toEqual([[[1, 1], [3, 1], [3, 3], [1, 3]]]);
  });

  it('traces the image border and the hole in a ring', () => {
    const loops = traceOutlines(mask('###', '#.#', '###'));
    expect(loops.map(loopArea).sort()).toEqual([1, 9]);
  });

  it('separates pixels that only touch at a corner', () => {
    expect(traceOutlines(mask('#.', '.#')).map(loopArea)).toEqual([1, 1]);
  });

  it('turns a staircase into one diagonal and keeps real corners', () => {
    const stairs: Pixel[] = [[0, 0], [6, 0], [6, 1], [5, 1], [5, 2], [4, 2], [4, 3], [3, 3], [3, 4], [2, 4], [2, 5], [1, 5], [1, 6], [0, 6]];
    const simple = simplifyLoop(stairs, 1);
    expect(simple.length).toBeLessThanOrEqual(5);
    expect(simple).toContainEqual([0, 0]);
    expect(Math.abs(loopArea(simple) - loopArea(stairs))).toBeLessThan(4);
    expect(simplifyLoop([[0, 0], [9, 0], [9, 9], [0, 9]], 1)).toHaveLength(4);
  });

  it('ignores specks', () => {
    const rows = Array.from({ length: 8 }, (_, r) => (r < 5 ? '#####...' : r === 7 ? '.......#' : '........'));
    expect(wallSegments(mask(...rows))).toHaveLength(4);
  });
});

describe('floor heights', () => {
  it('puts a cell where the minimap shows it', () => {
    // Playable only in the top right: high X, high Y.
    const floor = fillFloor(mask('..##', '..##', '....', '....'), asset(4), terrain([1, 1, 250]))!;
    expect(floorHeight(floor, 150, 150)).toBe(250);
    expect(floorHeight(floor, 50, 150)).toBeNaN();
    expect(floorHeight(floor, 150, 50)).toBeNaN();
  });

  it('fills gaps along the floor before it crosses a wall', () => {
    // Two corridors along Y, split by a wall one cell wide. The far end of the top one is nearer to the bottom one.
    const floor = fillFloor(mask('########', '########', '........', '........', '########', '########', '........', '........'), asset(8), terrain([3, 0, 500], [1, 3, 100]))!;
    expect(floorHeight(floor, 350, 350)).toBe(500);
    expect(floorHeight(floor, 150, 50)).toBe(100);
  });

  it('reaches ground that no walked cell connects to', () => {
    const floor = fillFloor(mask('##....##', '##....##', ...Array<string>(6).fill('........')), asset(8), terrain([3, 0, 70]))!;
    expect(floorHeight(floor, 350, 350)).toBe(70);
  });

  it('is null without a single usable height', () => {
    expect(fillFloor(filled(4), asset(4), terrain())).toBeNull();
    expect(fillFloor(filled(4), asset(4), terrain([90, 90, 0]))).toBeNull();
  });

  it('leaves out small raised patches and keeps low and large ones', () => {
    const row = (y: number, z: number, count: number) => Array.from({ length: count }, (_, x): [number, number, number] => [x, y, z]);
    const heights = (t: Terrain) => new Set(groundCells(t).map(i => t.z[i]));
    expect(heights(terrain(...row(0, 0, 20), ...row(1, 150, 4)))).toEqual(new Set([0]));
    expect(heights(terrain(...row(0, 0, 20), ...row(1, 150, 20)))).toEqual(new Set([0, 150]));
    expect(heights(terrain(...row(0, 0, 20), ...row(1, -150, 4)))).toEqual(new Set([0, -150]));
  });

  it('leaves out a single cell that sticks up, even when a half-height neighbour leads to it', () => {
    const flat = Array.from({ length: 25 }, (_, i): [number, number, number] => [i % 5, Math.floor(i / 5), 0]);
    flat[12][2] = 120;
    flat[13][2] = 45;
    expect(groundCells(terrain(...flat))).toEqual(expect.not.arrayContaining([12]));
    expect(groundCells(terrain(...flat))).toHaveLength(24);
  });
});

describe('triangles', () => {
  it('lays the floor at the terrain height, textured with the minimap at the same place', () => {
    const map = asset(4);
    const built = buildFloor(fillFloor(filled(4), map, terrain([0, 0, 30]))!, map);
    expect(built.indices).toHaveLength(4 * 6);
    vertices(built).forEach((p, i) => {
      expect(p.y).toBe(30);
      // Scene x is world X and scene z is world Y.
      const { u, v } = toMinimap(map, p.x, p.z);
      expect(built.uvs[i * 2]).toBeCloseTo(u);
      expect(built.uvs[i * 2 + 1]).toBeCloseTo(v);
    });
  });

  it('slopes over small steps and puts a face on tall ones', () => {
    const pair = (z: number) => {
      const map = asset(4);
      return buildFloor(fillFloor(mask('##..', '##..', '##..', '##..'), map, terrain([0, 0, 0], [1, 0, z]))!, map);
    };
    const slope = pair(40);
    expect(slope.indices).toHaveLength(2 * 6);
    expect(vertices(slope).filter(p => p.x === 100).map(p => p.y)).toEqual([20, 20, 20, 20]);

    const floor = { cell: 100, firstX: 0, firstY: 0, columns: 2, rows: 1, z: Float32Array.of(0, 300) };
    const cliff = buildFloor(floor, asset(4));
    expect(cliff.indices).toHaveLength(3 * 6);
    const upright = Array.from({ length: cliff.normals.length / 3 }, (_, i) => cliff.normals[i * 3]).filter(x => x !== 0);
    expect(upright).toEqual([-1, -1, -1, -1]); // faces the low side
  });

  it('stands walls on the minimap edge, facing the playable side', () => {
    const map = asset(8);
    const shape = mask('........', '.######.', '.######.', '.######.', '.######.', '.######.', '.######.', '........');
    const built = buildWalls(wallSegments(shape), shape, map, fillFloor(shape, map, terrain([2, 2, 100]))!);
    const corners = vertices(built);
    expect(corners).toHaveLength(16);
    const centre = toThree({ x: 200, y: 200, z: 0 });
    corners.forEach((p, i) => {
      expect([50, 350]).toContain(p.x);
      expect([50, 350]).toContain(p.z);
      expect([100, 100 + WALL_HEIGHT]).toContain(p.y);
      const inward = (centre.x - p.x) * built.normals[i * 3] + (centre.z - p.z) * built.normals[i * 3 + 2];
      expect(inward).toBeCloseTo(150);
    });
  });

  it('winds every triangle to match its normal, so nothing is lit from behind', () => {
    const map = asset(8);
    const shape = filled(8);
    const floor = fillFloor(shape, map, terrain([0, 0, 0], [1, 0, 0], [2, 0, 300], [3, 0, 300]))!;
    for (const built of [buildFloor(floor, map), buildWalls(wallSegments(shape), shape, map, floor)]) {
      for (const agreement of windingAgreement(built)) expect(agreement).toBeCloseTo(1);
    }
  });

  it("keeps Haven's axes: the minimap's top right is high X and high Y", () => {
    const map = asset(8);
    const shape = mask('....####', '....####', '....####', '....####', ...Array<string>(4).fill('........'));
    const built = buildWalls(wallSegments(shape), shape, map, fillFloor(shape, map, terrain([3, 3, 0]))!);
    const expected = fromMinimap(map, 0.5, 0.5);
    for (const p of vertices(built)) {
      expect(p.x).toBeGreaterThanOrEqual(expected.x);
      expect(p.z).toBeGreaterThanOrEqual(expected.y);
    }
  });
});
