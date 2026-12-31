/**
 * Bullets in the 3D view. The replay records where every bullet left from and its exact direction,
 * so each is followed to the player it hit, else to the first wall: a glowing line from the barrel
 * and, on a wall, a mark that stays until the end of the duel.
 */
import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { toThree } from '@roost/match/coords';
import { duelColors, playerColor } from './inset';
import { sampleTrack } from '@roost/match/track';
import type { DuelClip, Hit, Shot, Vec3 } from '@roost/match/types';

/** How long a tracer takes to fade. */
export const TRACER_MS = 220;
/** How far a bullet flies when there is no wall to stop it, in cm. */
const RANGE = 6000;
/** Where the gun is, beside the eye, in cm, when there is no model to take it from. */
const GUN = { forward: 50, right: 14, down: 12 };
/** Recorded hits lie within a centimetre of their bullet's path. */
const ON_PATH = 5;
const HIT_WINDOW_MS = 300;
const HIT = 0xffd23f;
const MISS = 0xffffff;
/** Bullets to follow in one frame, besides the ones on screen. */
const PER_FRAME = 2;

const minus = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const along = (from: Vec3, d: Vec3, distance: number): Vec3 => ({ x: from.x + d.x * distance, y: from.y + d.y * distance, z: from.z + d.z * distance });
export function unit(v: Vec3): Vec3 {
  const size = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / size, y: v.y / size, z: v.z / size };
}

/** How far along its path a bullet hit someone, in cm. Null when it didn't. `d` is a unit vector. */
export function hitDistance(shot: Pick<Shot, 'eye' | 'player_id' | 't_ms'>, d: Vec3, hits: readonly Hit[]): number | null {
  const reached = hits.flatMap(({ attacker_id, t_ms, impact }) => {
    if (!impact || attacker_id !== shot.player_id || t_ms < shot.t_ms || t_ms > shot.t_ms + HIT_WINDOW_MS) return [];
    const to = minus(impact, shot.eye);
    const distance = dot(to, d);
    return distance > 0 && Math.hypot(...Object.values(minus(to, along({ x: 0, y: 0, z: 0 }, d, distance)))) < ON_PATH ? [distance] : [];
  });
  return reached.length ? Math.min(...reached) : null;
}

/** Beside the eye, right of and below it. A line from the eye itself would be a dot to the one who fired. */
export function besideEye(eye: Vec3, d: Vec3): Vec3 {
  const flat = Math.hypot(d.x, d.y) || 1;
  return {
    x: eye.x + d.x * GUN.forward - (d.y / flat) * GUN.right,
    y: eye.y + d.y * GUN.forward + (d.x / flat) * GUN.right,
    z: eye.z + d.z * GUN.forward - GUN.down,
  };
}

/** The first wall a ray meets, in scene coordinates. */
export interface Wall { distance: number; normal: THREE.Vector3 }
export type FindWall = (from: THREE.Vector3, direction: THREE.Vector3) => Wall | null;

/** Triangles that share one box, so a ray can pass over them together. Neighbours in a file are mostly neighbours on the map. */
const BLOCK = 64;
const blocks = new WeakMap<THREE.BufferGeometry, Float32Array>();

/** The corner of a triangle, as an index into the positions. */
const cornerOf = (geometry: THREE.BufferGeometry, i: number) => geometry.index?.getX(i) ?? i;

/** The box around each block of triangles: least x, y, z, then most. */
function blocksOf(geometry: THREE.BufferGeometry): Float32Array {
  const known = blocks.get(geometry);
  if (known) return known;
  const position = geometry.getAttribute('position');
  const corners = geometry.index?.count ?? position.count;
  const boxes = new Float32Array(Math.ceil(corners / 3 / BLOCK) * 6);
  for (let i = 0; i < boxes.length; i++) boxes[i] = i % 6 < 3 ? Infinity : -Infinity;
  for (let i = 0; i < corners; i++) {
    const at = cornerOf(geometry, i);
    const box = Math.floor(i / 3 / BLOCK) * 6;
    for (let axis = 0; axis < 3; axis++) {
      const value = position.getComponent(at, axis);
      if (value < boxes[box + axis]) boxes[box + axis] = value;
      if (value > boxes[box + 3 + axis]) boxes[box + 3 + axis] = value;
    }
  }
  blocks.set(geometry, boxes);
  return boxes;
}

