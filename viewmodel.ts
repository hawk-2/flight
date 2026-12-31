/** The player's own gun and arms in the first-person view, drawn over the world as the game does. */
import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { modelUrl } from './figure';
import { FLASH_MS, flashSize, flashSprite, heldAt, gunsOf, muzzleOf, oneHanded, reloadsOf } from './guns';
import { assetKey } from '@roost/match/catalog';
import { STATIC_SITE } from '@roost/match/site';
import { motionOf, type Motion } from './motion';
import { loadModel } from './map/detail';
import { createLit, litMaterial, setLit, type Light } from './map/light';
import type { DuelClip } from '@roost/match/types';

/** Without the game's own animations for a gun, the agent's arms hold it still. The grip from the eye, in cm: right, up, back. */
const RIFLE = new THREE.Vector3(15, -21, -44);
const PISTOL = new THREE.Vector3(12, -15, -52);
/** The same with the sights up: how far in front, and how far the gun's highest point stays under the crosshair. */
const AIMED = { back: -58, under: 0.8 };
/** The barrel leans in towards the crosshair, in radians. */
const LEAN = { side: 0.035, up: 0.02 };
const FIELD_OF_VIEW = 54;
/** The game draws the gun and arms with a view of their own, narrower than the world's: this wide on a 16:9 screen. */
const GAME_VIEW = 80;
const WIDE = 16 / 9;
const UP = new THREE.Vector3(0, 1, 0);
/** The game's plain guns are painted nearly black and look brighter in the hand. */
const GUN_BRIGHTER = 1.7;
/** The hands are close, so they show less of how dark, bright, colourful or one-sided the light is. By eye. */
const HAND_LIGHT = { brightness: 1.2, evened: 0.65, paler: 0.55, sided: 0.2 };
/** The red dot in a fold-up sight, in cm. */
const DOT = 0.13;
/** From here the raised gun gives way to the picture of its scope. */
const LENS_UP = 0.9;
/** How far in front of the eye that picture hangs. */
const LENS_CM = 35;
const RECOIL_MS = 110;
const RAISE_MS = 220;
/** Bones whose skin shows: the arms. */
const ARM = /^([LR])_(Shoulder_Twst3|Elbow|Hand|Thumb|Index|Middle|Ring|Pinky|WeaponPoint)/;

/** What the game's animations for a gun say about themselves, in seconds. */
interface Timing {
  seconds: Partial<Record<Move, number>>;
  /** The view of the gun while aiming, in degrees across a 16:9 screen. */
  view?: number;
  /** How far a shot kicks the gun back while aiming, in cm. */
  back?: number;
  /** A picture that fills the view while aiming: its height against the screen's, and whether the gun still shows around it. */
  lens?: { height: number; gun: boolean };
  /** When the second magazine is in the hand during a reload. */
  spare?: [number, number];
}
type Move = 'idle' | 'aim' | 'fire' | 'reload' | 'draw';
const viewUrl = (gun: string, staticSite = STATIC_SITE) => `${staticSite ? '' : '/api'}/geometry/view-${assetKey(gun)}.glb`;

/** Which of a gun's animations play, how much of each, and how far in. The parts add up to 1. */
export function movesAt({ seconds }: Pick<Timing, 'seconds'>, now: { sights: number; sinceShot: number; sinceDrawn: number; reload: number | null }): { move: Move; part: number; at: number }[] {
  const playing: { move: Move; part: number; at: number }[] = [];
  let left = 1;
  const play = (move: Move, part: number, at: number) => {
    if (seconds[move] === undefined || part * left <= 0) return;
    playing.push({ move, part: left * part, at });
    left *= 1 - part;
  };
  /** In quickly, out over the last stretch. */
  const during = (at: number, length: number, fadeIn: number, fadeOut: number) =>
    at < 0 || at >= length ? 0 : Math.min(1, fadeIn ? at / fadeIn : 1, (length - at) / fadeOut);
  const fire = seconds.fire ?? 0;
  // With the sights up the gun hardly moves off them, so the kick is added elsewhere.
  play('fire', during(now.sinceShot, fire, 0, Math.min(0.15, fire / 2)) * (1 - now.sights), now.sinceShot);
  if (now.reload !== null) {
    const length = seconds.reload ?? 0;
    play('reload', during(now.reload * length, length, 0.12, 0.2), now.reload * length);
  }
  play('draw', during(now.sinceDrawn, seconds.draw ?? 0, 0, 0.25), now.sinceDrawn);
  play('aim', now.sights, 0);
  play('idle', 1, 0);
  return playing;
}

