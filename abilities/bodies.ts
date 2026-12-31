import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { placed, type Look } from './looks';

/**
 * The creatures and machines abilities send out, built from rounded parts to look like the game's.
 * Its models aren't available. Local axes: +x forward, +y up, +z right, in cm, with the origin at the recorded position.
 */
export interface Body {
  object: THREE.Object3D;
  /** Where the icon floats, in cm above the recorded position. */
  top: number;
  /** Moves legs, wheels and rotors, given the speed in cm/s. */
  stride?(time: number, speed: number): void;
}

type Point = readonly [x: number, y: number, z: number];

/** A ball stretched to `radii`, turned about z by `tilt`. */
function blob([x, y, z]: Point, [rx, ry, rz]: Point, tilt = 0): THREE.BufferGeometry {
  return new THREE.SphereGeometry(1, 20, 14).scale(rx, ry, rz).rotateZ(tilt).translate(x, y, z);
}

/** A rounded limb from one point to another. */
function limb(from: Point, to: Point, thick: number, thin = thick): THREE.BufferGeometry {
  const [a, b] = [new THREE.Vector3(...from), new THREE.Vector3(...to)];
  const line = b.clone().sub(a);
  const tube = new THREE.CylinderGeometry(thin, thick, line.length(), 12, 1, true)
    .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), line.normalize()))
    .translate(...a.clone().add(b).multiplyScalar(0.5).toArray());
  return mergeGeometries([tube, blob(from, [thick, thick, thick]), blob(to, [thin, thin, thin])]);
}

function cone([x, y, z]: Point, radius: number, height: number, tilt = 0): THREE.BufferGeometry {
  return new THREE.ConeGeometry(radius, height, 10).rotateZ(tilt).translate(x, y, z);
}

function box([x, y, z]: Point, [length, height, width]: Point): THREE.BufferGeometry {
  return new THREE.BoxGeometry(length, height, width).translate(x, y, z);
}

function mesh(parts: THREE.BufferGeometry[], material: THREE.Material): THREE.Mesh {
  const whole = mergeGeometries(parts);
  return new THREE.Mesh(placed(whole, (i, p) => [(p.getX(i) + p.getZ(i) * 0.5) / 25, p.getY(i) / 25]), material);
}

export interface Paint {
  /** The body, in the ability's own look. */
  skin: THREE.Material;
  /** Eyes and lights. */
  light: THREE.Material;
  /** Metal and rubber. */
  metal: THREE.Material;
}

interface Build { size: number; drop: number; ears: 'long' | 'short' | 'none'; tail: number; bulk?: number }

/** An animal on four legs, its feet `drop` cm under the recorded position. */
function beast({ size, drop, ears, tail, bulk = 1 }: Build): (paint: Paint) => Body {
  return ({ skin, light }) => {
    const object = new THREE.Group();
    const hip = 40;
    const parts = [
      blob([20, hip + 8, 0], [25, 16 * bulk, 13 * bulk], 0.12), blob([-6, hip + 8, 0], [26, 12.5 * bulk, 11 * bulk]), blob([-28, hip + 8, 0], [17, 14 * bulk, 12 * bulk]),
      limb([30, hip + 12, 0], [48, hip + 27, 0], 11 * bulk, 8.5 * bulk), blob([53, hip + 29, 0], [13, 10, 9.5]),
      limb([60, hip + 27, 0], [73, hip + 23, 0], 6.5, 4.2), limb([57, hip + 20, 0], [69, hip + 17, 0], 4, 2.6),
      limb([-40, hip + 13, 0], [-40 - tail * 0.6, hip + 20, 0], 5, 3.4), limb([-40 - tail * 0.6, hip + 20, 0], [-40 - tail, hip + 10, 0], 3.4, 1),
    ];
    if (ears !== 'none') for (const side of [-1, 1]) parts.push(cone([47, hip + (ears === 'long' ? 44 : 41), side * 6.5], 4.5, ears === 'long' ? 18 : 10, 0.25));
    object.add(mesh(parts, skin), mesh([-1, 1].map(side => blob([62, hip + 32, side * 5.5], [2.2, 1.7, 1.8])), light));
    const legs = [[24, 1], [24, -1], [-28, 1], [-28, -1]].map(([x, side], i) => {
      const leg = new THREE.Group();
      leg.position.set(x, hip + 2, side * 8 * bulk);
      const back = i > 1;
      const knee: Point = back ? [6, -17, 0] : [-3, -18, 0];
      const heel: Point = back ? [-6, -31, 0] : [0, -34, 0];
      leg.add(mesh([limb([0, 0, 0], knee, back ? 9 : 7.5, 5), limb(knee, heel, 4.6, 3.2), limb(heel, [back ? 1 : 3, -38.5, 0], 3.2, 3.4)], skin));
      object.add(leg);
      return leg;
    });
    const whole = new THREE.Group();
    object.position.y = -drop;
    object.scale.setScalar(size);
    whole.add(object);
    return {
      object: whole, top: size * 110 - drop,
      // Driven by the replay's time, so slow motion slows the legs too.
      stride: (time, speed) => {
        const reach = Math.min(0.7, speed / 750);
        legs.forEach((leg, i) => { leg.rotation.z = Math.sin(time / 60 + (i === 0 || i === 3 ? 0 : Math.PI)) * reach; });
        object.position.y = -drop + Math.abs(Math.sin(time / 60)) * reach * 7 * size;
      },
    };
  };
}