/** Looks for walls in a map's mesh. Glass and other see-through surfaces don't count. */
export function wallsOf(map: THREE.Object3D): FindWall {
  map.updateMatrixWorld(true);
  const solid: { geometry: THREE.BufferGeometry; place: THREE.Matrix4; back: THREE.Matrix4; oneSided: boolean }[] = [];
  map.traverse(part => {
    if (!(part instanceof THREE.Mesh)) return;
    const materials: THREE.Material[] = [part.material].flat();
    if (materials.every(m => m.transparent)) return;
    const oneSided = materials.every(m => m.side === THREE.FrontSide);
    // Props that repeat, such as crates, are one mesh in many places.
    const copies = part instanceof THREE.InstancedMesh ? part.count : 1;
    for (let i = 0; i < copies; i++) {
      const place = new THREE.Matrix4();
      if (part instanceof THREE.InstancedMesh) part.getMatrixAt(i, place);
      place.premultiply(part.matrixWorld);
      solid.push({ geometry: part.geometry, place, back: place.clone().invert(), oneSided });
    }
  });
  const world = new THREE.Ray();
  const ray = new THREE.Ray();
  const box = new THREE.Box3();
  const [a, b, c, at, spare] = Array.from({ length: 5 }, () => new THREE.Vector3());
  return (from, direction) => {
    world.set(from, direction);
    let first: Wall | null = null;
    for (const { geometry, place, back, oneSided } of solid) {
      const position = geometry.getAttribute('position');
      const corners = geometry.index?.count ?? position.count;
      const boxes = blocksOf(geometry);
      ray.copy(world).applyMatrix4(back);
      for (let block = 0; block * 6 < boxes.length; block++) {
        box.min.fromArray(boxes, block * 6);
        box.max.fromArray(boxes, block * 6 + 3);
        if (!ray.intersectBox(box, spare)) continue;
        for (let i = block * BLOCK * 3; i < Math.min(corners, (block + 1) * BLOCK * 3); i += 3) {
          a.fromBufferAttribute(position, cornerOf(geometry, i));
          b.fromBufferAttribute(position, cornerOf(geometry, i + 1));
          c.fromBufferAttribute(position, cornerOf(geometry, i + 2));
          if (!ray.intersectTriangle(a, b, c, oneSided, at)) continue;
          const distance = at.applyMatrix4(place).distanceTo(from);
          if (first && distance >= first.distance) continue;
          const normal = THREE.Triangle.getNormal(a, b, c, new THREE.Vector3()).transformDirection(place);
          first = { distance, normal: normal.dot(direction) > 0 ? normal.negate() : normal };
        }
      }
    }
    return first;
  };
}

/** Where a tracer leaves from, in scene coordinates. Null uses a place beside the eye. */
export type Muzzle = (shot: Shot) => THREE.Vector3 | null;
export interface Tracers {
  /** Follow bullets through this map from now on. */
  setWalls(find: FindWall): void;
  update(time: number, width: number, height: number, muzzle: Muzzle): void;
  dispose(): void;
}

const vector = (v: Vec3) => new THREE.Vector3(v.x, v.y, v.z);

interface Bullet {
  shot: Shot; mine: boolean; color: number; eye: THREE.Vector3; direction: THREE.Vector3;
  /** How far it flew when it hit someone. */
  hit: number | null;
  /** How far it's drawn without a wall. */
  range: number;
  wall: Wall | null; followed: boolean;
  geometry: LineGeometry; layers: { line: Line2; material: LineMaterial; strength: number }[];
}