/** The camera's own (vertical) angle for a view this wide on a 16:9 screen. A narrower screen shows as much from side to side, as in the game. */
export function viewUp(across: number, aspect: number): number {
  const half = Math.tan(THREE.MathUtils.degToRad(across / 2)) / Math.min(aspect, WIDE);
  return THREE.MathUtils.radToDeg(2 * Math.atan(half));
}

/** The light of a place as it falls on the gun and arms. */
export function handLight({ color, from }: Light): Light {
  const bright = Math.max(0.01, color.x * 0.2126 + color.y * 0.7152 + color.z * 0.0722);
  const evened = (HAND_LIGHT.brightness / bright) ** HAND_LIGHT.evened;
  const pale = new THREE.Vector3(bright, bright, bright);
  return { color: color.clone().lerp(pale, HAND_LIGHT.paler).multiplyScalar(evened), from: from.clone().clampLength(0, HAND_LIGHT.sided) };
}

export interface Viewmodel {
  ready: Promise<void>;
  /** Draws over what the renderer already has. `sights` goes from 0 at the hip to 1 aiming down them. */
  draw(time: number, aspect: number, sights?: number): void;
  /** Where the barrel ends on the screen, both from -1 to 1. Null without a gun. */
  muzzle(time: number, aspect: number, sights?: number): THREE.Vector2 | null;
  /** Whether the gun in hand marks the middle of the view itself while aiming. */
  sighted(time: number): boolean;
  /** The light where the player stands, and the camera they look through. */
  shine(light: Light, eye: THREE.Camera): void;
  dispose(): void;
}

/** 1 at a shot, falling to 0. */
export function kick(shots: readonly number[], time: number, length = RECOIL_MS): number {
  const last = shots.filter(t => t <= time).at(-1);
  return last === undefined ? 0 : Math.max(0, 1 - (time - last) / length) ** 2;
}

interface Still { group: THREE.Group; gun: THREE.Object3D; /** From the grip up to its highest point. */ height: number }
interface Live extends Timing { group: THREE.Object3D; mixer: THREE.AnimationMixer; actions: Map<string, THREE.AnimationAction>; barrel: THREE.Object3D | null; second: THREE.Object3D | null; /** What the fold-up sight projects: a red dot in a frame. */ light: THREE.Object3D[]; picture: THREE.Object3D | null }

/** A copy of an agent's mesh with only the arms. */
function armsOf(mesh: THREE.SkinnedMesh, sides: 'LR' | 'R'): THREE.BufferGeometry {
  const { geometry, skeleton } = mesh;
  const shown = skeleton.bones.map(bone => { const m = ARM.exec(bone.name); return !!m && sides.includes(m[1]); });
  const joints = geometry.getAttribute('skinIndex');
  const weights = geometry.getAttribute('skinWeight');
  const arm = Array.from({ length: joints.count }, (_, i) => {
    let sum = 0;
    for (let k = 0; k < 4; k++) if (shown[joints.getComponent(i, k)]) sum += weights.getComponent(i, k);
    return sum > 0.5;
  });
  const index = geometry.getIndex()!;
  const kept: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const face = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    if (face.every(v => arm[v])) kept.push(...face);
  }
  const arms = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(geometry.attributes)) arms.setAttribute(name, attribute);
  arms.setIndex(kept);
  return arms;
}