function flyer(rotors: readonly Point[], body: (paint: Paint) => THREE.Object3D[]): (paint: Paint) => Body {
  return paint => {
    const object = new THREE.Group();
    object.add(...body(paint));
    const blades = rotors.map(([x, y, z]) => {
      const blade = mesh([box([0, 0, 0], [24, 0.8, 2.6]), box([0, 0, 0], [2.6, 0.8, 24])], paint.metal);
      blade.position.set(x, y, z);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(13.5, 1.3, 8, 28).rotateX(Math.PI / 2).translate(x, y, z), paint.metal);
      object.add(blade, ring);
      return blade;
    });
    return { object, top: 45, stride: time => { for (const blade of blades) blade.rotation.y = time / 18; } };
  };
}

const owl = flyer([[2, 5, 27], [2, 5, -27]], ({ skin, light, metal }) => [
  mesh([blob([0, 0, 0], [20, 9, 12]), blob([-20, 1, 0], [12, 5, 6]), limb([0, 3, 10], [2, 5, 20], 2.5), limb([0, 3, -10], [2, 5, -20], 2.5)], skin),
  mesh([limb([12, -7, 5], [22, -7, 5], 1.6), limb([12, -7, -5], [22, -7, -5], 1.6)], metal), mesh([blob([18, 1, 0], [4, 4, 4])], light),
]);

const crawler = ({ skin, light, metal }: Paint): Body => {
  const object = new THREE.Group();
  object.add(mesh([blob([0, 0, 0], [21, 8, 14]), blob([15, 2, 0], [9, 7, 9])], skin), mesh([blob([22, 3, 4], [2.4, 2.4, 2.4]), blob([22, 3, -4], [2.4, 2.4, 2.4])], light));
  const legs = [[12, 1], [12, -1], [-12, 1], [-12, -1]].map(([x, side]) => {
    const leg = mesh([limb([0, 0, 0], [x * 0.5, 9, side * 14], 2.6, 2), limb([x * 0.5, 9, side * 14], [x * 0.9, -14, side * 21], 2, 1.2)], metal);
    leg.position.set(x, 0, side * 9);
    object.add(leg);
    return leg;
  });
  return { object, top: 45, stride: (time, speed) => legs.forEach((leg, i) => { leg.rotation.y = Math.sin(time / 50 + i * 1.7) * Math.min(0.35, speed / 900); }) };
};

/** Raze's bot: a body slung between two wheels, with two pointed ears. */
const roller = (drop: number) => ({ skin, light, metal }: Paint): Body => {
  const object = new THREE.Group();
  const floor = -drop;
  object.add(
    mesh([blob([4, floor + 26, 0], [21, 13, 13]), limb([0, floor + 17, -20], [0, floor + 17, 20], 4), cone([-4, floor + 44, 7], 4.5, 14, 0.25), cone([-4, floor + 44, -7], 4.5, 14, 0.25)], skin),
    mesh([blob([22, floor + 30, 6], [3, 3.5, 3.5]), blob([22, floor + 30, -6], [3, 3.5, 3.5])], light),
  );
  const wheels = [22, -22].map(z => {
    const wheel = mesh([new THREE.TorusGeometry(13, 5, 10, 28), ...[0, 1, 2].map(i => box([0, 0, 0], [22, 3.5, 5]).rotateZ((i * Math.PI) / 3))], metal);
    wheel.position.set(0, floor + 18, z);
    object.add(wheel);
    return wheel;
  });
  return { object, top: floor + 75, stride: (time, speed) => { for (const wheel of wheels) wheel.rotation.z = speed > 20 ? -time / 45 : 0; } };
};

