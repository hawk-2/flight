import * as THREE from 'three';

/**
 * The standard target: one figure of rounded tubes for every agent, in a gun-up stance.
 *
 * Local axes: +x forward, +y up, +z right, in cm. The origin is the player's recorded position,
 * which is FLOOR_DROP above the floor. Lengths and thicknesses are rounded from the agents'
 * models; the stance is rounded from where shots landed on players in a replay.
 */
export const FLOOR_DROP = 100;

type Point = [forward: number, up: number, right: number];

/** Crouching lowers the recorded position by 20 and the upper body by another 18, so the feet end up 20 nearer. */
const CROUCH = { upper: -18, feet: 20 };

export const HEAD = { centre: [14, 76, 0] as Point, radius: 11 };

const NECK: Point = [11, 58.5, 0];
const PELVIS: Point = [-8, 7, 0];
/** Left then right. */
const SHOULDERS: [Point, Point] = [[7, 51, -18], [7, 51, 18]];
const WRISTS: [Point, Point] = [[50, 49, 2], [32, 45, 9]];
/** Left foot forward, right foot back. */
const ANKLES: [Point, Point] = [[22, -88, -21], [-28, -88, 21]];

const UPPER_ARM_LENGTH = 35;
const FOREARM_LENGTH = 27.4;
const THIGH_LENGTH = 52;
const SHIN_LENGTH = 54;
const HIP_BELOW_PELVIS = 5;
const HIP_HALF_SPACING = 11.5;

const RADIUS = { torso: 16, neck: 5, upperArm: 6.5, forearm: 5, hand: 4.5, thigh: 8.5, shin: 6, foot: 5.5 };
/** The chest is flatter than it is wide. */
const TORSO_DEPTH = 0.8;

/** Where the middle joint of a two-part limb sits, bent towards `bend`. */
export function middleJoint(from: THREE.Vector3, to: THREE.Vector3, first: number, second: number, bend: THREE.Vector3): THREE.Vector3 {
  const line = to.clone().sub(from);
  const reach = Math.min(line.length(), first + second - 0.001);
  line.normalize();
  const along = (first * first - second * second + reach * reach) / (2 * reach);
  const out = Math.sqrt(Math.max(0, first * first - along * along));
  const side = bend.clone().addScaledVector(line, -bend.dot(line)).normalize();
  return from.clone().addScaledVector(line, along).addScaledVector(side, out);
}

export function createTarget(material: THREE.Material, crouched = false): THREE.Group {
  const figure = new THREE.Group();
  const upper = crouched ? CROUCH.upper : 0;
  const feet = crouched ? CROUCH.feet : 0;
  const point = (p: Point) => new THREE.Vector3(p[0], p[1] + upper, p[2]);
  const add = (geometry: THREE.BufferGeometry, position: THREE.Vector3) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.copy(position);
    figure.add(mesh);
    return mesh;
  };
  /** A round-ended tube whose ends are centred on the two points; `depth` flattens it front to back. */
  const tube = (from: THREE.Vector3, to: THREE.Vector3, radius: number, depth = 1) => {
    const line = to.clone().sub(from);
    const geometry = new THREE.CapsuleGeometry(radius, line.length(), 8, 20).scale(depth, 1, 1);
    const mesh = add(geometry, from.clone().addScaledVector(line, 0.5));
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), line.normalize());
  };

  add(new THREE.SphereGeometry(HEAD.radius, 24, 18), point(HEAD.centre));
  const neck = point(NECK);
  const pelvis = point(PELVIS);
  const spine = neck.clone().sub(pelvis).normalize();
  tube(neck.clone().addScaledVector(spine, -4), point(HEAD.centre), RADIUS.neck);
  tube(pelvis.clone().addScaledVector(spine, 6), neck.clone().addScaledVector(spine, -14), RADIUS.torso, TORSO_DEPTH);

  for (const [side, sign] of [[0, -1], [1, 1]] as const) {
    const shoulder = point(SHOULDERS[side]);
    const wrist = point(WRISTS[side]);
    // Elbows drop and point outwards, the trigger arm further than the other.
    const elbow = middleJoint(shoulder, wrist, UPPER_ARM_LENGTH, FOREARM_LENGTH, new THREE.Vector3(0, side ? -0.4 : -1, sign * (side ? 1 : 0.6)));
    tube(shoulder, elbow, RADIUS.upperArm);
    tube(elbow, wrist, RADIUS.forearm);
    const reach = wrist.clone().sub(elbow).normalize();
    tube(wrist.clone().addScaledVector(reach, 5), wrist.clone().addScaledVector(reach, 9), RADIUS.hand);

    const hip = new THREE.Vector3(pelvis.x, pelvis.y - HIP_BELOW_PELVIS, pelvis.z + sign * HIP_HALF_SPACING);
    const ankle = new THREE.Vector3(...ANKLES[side]);
    ankle.y += feet;
    const knee = middleJoint(hip, ankle, THIGH_LENGTH, SHIN_LENGTH, new THREE.Vector3(1, 0, 0));
    tube(hip, knee, RADIUS.thigh);
    tube(knee, ankle, RADIUS.shin);
    const sole = -FLOOR_DROP + feet + RADIUS.foot;
    tube(new THREE.Vector3(ankle.x - 5, sole, ankle.z), new THREE.Vector3(ankle.x + 16, sole, ankle.z), RADIUS.foot);
  }
  return figure;
}

/** Turn the figure to face a game yaw: 0 is +x and positive turns towards game +y, which is scene +z. */
export function faceYaw(figure: THREE.Object3D, yawDegrees: number): void {
  figure.rotation.y = -THREE.MathUtils.degToRad(yawDegrees);
}
