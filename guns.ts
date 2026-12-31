/** Which gun a player had in their hands, and where its barrel ends. */
import * as THREE from 'three';
import type { DuelClip, Shot } from '@roost/match/types';

/** What a clip calls everything in a hand that isn't a gun or the knife. */
const NOT_MODELLED = new Set(['Ability', 'Spike']);

export interface Held { item: string | null; since: number }

/** The gun someone holds at a time, for clips that only have shots: the next one they fire, else the last. */
export function gunAt(shots: readonly Shot[], player: string, time: number): string | null {
  const theirs = shots.filter(shot => shot.player_id === player && shot.weapon);
  return (theirs.find(shot => shot.t_ms >= time - 100) ?? theirs.at(-1))?.weapon ?? null;
}

/** What a player holds at a time, and since when. */
export function heldAt(clip: Pick<DuelClip, 'held' | 'shots'>, player: string, time: number): Held {
  const switches = clip.held?.[player];
  if (!switches?.length) return { item: gunAt(clip.shots, player, time), since: -Infinity };
  // A player drops everything as they die. They keep the last thing here, so the final frame shows it.
  const items = switches.filter(s => s.item !== null);
  const now = items.filter(s => s.t_ms <= time).at(-1) ?? items[0];
  return { item: now?.item ?? null, since: now?.t_ms ?? -Infinity };
}

/** Everything a player holds in a clip that has a model. */
export function gunsOf(clip: Pick<DuelClip, 'held' | 'shots'>, player: string): string[] {
  const fired = clip.shots.flatMap(shot => (shot.player_id === player && shot.weapon ? [shot.weapon] : []));
  const held = clip.held?.[player]?.flatMap(s => (s.item && !NOT_MODELLED.has(s.item) ? [s.item] : []));
  return [...new Set(held?.length ? held : fired)];
}

/** Guns with a silencer: hardly any flash. */
const SILENCED = new Set(['Phantom', 'Ghost', 'Spectre']);
export const flashSize = (gun: string | null) => (gun && SILENCED.has(gun) ? 0.4 : 1);

const SIDEARMS = new Set(['Classic', 'Shorty', 'Frenzy', 'Ghost', 'Bandit', 'Sheriff', 'Headhunter', 'Melee']);
/** Held in one hand here. */
export const oneHanded = (gun: string | null) => !!gun && SIDEARMS.has(gun);

/** How long reloads last that nothing cut short, in ms, as measured in replays. */
const RELOAD_MS: Record<string, number> = {
  Classic: 1758, Ghost: 1508, Frenzy: 1508, Bandit: 1508, Sheriff: 2258, Stinger: 2258, Spectre: 2258,
  Phantom: 2508, Vandal: 2508, Bulldog: 2508, Guardian: 2508, Warden: 2508, Outlaw: 3805,
};

export interface Reload { from: number; to: number; /** How long all of it would take. */ whole: number }

/** A player's reloads. One that a shot, a switch or a death cut short knows how far it would have gone. */
export function reloadsOf(clip: Pick<DuelClip, 'held' | 'shots' | 'reloading'>, player: string): Reload[] {
  return (clip.reloading?.[player] ?? []).map(([from, to]) => ({
    from, to, whole: Math.max(to - from, RELOAD_MS[heldAt(clip, player, from).item ?? ''] ?? 0),
  }));
}

const TIP = 1.5; // cm
const muzzles = new WeakMap<object, THREE.Vector3>();

/** The end of a gun's barrel in the model's own axes, where +y is forward: the middle of what sticks out furthest. */
export function muzzleOf(model: THREE.Object3D): THREE.Vector3 {
  const meshes: THREE.Mesh[] = [];
  model.traverse(part => { if (part instanceof THREE.Mesh) meshes.push(part); });
  const key = meshes[0]?.geometry ?? model;
  const known = muzzles.get(key);
  if (known) return known;
  model.updateWorldMatrix(true, true);
  const home = model.matrixWorld.clone().invert();
  const points = meshes.flatMap(mesh => {
    const at = home.clone().multiply(mesh.matrixWorld);
    const position = mesh.geometry.getAttribute('position');
    return Array.from({ length: position.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(at));
  });
  const end = points.reduce((most, p) => Math.max(most, p.y), -Infinity);
  const tip = new THREE.Box3().setFromPoints(points.filter(p => p.y > end - TIP));
  const muzzle = points.length ? tip.getCenter(new THREE.Vector3()).setY(end) : new THREE.Vector3();
  muzzles.set(key, muzzle);
  return muzzle;
}

let glow: THREE.Texture | null = null;
/** A round glow for the flash of a shot. Shared, so it isn't disposed with a scene. */
export function flashSprite(): THREE.Sprite {
  if (!glow) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const fade = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    fade.addColorStop(0, '#fff');
    fade.addColorStop(0.25, '#ffe9a8');
    fade.addColorStop(0.55, 'rgb(255 160 50 / .45)');
    fade.addColorStop(1, 'rgb(255 120 20 / 0)');
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, 64, 64);
    glow = new THREE.CanvasTexture(canvas);
    glow.colorSpace = THREE.SRGBColorSpace;
  }
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  sprite.visible = false;
  return sprite;
}
export const FLASH_MS = 45;
