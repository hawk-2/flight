import type { MapAsset } from '@roost/match/catalog';
import { toThree } from '@roost/match/coords';
import type { Terrain } from '@roost/match/types';
import { fromMinimap, toMinimap } from './projection';

/**
 * The maths behind the stand-in 3D map: floor heights from where players walked, and walls where
 * the minimap stops. No three.js here, so it can be tested on tiny masks.
 */

/** How far walls rise above the floor, in cm. The minimap doesn't say, and 4 m hides what a wall should. */
export const WALL_HEIGHT = 400;
/** Neighbouring cells closer in height than this, in cm, are joined by a slope. Above it, by a vertical face. */
const MAX_SLOPE_STEP = 80;
/** How far a simplified wall may stray from the minimap's edge, in pixels. One pixel is about 13 cm. */
const OUTLINE_TOLERANCE = 1;
/**
 * Raised ground smaller than this many cells is left out. It is the top of a box, which the
 * minimap gives no shape for, or a walkway over ground that players also fight on.
 */
const MIN_RAISED_CELLS = 16;
/** A single cell that stands this far above those around it, in cm, was a player on an object or in the air. */
const SPIKE = 50;
/** Outlines around fewer pixels than this are specks in the image. */
const MIN_OUTLINE_AREA = 12;

/** Which pixels of the minimap are playable. */
export interface Mask { width: number; height: number; inside: Uint8Array }
export type Pixel = [column: number, row: number];

/** Triangles ready for a three.js geometry, in scene coordinates. */
export interface Triangles { positions: Float32Array; normals: Float32Array; uvs: Float32Array; indices: Uint32Array }

/** Playable pixels, from RGBA image data: the minimap is transparent everywhere else. */
export function maskFromAlpha(rgba: ArrayLike<number>, width: number, height: number): Mask {
  const inside = new Uint8Array(width * height);
  for (let i = 0; i < inside.length; i++) inside[i] = rgba[i * 4 + 3] >= 128 ? 1 : 0;
  return { width, height, inside };
}

/**
 * Closed loops along the mask's edge, in pixel corners, with the playable side on the right
 * of the direction of travel (rows count downwards). Straight runs are one step.
 */
export function traceOutlines(mask: Mask): Pixel[][] {
  const { width, height, inside } = mask;
  const at = (c: number, r: number) => c >= 0 && r >= 0 && c < width && r < height && inside[r * width + c] === 1;
  // Directions: 0 right, 1 down, 2 left, 3 up. An edge runs from a corner in one of them.
  const steps: Pixel[] = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  /** Is there an edge from this corner in this direction, with playable ground on the right only? */
  const isEdge = (c: number, r: number, direction: number): boolean => {
    if (direction === 0) return at(c, r) && !at(c, r - 1);
    if (direction === 1) return at(c - 1, r) && !at(c, r);
    if (direction === 2) return at(c - 1, r - 1) && !at(c - 1, r);
    return at(c, r - 1) && !at(c - 1, r - 1);
  };
  const used = new Uint8Array((width + 1) * (height + 1)); // one bit per direction
  const loops: Pixel[][] = [];
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      // Every loop has a rightward edge, so starting from those finds them all.
      if (!inside[row * width + column] || !isEdge(column, row, 0) || used[row * (width + 1) + column] & 1) continue;
      const loop: Pixel[] = [];
      let [c, r, direction] = [column, row, 0];
      let previous = -1;
      while (!(used[r * (width + 1) + c] & (1 << direction))) {
        used[r * (width + 1) + c] |= 1 << direction;
        if (direction !== previous) loop.push([c, r]);
        previous = direction;
        c += steps[direction][0];
        r += steps[direction][1];
        // Right turns first, so playable pixels that only touch at a corner get separate loops.
        direction = [(direction + 1) % 4, direction, (direction + 3) % 4].find(d => isEdge(c, r, d))!;
      }
      loops.push(loop);
    }
  }
  return loops;
}

export function loopArea(loop: readonly Pixel[]): number {
  let twice = 0;
  loop.forEach(([c, r], i) => {
    const [nextC, nextR] = loop[(i + 1) % loop.length];
    twice += c * nextR - nextC * r;
  });
  return Math.abs(twice) / 2;
}

