/** One player in the 3D view: their agent with the gun in hand, or the standard target until that has loaded. */
import * as THREE from 'three';
import { toThree } from '@roost/match/coords';
import { sampleTrack, type Sample } from '@roost/match/track';
import type { DuelClip, Player, Shot, Track } from '@roost/match/types';
import { loadFigure, type Figure } from './figure';
import { createLit, createShadow, DAYLIGHT, setLit, type Probes } from './map/light';
import { DEAD_MS, motionOf, type Death, type Motion } from './motion';
import { FLASH_MS, flashSize, flashSprite, gunsOf, heldAt, reloadsOf } from './guns';
import { createTarget, faceYaw, FLOOR_DROP } from './target';

const STANDING_EYE = 76;
const HALF_CROUCHED = 67; // eye height midway between standing (76) and crouched (58)
/** A ball around the recorded position that holds the whole body and its gun, in cm. */
const REACH = 160;
/** A crouched player's recorded position is this much nearer the floor. */
const CROUCH_DROP = 20;
const SHADOW_CM = 120;
/** How far above the eyes a teammate's mark floats, in cm. */
const MARK_ABOVE_EYE = 38;
const MARK_PX = 24;

export interface BodyOptions {
  player: Pick<Player, 'player_id' | 'agent'>;
  track: Track;
  /** What they held and fired. */
  gear: Pick<DuelClip, 'held' | 'shots' | 'zoomed' | 'reloading'>;
  color: string;
  /** Floats over their head, for teammates: in the game they have one too, and enemies don't. */
  mark?: THREE.Texture | null;
  /** When they were there. Always, when it's left out. */
  alive?: readonly (readonly [number, number])[];
  /** How they died, to show them fall. They stay on the floor for a moment after. */
  death?: Death | null;
}

export interface Frame {
  time: number;
  /** Draw them where they were this many ms earlier. */
  delayMs: number;
  xray: boolean;
  camera: THREE.PerspectiveCamera;
  /** What the camera sees. Bodies outside it aren't worked out. */
  view: THREE.Frustum;
  /** Of the picture, in px. */
  height: number;
  /** The map's own light, when it has any. */
  probes?: Probes | null;
}

export interface Body {
  /** Resolves once their model is there, or won't be. */
  load(renderer: THREE.WebGLRenderer): Promise<void>;
  draw(frame: Frame): void;
  /** Where the barrel was at one of their shots, so a tracer stays where it was fired. Null without a model. */
  muzzle(shot: Shot, delayMs: number): THREE.Vector3 | null;
  dispose(): void;
}

export function isThere(alive: BodyOptions['alive'], time: number): boolean {
  return !alive || alive.some(([from, to]) => time >= from && time < to);
}

