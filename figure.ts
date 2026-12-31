import * as THREE from 'three';
import { assetKey } from '@roost/match/catalog';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadModel } from './map/detail';
import { STATIC_SITE } from '@roost/match/site';
import { FLOOR_DROP } from './target';
import { muzzleOf, oneHanded } from './guns';
import { litMaterial, type Lit } from './map/light';
import type { Death, Motion } from './motion';

/** The recorded position is this much nearer the floor when crouched. */
const CROUCH_DROP = 20;
export const modelUrl = (kind: 'agent' | 'gun', name: string, staticSite = STATIC_SITE) =>
  `${staticSite ? '' : '/api'}/geometry/${kind}-${assetKey(name)}.glb`;

/** Falls, jumps and aiming, which every agent shares. */
const movesUrl = (staticSite = STATIC_SITE) => `${staticSite ? '' : '/api'}/geometry/moves.glb`;

/** What to play instead of an animation that isn't there. */
export function fallback(name: string): string {
  if (name.startsWith('aim')) return name[3].toLowerCase() + name.slice(4);
  return name === 'crouchFall' ? 'crouch' : 'stand';
}

/** Every clip holds a rifle, with the left hand out under the barrel. This brings it back to a pistol's grip: left, forward, down, in cm. */
const TO_GRIP = new THREE.Vector3(1, -25, 6);
/** Where the left hand goes in a reload, from where the gun is held, in the same axes: the magazine, then the belt for a new one. */
const TO_MAGAZINE = new THREE.Vector3(1, 12, 13);
const TO_BELT = new THREE.Vector3(-14, -6, 42);
/** The body tips back this much with a shot, in degrees, and the gun jumps back this far, in cm. */
const RECOIL = { lean: 2.2, back: 2.5 };
const DEATH_BLEND_MS = 90;

const smooth = (v: number, from: number, to: number) => THREE.MathUtils.smoothstep(v, from, to);
/** How far along a reload the left hand is: at the magazine, and then down at the belt. */
export function reloadReach(done: number): { magazine: number; belt: number } {
  return { magazine: smooth(done, 0, 0.14) * (1 - smooth(done, 0.72, 0.95)), belt: smooth(done, 0.2, 0.36) * (1 - smooth(done, 0.42, 0.6)) };
}

/** Bends an arm so that the hand reaches a point, keeping the hand's own turn and the side the elbow is on. */
export function reach(shoulder: THREE.Object3D, elbow: THREE.Object3D, hand: THREE.Object3D, to: THREE.Vector3): void {
  const at = (bone: THREE.Object3D) => new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld);
  const swing = (bone: THREE.Object3D, from: THREE.Vector3, towards: THREE.Vector3) => {
    const parent = bone.parent!.getWorldQuaternion(new THREE.Quaternion());
    const by = new THREE.Quaternion().setFromUnitVectors(from.normalize(), towards.normalize());
    bone.quaternion.premultiply(parent.clone().invert().multiply(by).multiply(parent));
    bone.updateMatrixWorld(true);
  };
  const [s, e, h] = [at(shoulder), at(elbow), at(hand)];
  const turned = hand.getWorldQuaternion(new THREE.Quaternion());
  const upper = s.distanceTo(e);
  const lower = e.distanceTo(h);
  const line = to.clone().sub(s);
  const far = THREE.MathUtils.clamp(line.length(), Math.abs(upper - lower) + 0.1, upper + lower - 0.1);
  line.normalize();
  const along = (upper ** 2 - lower ** 2 + far ** 2) / (2 * far);
  const out = e.clone().sub(s).projectOnPlane(line).normalize();
  const bent = s.clone().addScaledVector(line, along).addScaledVector(out, Math.sqrt(Math.max(0, upper ** 2 - along ** 2)));
  swing(shoulder, e.sub(s), bent.sub(s));
  const elbowAt = at(elbow);
  swing(elbow, at(hand).sub(elbowAt), s.addScaledVector(line, far).sub(elbowAt));
  hand.quaternion.copy(elbow.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(turned));
  hand.updateMatrixWorld(true);
}

export interface Figure {
  object: THREE.Object3D;
  /** `dead`: how they died and how many ms ago. */
  pose(motion: Motion, gun: string | null, dead?: { clip: Death['clip']; ms: number } | null): void;
  /** The middle of the body, in the scene. */
  hips(): THREE.Vector3 | null;
  /** Whether it can fall over. */
  canDie(clip: Death['clip']): boolean;
  /** Where the barrel of the gun in hand ends, in the scene. Null without a gun. */
  muzzle(): THREE.Vector3 | null;
  dispose(): void;
}