/** Drop corners that lie within `tolerance` pixels of the line without them (Douglas and Peucker). */
export function simplifyLoop(loop: readonly Pixel[], tolerance: number): Pixel[] {
  if (loop.length < 4) return [...loop];
  // A loop has no ends, so split it at the first corner and the one farthest from it.
  const distance = (p: Pixel) => Math.hypot(p[0] - loop[0][0], p[1] - loop[0][1]);
  const far = loop.reduce((best, p, i) => (distance(p) > distance(loop[best]) ? i : best), 0);
  const closed = [...loop, loop[0]];
  const keep = new Set([0, far]);
  const pending: [number, number][] = [[0, far], [far, loop.length]];
  while (pending.length) {
    const [from, to] = pending.pop()!;
    const [a, b] = [closed[from], closed[to]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    let worst = tolerance;
    let split = -1;
    for (let i = from + 1; i < to; i++) {
      const p = closed[i];
      const away = Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / length;
      if (away > worst) [worst, split] = [away, i];
    }
    if (split < 0) continue;
    keep.add(split);
    pending.push([from, split], [split, to]);
  }
  return loop.filter((_, i) => keep.has(i));
}

/** Floor heights on the terrain's grid, covering every cell the minimap has playable ground in. */
export interface Floor {
  cell: number; firstX: number; firstY: number; columns: number; rows: number;
  /** In cm, indexed by (y - firstY) * columns + (x - firstX). NaN where there is no floor. */
  z: Float32Array;
}

const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
const DIAGONALS = [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

/** Which terrain entries are ground: all of them except small patches and single cells that stand above what's around them. */
export function groundCells(terrain: Terrain): number[] {
  const key = (x: number, y: number) => `${x},${y}`;
  const byPlace = new Map(terrain.x.map((x, i) => [key(x, terrain.y[i]), i]));
  const near = (i: number, offsets: readonly (readonly number[])[]) => offsets
    .map(([dx, dy]) => byPlace.get(key(terrain.x[i] + dx, terrain.y[i] + dy)))
    .filter(next => next !== undefined);
  const seen = new Set<number>();
  const ground: number[] = [];
  for (let start = 0; start < terrain.x.length; start++) {
    if (seen.has(start)) continue;
    seen.add(start);
    const patch = [start];
    let rise = 0; // summed over the steps around the patch; positive when it stands above them
    for (const i of patch) { // grows while it is walked
      for (const next of near(i, SIDES)) {
        const step = terrain.z[i] - terrain.z[next];
        if (Math.abs(step) > MAX_SLOPE_STEP) rise += step;
        else if (!seen.has(next)) {
          seen.add(next);
          patch.push(next);
        }
      }
    }
    if (patch.length >= MIN_RAISED_CELLS || rise <= 0) ground.push(...patch);
  }
  const kept = new Set(ground);
  return ground.filter(i => {
    const around = near(i, [...SIDES, ...DIAGONALS]).filter(next => kept.has(next));
    const level = around.filter(next => terrain.z[next] >= terrain.z[i] - SPIKE);
    return level.length > 1 || around.length < 3; // at the end of a path there is little to compare with
  });
}

/** Terrain heights for every cell under the mask. Cells nobody walked through copy the nearest one along the floor. */
export function fillFloor(mask: Mask, asset: MapAsset, terrain: Terrain): Floor | null {
  const { cell } = terrain;
  // World x depends on the row only and y on the column only, so each is looked up once.
  const cellX = Array.from({ length: mask.height }, (_, r) => Math.floor(fromMinimap(asset, 0, (r + 0.5) / mask.height).x / cell));
  const cellY = Array.from({ length: mask.width }, (_, c) => Math.floor(fromMinimap(asset, (c + 0.5) / mask.width, 0).y / cell));
  const firstX = Math.min(...cellX);
  const firstY = Math.min(...cellY);
  const columns = Math.max(...cellX) - firstX + 1;
  const rows = Math.max(...cellY) - firstY + 1;
  const playable = new Uint8Array(columns * rows);
  for (let r = 0; r < mask.height; r++) {
    for (let c = 0; c < mask.width; c++) {
      if (mask.inside[r * mask.width + c]) playable[(cellY[c] - firstY) * columns + cellX[r] - firstX] = 1;
    }
  }

  const z = new Float32Array(columns * rows).fill(NaN);
  const known: number[] = [];
  groundCells(terrain).forEach(i => {
    const [column, row] = [terrain.x[i] - firstX, terrain.y[i] - firstY];
    if (column < 0 || row < 0 || column >= columns || row >= rows) return;
    const index = row * columns + column;
    z[index] = terrain.z[i];
    known.push(index);
  });
  if (!known.length) return null;

  // Spread over playable cells first, so a height doesn't cross a wall while there is a way round.
  // The second pass reaches ground that no walked cell connects to.
  const spread = (allowed: (index: number) => boolean) => {
    const queue = [...known];
    for (let head = 0; head < queue.length; head++) {
      const index = queue[head];
      const column = index % columns;
      for (const next of [column > 0 ? index - 1 : -1, column < columns - 1 ? index + 1 : -1, index - columns, index + columns]) {
        if (next < 0 || next >= z.length || !Number.isNaN(z[next]) || !allowed(next)) continue;
        z[next] = z[index];
        queue.push(next);
        known.push(next);
      }
    }
  };
  spread(index => playable[index] === 1);
  spread(() => true);
  for (let i = 0; i < z.length; i++) if (!playable[i]) z[i] = NaN;
  return { cell, firstX, firstY, columns, rows, z };
}

/** The floor's height in the cell at column `x` and row `y` of the world grid, or NaN. */
function cellHeight(floor: Floor, x: number, y: number): number {
  const [column, row] = [x - floor.firstX, y - floor.firstY];
  return column < 0 || row < 0 || column >= floor.columns || row >= floor.rows ? NaN : floor.z[row * floor.columns + column];
}

/** The floor's height under a world position, or NaN where there is no floor. */
export function floorHeight(floor: Floor, x: number, y: number): number {
  return cellHeight(floor, Math.floor(x / floor.cell), Math.floor(y / floor.cell));
}

/** Collects quads: world corners in order around the quad, either way round, and the side it faces. */
function quadBuilder(asset: MapAsset) {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  return {
    add(corners: [x: number, y: number, z: number][], normal: [x: number, y: number, z: number]) {
      const first = positions.length / 3;
      const n = toThree({ x: normal[0], y: normal[1], z: normal[2] });
      const scene = corners.map(([x, y, z]) => toThree({ x, y, z }));
      for (const [i, p] of scene.entries()) {
        const [x, y] = corners[i];
        const { u, v } = toMinimap(asset, x, y);
        positions.push(p.x, p.y, p.z);
        normals.push(n.x, n.y, n.z);
        uvs.push(u, v);
      }
      // Three.js lights a two-sided face from its winding, so that has to agree with the normal.
      const [d, e] = [[0, 2], [1, 3]].map(([from, to]) => ({ x: scene[to].x - scene[from].x, y: scene[to].y - scene[from].y, z: scene[to].z - scene[from].z }));
      const facing = (d.y * e.z - d.z * e.y) * n.x + (d.z * e.x - d.x * e.z) * n.y + (d.x * e.y - d.y * e.x) * n.z;
      const order = facing >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
      indices.push(...order.map(i => first + i));
    },
    build: (): Triangles => ({
      positions: new Float32Array(positions), normals: new Float32Array(normals),
      uvs: new Float32Array(uvs), indices: new Uint32Array(indices),
    }),
  };
}

/** Where a cell's corner sits: the mean of the cells around it, without those a step away. */
function cornerHeight(floor: Floor, x: number, y: number, dx: 0 | 1, dy: 0 | 1): number {
  const own = cellHeight(floor, x, y);
  let sum = 0;
  let count = 0;
  for (const nextX of [x, x + 2 * dx - 1]) {
    for (const nextY of [y, y + 2 * dy - 1]) {
      const z = cellHeight(floor, nextX, nextY);
      if (!(Math.abs(z - own) <= MAX_SLOPE_STEP)) continue; // also skips NaN
      sum += z;
      count++;
    }
  }
  return sum / count;
}

/** The floor: one quad per cell, sloped to meet its neighbours, with vertical faces at steps. */
export function buildFloor(floor: Floor, asset: MapAsset): Triangles {
  const quads = quadBuilder(asset);
  const { cell } = floor;
  for (let row = 0; row < floor.rows; row++) {
    for (let column = 0; column < floor.columns; column++) {
      if (Number.isNaN(floor.z[row * floor.columns + column])) continue;
      const [x, y] = [floor.firstX + column, floor.firstY + row];
      const corner = (dx: 0 | 1, dy: 0 | 1): [number, number, number] => [(x + dx) * cell, (y + dy) * cell, cornerHeight(floor, x, y, dx, dy)];
      quads.add([corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)], [0, 0, 1]);

      // Close the gap to the next cell along each axis, where the two don't meet.
      const step = (dx: 0 | 1, dy: 0 | 1) => {
        const other = cellHeight(floor, x + dx, y + dy);
        if (Number.isNaN(other)) return;
        const ends = [0, 1].map(along => {
          const here = dx ? corner(1, along as 0 | 1) : corner(along as 0 | 1, 1);
          const there = dx ? cornerHeight(floor, x + 1, y, 0, along as 0 | 1) : cornerHeight(floor, x, y + 1, along as 0 | 1, 0);
          return { here, there: [here[0], here[1], there] as [number, number, number] };
        });
        if (ends.every(end => Math.abs(end.here[2] - end.there[2]) < 1)) return;
        const facing = Math.sign(floor.z[row * floor.columns + column] - other) || 1; // towards the lower side
        quads.add([ends[0].here, ends[1].here, ends[1].there, ends[0].there], [dx * facing, dy * facing, 0]);
      };
      step(1, 0);
      step(0, 1);
    }
  }
  return quads.build();
}

/** The straight walls around the playable area, in pixels, with the playable side on the right. */
export function wallSegments(mask: Mask): [Pixel, Pixel][] {
  return traceOutlines(mask)
    .filter(loop => loopArea(loop) >= MIN_OUTLINE_AREA)
    .map(loop => simplifyLoop(loop, OUTLINE_TOLERANCE))
    .flatMap(loop => loop.map((from, i): [Pixel, Pixel] => [from, loop[(i + 1) % loop.length]]));
}

/**
 * One upright quad per wall, from the lowest floor beside it to WALL_HEIGHT above the highest, so
 * a wall along a ramp has a level top.
 */
export function buildWalls(segments: readonly [Pixel, Pixel][], mask: Mask, asset: MapAsset, floor: Floor): Triangles {
  const quads = quadBuilder(asset);
  const world = (c: number, r: number) => fromMinimap(asset, c / mask.width, r / mask.height);
  for (const [a, b] of segments) {
    const [dc, dr] = [b[0] - a[0], b[1] - a[1]];
    const length = Math.hypot(dc, dr);
    if (!length) continue;
    // Read the floor a little inside the wall: the edge itself can fall in the next cell.
    const inward: Pixel = [(-dr / length) * 2, (dc / length) * 2];
    let [low, high] = [Infinity, -Infinity];
    const samples = Math.ceil(length / 4);
    for (let i = 0; i <= samples; i++) {
      const p = world(a[0] + (dc * i) / samples + inward[0], a[1] + (dr * i) / samples + inward[1]);
      const z = floorHeight(floor, p.x, p.y);
      if (Number.isNaN(z)) continue;
      low = Math.min(low, z);
      high = Math.max(high, z);
    }
    if (low > high) continue;
    const [from, to] = [world(...a), world(...b)];
    const within = world(a[0] + inward[0], a[1] + inward[1]);
    const depth = Math.hypot(within.x - from.x, within.y - from.y);
    const top = high + WALL_HEIGHT;
    quads.add(
      [[from.x, from.y, low], [to.x, to.y, low], [to.x, to.y, top], [from.x, from.y, top]],
      [(within.x - from.x) / depth, (within.y - from.y) / depth, 0],
    );
  }
  return quads.build();
}