export function mountViewmodel(renderer: THREE.WebGLRenderer, clip: DuelClip): Viewmodel {
  const me = clip.subject_id;
  const shots = [...clip.shots, ...(clip.other_shots ?? [])].filter(shot => shot.player_id === me).map(shot => shot.t_ms).sort((a, b) => a - b);
  const scene = new THREE.Scene();
  const lit = createLit();
  const camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, 1, 500);
  const rig = new THREE.Group();
  scene.add(rig);
  /** The game's own guns look along +x. */
  const turned = new THREE.Group();
  turned.rotation.y = Math.PI / 2;
  scene.add(turned);
  const flash = flashSprite();
  scene.add(flash);
  /** Each gun with the arms around it, in the gun model's axes. */
  const held = new Map<string, Still>();
  /** Each gun that has the game's own animations, seen from the eye. */
  const live = new Map<string, Live>();
  const track = clip.tracks[me];
  const motion = track ? motionOf({ track, shots, reloads: reloadsOf(clip, me) }) : null;
  const owned: { dispose(): void }[] = [flash.material];
  let disposed = false;

  /** The gun as the game shows it in the first person, held by the agent's own arms. */
  function liveGun(view: GLTF, body: GLTF | null, name: string): Live {
    const group = clone(view.scene);
    // The file brings the bones of the arms along without a skin. The agent's take their place.
    for (const side of ['L_Clavicle', 'R_Clavicle']) group.getObjectByName(side)?.removeFromParent();
    const arms = new Set<THREE.Object3D>();
    if (body) {
      const agent = clone(body.scene);
      const skins: THREE.SkinnedMesh[] = [];
      agent.traverse(part => { if (part instanceof THREE.SkinnedMesh) skins.push(part); });
      const shoulders = ['L_Clavicle', 'R_Clavicle'].flatMap(side => agent.getObjectByName(side) ?? []);
      for (const skin of skins) {
        skin.geometry = armsOf(skin, 'LR');
        owned.push(skin.geometry);
        arms.add(skin);
      }
      group.add(...skins, ...shoulders);
    }
    group.traverse(part => {
      part.frustumCulled = false;
      if (!(part instanceof THREE.Mesh)) return;
      const material = litMaterial(part.material as THREE.Material, lit);
      if (material instanceof THREE.MeshStandardMaterial) material.color.multiplyScalar(arms.has(part) ? 1 : GUN_BRIGHTER);
      part.material = material;
    });
    group.visible = false;
    turned.add(group);
    const mixer = new THREE.AnimationMixer(group);
    const actions = new Map(view.animations.map(animation => [animation.name, mixer.clipAction(animation)]));
    const { seconds = {}, ...rest } = view.scene.userData as Partial<Timing>;
    const target = group.getObjectByName('sight_ScopeTarget');
    const dot = target && new THREE.Mesh(new THREE.SphereGeometry(DOT, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff3344, depthTest: false, transparent: true }));
    if (dot) {
      dot.renderOrder = 2;
      target.add(dot);
    }
    const light = [dot, group.getObjectByName('holo')].filter(part => !!part);
    const picture = group.getObjectByName('lens') ?? null;
    if (picture) turned.add(picture); // it stays put while the gun moves
    return { group, mixer, actions, seconds, ...rest, light, picture, barrel: name === 'Melee' ? null : group.getObjectByName('gun_Muzzle') ?? null, second: group.getObjectByName('part_magazineSpare') ?? null };
  }

  async function load(): Promise<void> {
    const agent = clip.players.find(player => player.player_id === me)?.agent;
    const names = gunsOf(clip, me);
    const [body, views] = await Promise.all([
      agent ? loadModel(modelUrl('agent', agent), renderer).catch(() => null) : null,
      Promise.all(names.map(name => loadModel(viewUrl(name), renderer).catch(() => null))),
    ]);
    if (disposed) return;
    views.forEach((view, i) => { if (view) live.set(names[i], liveGun(view, body, names[i])); });
    const still = names.filter(name => !live.has(name));
    await loadStill(still, body, await Promise.all(still.map(name => loadModel(modelUrl('gun', name), renderer).catch(() => null))));
  }

  async function loadStill(names: string[], body: GLTF | null, models: (GLTF | null)[]): Promise<void> {
    if (disposed) return;
    models.forEach((model, i) => {
      if (!model) return;
      const group = new THREE.Group();
      const gun = model.scene.clone();
      const height = -new THREE.Box3().setFromObject(gun).min.z;
      group.add(gun);
      const arms = body && clone(body.scene);
      const hand = arms?.getObjectByName('R_WeaponPoint');
      if (body && arms && hand) {
        const mixer = new THREE.AnimationMixer(arms);
        const stand = body.animations.find(a => a.name === 'stand');
        if (stand) mixer.clipAction(stand).play();
        mixer.update(0);
        arms.traverse(part => {
          part.frustumCulled = false;
          if (!(part instanceof THREE.SkinnedMesh)) return;
          part.geometry = armsOf(part, oneHanded(names[i]) ? 'R' : 'LR');
          owned.push(part.geometry);
        });
        // Put the hand where the gun is, rather than the gun in the hand.
        arms.updateMatrixWorld(true);
        arms.applyMatrix4(hand.matrixWorld.clone().invert());
        group.add(arms);
      }
      group.traverse(part => { if (part instanceof THREE.Mesh) part.material = litMaterial(part.material as THREE.Material, lit); });
      group.visible = false;
      rig.add(group);
      held.set(names[i], { group, gun, height });
    });
  }
  const ready = load();

  // The gun models point along +y with -z up. The camera looks along -z with +y up.
  const facing = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, -1, 0)));
  const lean = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const aimed = new THREE.Vector3();

  /** Plays the game's own animations for the gun in hand. */
  function poseLive(gun: Live, now: Motion | null, time: number, since: number, sights: number): void {
    const last = shots.filter(t => t <= time).at(-1) ?? -Infinity;
    const moves = movesAt(gun, { sights, sinceShot: (time - last) / 1000, sinceDrawn: (time - since) / 1000, reload: now?.reload ?? null });
    for (const [name, action] of gun.actions) {
      // The fold-up sight opens as the gun comes up. No other animation moves it.
      const move = name === 'sight' ? { part: 1, at: sights * action.getClip().duration } : moves.find(m => m.move === name);
      if (!move) {
        action.stop();
        continue;
      }
      action.setLoop(THREE.LoopOnce, 1).play();
      action.clampWhenFinished = true;
      action.paused = false;
      action.enabled = true;
      action.setEffectiveWeight(move.part);
      action.time = Math.min(move.at, action.getClip().duration);
    }
    gun.mixer.update(0);
    const loading = moves.find(m => m.move === 'reload');
    if (gun.second) gun.second.visible = !!loading && !!gun.spare && loading.at >= gun.spare[0] && loading.at < gun.spare[1];
    // The gun swings with the steps, dips on landing and is kicked back while aiming.
    const still = (now?.mix.get('stand') ?? 0) + (now?.mix.get('crouch') ?? 0);
    const swing = (now ? 1 - Math.min(1, still) : 0) * (1 - sights * 0.85);
    const step = (now?.step ?? 0) * Math.PI * 2;
    const dip = now?.mix.get('land') ?? 0;
    const back = kick(shots, time) * sights;
    turned.position.set(Math.sin(step) * 0.45 * swing, -Math.abs(Math.cos(step)) * 0.5 * swing - dip * 2 + back * 0.12, back * (gun.back ?? 0));
    for (const part of gun.light) part.visible = sights > 0.5;
    if (gun.picture && gun.lens) {
      gun.picture.visible = sights >= LENS_UP;
      gun.picture.position.set(LENS_CM, 0, 0);
      gun.picture.scale.setScalar(gun.lens.height * 2 * LENS_CM * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
      gun.group.visible = !gun.picture.visible || gun.lens.gun;
    }
  }

  /** Moves everything to a time. Returns where the barrel ends. Null without a gun. */
  function pose(time: number, aspect: number, sights = 0): THREE.Vector3 | null {
    const { item, since } = heldAt(clip, me, time);
    for (const [name, { group }] of [...held, ...live]) group.visible = name === item;
    for (const { picture } of live.values()) if (picture) picture.visible = false;
    const own = item ? live.get(item) : undefined;
    const still = item ? held.get(item) : undefined;
    camera.fov = own ? viewUp(GAME_VIEW + ((own.view ?? GAME_VIEW) - GAME_VIEW) * sights, aspect) : FIELD_OF_VIEW;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    flash.visible = false;
    if (!own && !still) return null;
    let muzzle: THREE.Vector3;
    if (own) {
      poseLive(own, motion?.(time) ?? null, time, since, sights);
      own.group.updateWorldMatrix(true, true);
      muzzle = (own.barrel ?? own.group).getWorldPosition(new THREE.Vector3());
    } else {
      const back = kick(shots, time);
      const low = Math.max(0, 1 - (time - since) / RAISE_MS) ** 2;
      rig.position.copy(oneHanded(item) ? PISTOL : RIFLE);
      rig.position.lerp(aimed.set(0, -still!.height - AIMED.under, AIMED.back), sights);
      rig.position.y -= low * 18;
      rig.position.z += back * 3;
      rig.quaternion.setFromEuler(euler.set(LEAN.up * (1 - sights) + back * 0.03 - low * 0.5, LEAN.side * (1 - sights), 0)).multiply(lean.copy(facing));
      rig.updateMatrixWorld(true);
      muzzle = muzzleOf(still!.gun).clone().applyMatrix4(rig.matrixWorld);
    }
    flash.visible = item !== 'Melee' && shots.some(t => time >= t && time < t + FLASH_MS);
    flash.position.copy(muzzle);
    flash.scale.setScalar(11 * flashSize(item));
    return muzzle;
  }

  function draw(time: number, aspect: number, sights?: number): void {
    if (!pose(time, aspect, sights)) return;
    const clear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(scene, camera);
    renderer.autoClear = clear;
  }

  function muzzle(time: number, aspect: number, sights?: number): THREE.Vector2 | null {
    const at = pose(time, aspect, sights)?.project(camera);
    if (!at) return null;
    return new THREE.Vector2(at.x, at.y);
  }

  /** The files are shared between duels, so this only frees this renderer's copy. */
  function dispose(): void {
    disposed = true;
    for (const thing of owned) thing.dispose();
    scene.traverse(part => {
      if (!(part instanceof THREE.Mesh)) return;
      part.geometry.dispose();
      for (const material of [part.material].flat()) {
        material.map?.dispose();
        material.metalnessMap?.dispose();
        material.normalMap?.dispose();
        material.dispose();
      }
    });
  }

  function sighted(time: number): boolean {
    const gun = live.get(heldAt(clip, me, time).item ?? '');
    return !!gun && (gun.light.length > 0 || !!gun.picture);
  }

  return { ready, draw, muzzle, sighted, shine: (light, eye) => setLit(lit, handLight(light), eye), dispose };
}