/** An agent's own model with its animations. Null when there is no model, so the standard target stays. */
export async function loadFigure(agent: string, guns: readonly string[], renderer: THREE.WebGLRenderer, lit: Lit): Promise<Figure | null> {
  const [body, moves, ...held] = await Promise.all([
    loadModel(modelUrl('agent', agent), renderer),
    loadModel(movesUrl(), renderer).catch(() => null),
    ...guns.map(gun => loadModel(modelUrl('gun', gun), renderer)),
  ]);
  if (!body) return null;
  const object = clone(body.scene);
  const mixer = new THREE.AnimationMixer(object);
  const actions = new Map([...body.animations, ...(moves?.animations ?? [])].map(clip => [clip.name, mixer.clipAction(clip)]));
  const hand = object.getObjectByName('R_WeaponPoint');
  const spine = ['Spine2', 'Spine3', 'Spine4'].flatMap(name => object.getObjectByName(name) ?? []);
  const arm = ['L_Shoulder', 'L_Elbow', 'L_Hand'].flatMap(name => object.getObjectByName(name) ?? []);
  const models = new Map(guns.map((gun, i) => [gun, held[i]?.scene.clone() ?? null]));
  for (const model of models.values()) if (model) hand?.add(model);
  const materials = new Map<THREE.Material, THREE.Material>();
  object.traverse(part => {
    part.frustumCulled = false; // the bounds are the rest pose's
    if (!(part instanceof THREE.Mesh)) return;
    const own = (material: THREE.Material) => {
      if (!materials.has(material)) materials.set(material, litMaterial(material, lit));
      return materials.get(material)!;
    };
    part.material = Array.isArray(part.material) ? part.material.map(own) : own(part.material);
  });
  let holding: THREE.Object3D | null = null;
  let playing = new Set<THREE.AnimationAction>();
  const right = new THREE.Vector3(0, 0, 1);
  const turn = new THREE.Quaternion();
  const parentTurn = new THREE.Quaternion();
  const moved = [...spine, ...arm];
  const animated = moved.map(bone => bone.quaternion.clone());

  /** Every part of the mix at the right moment of its animation. */
  function play(motion: Motion, dead: { clip: string; ms: number } | null): void {
    const wanted = new Map<THREE.AnimationAction, { part: number; time: number }>();
    const alive = dead ? 1 - smooth(dead.ms, 0, DEATH_BLEND_MS) : 1;
    for (const [name, part] of motion.mix) {
      let action = actions.get(name);
      for (let other = name; !action && other !== 'stand'; action = actions.get(other)) other = fallback(other);
      if (!action || part * alive <= 0) continue;
      const length = action.getClip().duration;
      const time = /^(jump|fall|crouchFall|land)$/.test(name) ? Math.min(motion.sinceAir / 1000, length) : motion.step * length;
      wanted.set(action, { part: (wanted.get(action)?.part ?? 0) + part * alive, time });
    }
    const falling = dead && actions.get(dead.clip);
    if (falling) wanted.set(falling, { part: 1 - alive, time: Math.min(dead.ms / 1000, falling.getClip().duration) });
    for (const action of playing) if (!wanted.has(action)) action.stop();
    for (const [action, { part, time }] of wanted) {
      if (!playing.has(action)) action.setLoop(THREE.LoopOnce, 1).play();
      action.paused = false;
      action.enabled = true;
      action.clampWhenFinished = true;
      action.setEffectiveWeight(part);
      action.time = time;
    }
    playing = new Set(wanted.keys());
  }

  function pose(motion: Motion, gun: string | null, dead: { clip: string; ms: number } | null = null): void {
    const { now, crouch, kick } = motion;
    play(motion, dead);
    // The mixer only writes what changed, so take the last lean and reach off first or it would add up while paused.
    moved.forEach((bone, i) => bone.quaternion.copy(animated[i]));
    mixer.update(0);
    moved.forEach((bone, i) => animated[i].copy(bone.quaternion));
    object.position.y = -(FLOOR_DROP - CROUCH_DROP * crouch);
    object.updateMatrixWorld(true);
    holding = null;
    for (const [name, model] of models) {
      if (!model) continue;
      model.visible = name === gun && !dead;
      model.position.y = -RECOIL.back * kick;
      if (model.visible) holding = model;
    }
    if (dead) return;
    // Lean the upper body to where they aim, a third per joint.
    const root = object.getWorldQuaternion(new THREE.Quaternion());
    for (const bone of spine) {
      const axis = right.clone().applyQuaternion(root).applyQuaternion(bone.parent!.getWorldQuaternion(parentTurn).invert());
      bone.quaternion.premultiply(turn.setFromAxisAngle(axis, THREE.MathUtils.degToRad(now.pitch + RECOIL.lean * kick) / spine.length));
      bone.updateMatrixWorld(true);
    }
    if (!hand || arm.length < 3 || gun === 'Melee') return;
    const { magazine, belt } = motion.reload === null || !holding ? { magazine: 0, belt: 0 } : reloadReach(motion.reload);
    if (!oneHanded(gun) && !magazine) return;
    const grip = hand.getWorldQuaternion(new THREE.Quaternion());
    const at = new THREE.Vector3().setFromMatrixPosition(arm[2].matrixWorld);
    if (oneHanded(gun)) at.add(TO_GRIP.clone().applyQuaternion(grip));
    const place = TO_MAGAZINE.clone().lerp(TO_BELT, belt).applyQuaternion(grip).add(new THREE.Vector3().setFromMatrixPosition(hand.matrixWorld));
    reach(arm[0], arm[1], arm[2], at.lerp(place, magazine));
  }

  const middle = object.getObjectByName('Splitter');
  const hips = () => (middle ? middle.getWorldPosition(new THREE.Vector3()) : null);
  const canDie = (clip: string) => actions.has(clip);

  function muzzle(): THREE.Vector3 | null {
    if (!holding) return null;
    holding.updateWorldMatrix(true, false);
    return muzzleOf(holding).clone().applyMatrix4(holding.matrixWorld);
  }

  /** The files are shared between duels, so this only frees this renderer's copy. */
  function dispose(): void {
    mixer.stopAllAction();
    for (const scene of [object, ...models.values()]) scene?.traverse(part => {
      if (!(part instanceof THREE.Mesh)) return;
      part.geometry.dispose();
      for (const material of [part.material].flat()) {
        material.map?.dispose();
        material.metalnessMap?.dispose();
        material.dispose();
      }
    });
  }
  return { object, pose, hips, canDie, muzzle, dispose };
}