export function mountTracers(parent: THREE.Object3D, clip: DuelClip): Tracers {
  const theirs = new THREE.Color(duelColors(clip)[1]).getHex();
  const teams = new Map(clip.others?.map(({ player }) => [player.player_id, new THREE.Color(playerColor(player.team)).getHex()]));
  const aside = new Set(clip.other_shots);
  const bullets = [...clip.shots, ...aside].sort((a, b) => a.t_ms - b.t_ms).flatMap(shot => {
    const mine = shot.player_id === clip.subject_id;
    // Without walls the player's own misses end beside the opponent, which shows by how much they missed.
    const there = mine && !aside.has(shot) ? sampleTrack(clip.tracks[clip.opponent_id], shot.t_ms)?.position : null;
    const range = there ? Math.max(100, Math.hypot(there.x - shot.eye.x, there.y - shot.eye.y, there.z - shot.eye.z)) : RANGE;
    const color = !mine ? teams.get(shot.player_id) ?? theirs : shot.hit === false ? MISS : HIT;
    const many = shot.directions.length > 1;
    return shot.directions.map((towards): Bullet => {
      const d = unit(towards);
      const geometry = new LineGeometry();
      const layers = [[many ? 6 : 12, 0.35, color], [many ? 2 : 3.5, 1, mine ? color : 0xffffff]].map(([linewidth, strength, tint]) => {
        const material = new LineMaterial({ color: tint, linewidth, transparent: true, depthWrite: false, fog: false });
        // Nothing stands before the end of the player's own, but a wall right beside them would cut into the start.
        material.depthTest = !mine;
        const line = new Line2(geometry, material);
        line.visible = false;
        line.frustumCulled = false; // its ends move
        parent.add(line);
        return { line, material, strength };
      });
      return { shot, mine, color, eye: vector(toThree(shot.eye)), direction: vector(toThree(d)), hit: hitDistance(shot, d, clip.hits), range, wall: null, followed: false, geometry, layers };
    });
  });

  // Marks on walls: a dark hole in a ring of the shooter's colour. In order of time, so showing the first few is enough.
  const holeShape = new THREE.CircleGeometry(1, 16);
  const ringShape = new THREE.RingGeometry(1, 1.6, 20);
  const holePaint = new THREE.MeshBasicMaterial({ color: 0x0b1014, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const ringPaint = new THREE.MeshBasicMaterial({ polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const marks = [new THREE.InstancedMesh(holeShape, holePaint, bullets.length), new THREE.InstancedMesh(ringShape, ringPaint, bullets.length)];
  const nowhere = new THREE.Matrix4().makeScale(0, 0, 0);
  for (const mark of marks) {
    mark.frustumCulled = false;
    mark.count = 0;
    bullets.forEach((_, i) => mark.setMatrixAt(i, nowhere));
    parent.add(mark);
  }
  bullets.forEach((bullet, i) => marks[1].setColorAt(i, new THREE.Color(bullet.color)));

  let find: FindWall | null = null;
  const outwards = new THREE.Vector3(0, 0, 1);

  function follow(bullet: Bullet, i: number): void {
    bullet.followed = true;
    bullet.wall = find!(bullet.eye, bullet.direction);
    const { wall } = bullet;
    const through = wall && (bullet.hit === null || wall.distance < bullet.hit);
    const place = through
      ? new THREE.Matrix4().compose(
        bullet.eye.clone().addScaledVector(bullet.direction, wall.distance).addScaledVector(wall.normal, 0.4),
        new THREE.Quaternion().setFromUnitVectors(outwards, wall.normal),
        // A little larger far away, or nobody would see them.
        new THREE.Vector3().setScalar(Math.max(2.5, wall.distance * 0.002)))
      : nowhere;
    for (const mark of marks) {
      mark.setMatrixAt(i, place);
      mark.instanceMatrix.needsUpdate = true;
    }
  }

  return {
    setWalls(walls) {
      find = walls;
      for (const bullet of bullets) bullet.followed = false;
    },
    update(time, width, height, muzzle) {
      let spare = PER_FRAME;
      bullets.forEach((bullet, i) => {
        const { shot, layers, geometry, eye, direction } = bullet;
        const age = (time - shot.t_ms) / TRACER_MS;
        const flying = age >= 0 && age < 1;
        if (find && !bullet.followed && (flying || spare-- > 0)) follow(bullet, i);
        for (const { line } of layers) line.visible = flying;
        if (!flying) return;
        const end = eye.clone().addScaledVector(direction, bullet.hit ?? bullet.wall?.distance ?? (find ? RANGE : bullet.range));
        const start = muzzle(shot) ?? vector(toThree(besideEye(shot.eye, unit(shot.directions[0]))));
        // The line is whole when the shot goes off, then its tail follows the bullet.
        start.lerp(end, Math.max(0, (age - 0.25) / 0.75) ** 2 * 0.9);
        geometry.setPositions([...start.toArray(), ...end.toArray()]);
        for (const { material, strength } of layers) {
          material.opacity = strength * (1 - age) ** 0.7;
          material.resolution.set(width, height);
        }
      });
      const gone = bullets.findIndex(bullet => bullet.shot.t_ms > time);
      for (const mark of marks) mark.count = gone < 0 ? bullets.length : gone;
    },
    dispose() {
      for (const { geometry, layers } of bullets) {
        geometry.dispose();
        for (const { material } of layers) material.dispose();
      }
      for (const thing of [holeShape, ringShape, holePaint, ringPaint, ...marks]) thing.dispose();
    },
  };
}