/** Gekko's small creatures: a big round head on short legs. */
const critter = (size: number, drop: number) => ({ skin, light }: Paint): Body => {
  const object = new THREE.Group();
  object.scale.setScalar(size);
  object.position.y = -drop;
  const whole = new THREE.Group();
  whole.add(object);
  object.add(
    mesh([blob([0, 34, 0], [20, 18, 19]), blob([-3, 18, 0], [13, 12, 12]), blob([-6, 50, 12], [7, 11, 4], 0.4), blob([-6, 50, -12], [7, 11, 4], 0.4), limb([4, 20, 13], [14, 22, 17], 3.5, 2.6), limb([4, 20, -13], [14, 22, -17], 3.5, 2.6)], skin),
    mesh([blob([16, 38, 7.5], [4, 5.5, 4.5]), blob([16, 38, -7.5], [4, 5.5, 4.5])], light),
  );
  const legs = [7, -7].map(z => {
    const leg = mesh([limb([0, 0, 0], [1, -9, 0], 5, 4), blob([4, -10, 0], [7, 3, 4.5])], skin);
    leg.position.set(-2, 13, z);
    object.add(leg);
    return leg;
  });
  return { object: whole, top: 80 * size - drop, stride: (time, speed) => legs.forEach((leg, i) => { leg.rotation.z = Math.sin(time / 55 + i * Math.PI) * Math.min(0.9, speed / 500); }) };
};

/** Yoru's gate: a broken ring of light rolling along. */
const rift = ({ skin, light }: Paint): Body => {
  const object = new THREE.Group();
  const ring = mesh([0, 1, 2].map(i => new THREE.TorusGeometry(17, 2.6, 8, 16, 1.7).rotateZ((i * Math.PI * 2) / 3)), skin);
  object.add(ring, mesh([blob([0, 0, 0], [7, 7, 7])], light));
  return { object, top: 45, stride: time => { ring.rotation.z = -time / 160; } };
};

/** How a body is painted, and how it is built. How far a recorded position is above the floor was read off real matches. */
export const BODIES: Record<string, { look: Look; light: string; build: (paint: Paint) => Body }> = {
  Trailblazer: { look: creature('#1c5b3a', '#3fbf78', '#d8ffd0', '#a8ffc4'), light: '#f6ffb8', build: beast({ size: 1.05, drop: 50, ears: 'short', tail: 46 }) },
  Seekers: { look: creature('#1c5b3a', '#3fbf78', '#d8ffd0', '#a8ffc4'), light: '#f6ffb8', build: critter(0.75, 80) },
  Prowler: { look: creature('#0a0912', '#2a2046', '#8f6ae0', '#7a5ae0'), light: '#d6b8ff', build: beast({ size: 1, drop: 50, ears: 'long', tail: 58, bulk: 0.85 }) },
  Wingman: { look: creature('#8a9a10', '#d6e82c', '#fdffb0', '#f4ff8a'), light: '#20301c', build: critter(0.85, 50) },
  Thrash: { look: creature('#1a5a6a', '#38c0c8', '#d0fff4', '#8affee'), light: '#ffe04a', build: beast({ size: 1.15, drop: 60, ears: 'none', tail: 62, bulk: 1.35 }) },
  'Owl Drone': { look: creature('#24405c', '#4f86b4', '#d8efff', '#9fd4ff'), light: '#7fe0ff', build: owl },
  'Stealth Drone': { look: creature('#5a3a18', '#c07a34', '#ffe0b0', '#ffc070'), light: '#ff8a3c', build: crawler },
  'Boom Bot': { look: creature('#8a3a08', '#f08a1c', '#fff0b0', '#ffc060'), light: '#fff4c0', build: roller(50) },
  GATECRASH: { look: creature('#1c2a9c', '#4a6aff', '#d8e4ff', '#9ab4ff'), light: '#e8f0ff', build: rift },
};

function creature(deep: string, mid: string, bright: string, rim: string): Look {
  return { deep, mid, bright, rim, rimStrength: 0.55, bend: 0.08, mix: [0.45, 0.5, 0.1], layers: [['water', 0.3, 0.3, 0, 0], ['clouds', 0.35, 0.35, 0, 0]] };
}

/** Skye's bird, wings spread. */
export function bird(skin: THREE.Material, light: THREE.Material): Body {
  const object = new THREE.Group();
  object.add(mesh([blob([0, 0, 0], [17, 5.5, 5.5]), blob([16, 3, 0], [6.5, 5.5, 5]), cone([25, 2, 0], 2.4, 9, -Math.PI / 2), blob([-20, 0, 0], [11, 1.4, 6.5])], skin), mesh([blob([19, 5, 3.6], [1.2, 1.2, 1.2]), blob([19, 5, -3.6], [1.2, 1.2, 1.2])], light));
  const wings = [1, -1].map(side => {
    const wing = mesh([blob([0, 0, side * 16], [9, 1.6, 18]), blob([-6, 0, side * 36], [7, 1.1, 15])], skin);
    object.add(wing);
    return { wing, side };
  });
  return { object, top: 30, stride: time => { for (const { wing, side } of wings) wing.rotation.x = -side * (0.15 + 0.45 * Math.sin(time / 45)); } };
}