export function mountBody(scene: THREE.Scene, { player, track, gear, color, mark, alive, death }: BodyOptions): Body {
  const id = player.player_id;
  const tint = new THREE.Color(color);
  const normal = new THREE.MeshStandardMaterial({ color: tint, roughness: 0.75 });
  const seen = new THREE.MeshStandardMaterial({ color: tint, emissive: tint, emissiveIntensity: 0.55, depthTest: false, depthWrite: false });
  const root = new THREE.Group();
  const standing = createTarget(normal);
  const crouched = createTarget(normal, true);
  root.add(standing, crouched);
  const flash = flashSprite();
  const above = mark ? new THREE.Sprite(new THREE.SpriteMaterial({ map: mark, sizeAttenuation: false, depthWrite: false, fog: false })) : null;
  const shadow = createShadow();
  scene.add(root, flash, shadow);
  if (above) scene.add(above);
  const shots = gear.shots.filter(shot => shot.player_id === id);
  const motion = motionOf({ track, shots: shots.map(shot => shot.t_ms), zoomed: gear.zoomed?.[id], reloads: reloadsOf(gear, id) });
  const lit = createLit();
  const feet = new THREE.Vector3();
  let figure: Figure | null = null;
  let disposed = false;
  let muzzles = { delay: NaN, at: new Map<Shot, THREE.Vector3 | null>() };
  const ball = new THREE.Sphere(new THREE.Vector3(), REACH);

  /** From the moment they died they stay where they were. */
  const dyingAt = death && death.t_ms - 1;
  const moving = (at: number): Motion => motion(dyingAt === null || dyingAt === undefined ? at : Math.min(at, dyingAt));

  function pose(at: number): Motion {
    const now = moving(at);
    place(now.now);
    figure?.pose(now, heldAt(gear, id, at).item, death && at >= death.t_ms ? { clip: death.clip, ms: at - death.t_ms } : null);
    return now;
  }
  function place(now: Sample): void {
    const { x, y, z } = toThree(now.position);
    root.position.set(x, y, z);
    faceYaw(root, now.yaw);
  }

  function muzzle(shot: Shot, delayMs: number): THREE.Vector3 | null {
    if (muzzles.delay !== delayMs) muzzles = { delay: delayMs, at: new Map() };
    if (!muzzles.at.has(shot) && figure) {
      pose(shot.t_ms - delayMs);
      muzzles.at.set(shot, figure.muzzle());
    }
    return muzzles.at.get(shot)?.clone() ?? null;
  }

  return {
    muzzle,
    async load(renderer) {
      const loaded = player.agent ? await loadFigure(player.agent, gunsOf(gear, id), renderer, lit).catch(() => null) : null;
      if (disposed) return loaded?.dispose();
      figure = loaded;
      muzzles = { delay: NaN, at: new Map() };
      if (loaded) root.add(loaded.object);
    },
    draw({ time, delayMs, xray, camera, view, height, probes }) {
      const firing = shots.filter(shot => time >= shot.t_ms && time < shot.t_ms + FLASH_MS).at(-1);
      const flashAt = firing && muzzle(firing, delayMs);
      flash.visible = !!flashAt;
      if (flashAt) {
        flash.position.copy(flashAt);
        flash.scale.setScalar(45 * flashSize(firing.weapon));
      }
      const at = time - delayMs;
      // Last, because finding the muzzle moves them.
      const now = sampleTrack(track, dyingAt === null || dyingAt === undefined ? at : Math.min(at, dyingAt))!;
      place(now);
      ball.center.copy(root.position);
      const dead = !!death && at >= death.t_ms;
      const there = isThere(alive, at) && !dead;
      const lying = dead && at < death.t_ms + DEAD_MS && !xray && !!figure?.canDie(death.clip);
      root.visible = (there || lying) && view.intersectsSphere(ball);
      const crouch = THREE.MathUtils.clamp((STANDING_EYE - now.eyeHeight) / CROUCH_DROP, 0, 1);
      feet.copy(root.position).setY(root.position.y - FLOOR_DROP + CROUCH_DROP * crouch);
      shadow.visible = root.visible && !xray;
      shadow.position.copy(feet).setY(feet.y + 1.5);
      shadow.scale.setScalar(SHADOW_CM * (lying ? 1.4 : 1));
      if (above) {
        above.visible = there;
        above.position.copy(root.position);
        above.position.y += now.eyeHeight + MARK_ABOVE_EYE;
        // The same size on the screen however far away they are, and however far the view has zoomed in.
        above.scale.setScalar((2 * MARK_PX * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / Math.max(1, height) / camera.zoom);
        above.material.depthTest = !xray;
        above.renderOrder = xray ? 1001 : 0;
      }
      if (!root.visible) return;
      setLit(lit, probes?.near(feet) ?? DAYLIGHT, camera);
      const plain = xray || !figure;
      if (!plain) pose(at);
      const middle = lying && figure?.hips();
      if (middle) shadow.position.setX(middle.x).setZ(middle.z);
      if (figure) figure.object.visible = !plain;
      crouched.visible = plain && now.eyeHeight < HALF_CROUCHED;
      standing.visible = plain && !crouched.visible;
      for (const body of [standing, crouched]) body.traverse(part => {
        part.renderOrder = xray ? 1000 : 0;
        if (part instanceof THREE.Mesh) part.material = xray ? seen : normal;
      });
    },
    dispose() {
      disposed = true;
      figure?.dispose();
      shadow.material.map?.dispose();
      for (const thing of [normal, seen, flash.material, shadow.material]) thing.dispose();
      above?.material.dispose();
    },
  };
}

/** The mark over a teammate: their agent in a ring of the team's colour, or a plain dot. */
export function teammateMark(color: string, icon: HTMLImageElement | undefined): THREE.Texture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, icon ? size / 2 - 4 : size / 6, 0, Math.PI * 2);
  ctx.fillStyle = icon ? '#0b1014' : color;
  ctx.fill();
  if (icon) {
    ctx.save();
    ctx.clip();
    ctx.drawImage(icon, 4, 4, size - 8, size - 8);
    ctx.restore();
    ctx.strokeStyle = color;
    ctx.lineWidth = 6;
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
