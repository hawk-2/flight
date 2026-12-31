/** Abilities in the 3D view: smokes and walls that hide what is behind them, burning ground, flights, flashes and summons. */
import * as THREE from 'three';
import { abilityAsset, type Catalog } from '@roost/match/catalog';
import { toThree } from '@roost/match/coords';
import { goneAt, guessed, isOn, POP_MS, popAge, poseAt, utilityColor } from './map/utility';
import { BODIES, bird } from './abilities/bodies';
import { lookOf, placed, surfaceOf, type Look, type Surface, type SurfaceOptions } from './abilities/looks';
import { glowTexture, mountPatterns } from './abilities/textures';
import { loadFigure, type Figure } from './figure';
import { createLit, type Lit } from './map/light';
import { mixFor } from './motion';
import { createTarget, faceYaw } from './target';
import type { Sample } from '@roost/match/track';
import type { DuelClip, Player, Utility, UtilityItem } from '@roost/match/types';

export interface UtilitySource { utility?: Utility | null; catalog?: Catalog; players?: readonly Player[] }

interface Piece { item: UtilityItem; until: number; object: THREE.Object3D; update?(time: number, shine?: Shine): void }

/** Off the ground a little, so it doesn't flicker with the floor. */
const LIFT = 4;
const ICON_CM = 34;
const OPEN_MS = 300;
/** A blast with no published size. */
const BLAST_CM = 300;
/** A burst is a bright ball this wide at its widest. */
const POP_CM = 260;
const XRAY_OPACITY = 0.18;

type Spot = readonly [x: number, y: number, z: number];
/** Abilities that set the ground on fire. */
const FLAMES = new Set(['Hot Hands', 'Incendiary']);
/** Walls recorded at one height all along, although the ground drops under them. They run on down until the ground hides them. */
const FLAT = new Set(['High Tide']);
const UNDER_CM = 400;
const FLAME_WIDE = 150;
const FLAME_TALL = 120;
/** The replay doesn't say what a decoy holds. */
const DECOY_GUN = 'Vandal';
/** Ground covered by one round of the decoy's steps, in cm. */
const DECOY_STRIDE = 324;

/** Lights something as the place it's at is lit. */
export type Shine = (lit: Lit, feet: THREE.Vector3) => void;
export interface UtilityScene { update(time: number, xray: boolean, shine?: Shine): void; ready: Promise<unknown>; dispose(): void }

/** `plain` is for visitors who save data: no downloads, so stand-in patterns. */
export function mountUtility(parent: THREE.Object3D, clip: DuelClip, { utility, catalog, players = [] }: UtilitySource, renderer: THREE.WebGLRenderer, plain: boolean): UtilityScene {
  const group = new THREE.Group();
  parent.add(group);
  const patterns = mountPatterns(renderer, plain);
  const waiting: Promise<unknown>[] = [patterns.ready];
  const figures: Figure[] = [];
  let disposed = false;
  /** Painted surfaces, with the moment each one starts moving. */
  const painted = new Map<Surface, number>();
  const halo = glowTexture();
  const materials = new Set<THREE.Material>();
  const textures = new Map<string, THREE.Texture>();
  /** How see-through each surface is before x-ray. */
  const solid = new Map<THREE.Material, number>();

  const keep = <M extends THREE.Material>(material: M): M => {
    materials.add(material);
    return material;
  };
  const paint = (item: UtilityItem, look: Look, options?: SurfaceOptions): Surface => {
    const material = keep(surfaceOf(look, patterns, options));
    painted.set(material, item.start_ms);
    solid.set(material, look.opacity ?? 1);
    return material;
  };
  /** A light with a soft edge. */
  const shine = (color: string, size: number): THREE.Sprite => {
    const sprite = new THREE.Sprite(keep(new THREE.SpriteMaterial({ map: halo, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })));
    sprite.scale.setScalar(size);
    return sprite;
  };
  const surface = (color: string, opacity: number) => {
    const material = keep(new THREE.MeshStandardMaterial({ color, roughness: 1, side: THREE.DoubleSide, transparent: opacity < 1, opacity, depthWrite: opacity === 1 }));
    solid.set(material, opacity);
    return material;
  };
  const glow = (color: string, opacity = 1) => keep(new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, fog: false, side: THREE.DoubleSide }));

  const icon = (item: UtilityItem): THREE.Sprite | null => {
    const agent = players.find(p => p.player_id === item.player_id)?.agent;
    const src = catalog && abilityAsset(catalog, agent, item.slot)?.icon;
    if (!src) return null;
    let texture = textures.get(src);
    if (!texture) {
      texture = new THREE.TextureLoader().load(src);
      texture.colorSpace = THREE.SRGBColorSpace;
      textures.set(src, texture);
    }
    const sprite = new THREE.Sprite(keep(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, fog: false })));
    sprite.scale.setScalar(ICON_CM);
    return sprite;
  };

  const place = (object: THREE.Object3D, at: { x: number; y: number; z: number }) => {
    const p = toThree(at);
    object.position.set(p.x, p.y, p.z);
  };

  const pieces: Piece[] = [];
  for (const item of utility?.items ?? []) {
    const until = goneAt(item);
    if (until <= clip.start_ms || item.start_ms > clip.end_ms) continue;
    const piece = build(item);
    if (!piece) continue;
    piece.object.visible = false;
    group.add(piece.object);
    pieces.push({ item, until, ...piece });
  }

  function build(item: UtilityItem): Omit<Piece, 'item' | 'until'> | null {
    const color = utilityColor(item);
    if (item.line) return ribbon(item);
    if (item.size) return block(item);
    if (item.cells) return ground(item);
    switch (item.kind) {
      case 'smoke': return ball(item);
      case 'fire': case 'field': return item.radius ? disc(item, color) : marker(item);
      case 'blast': return blast(item, color);
      case 'projectile': case 'flash': return flight(item, color);
      case 'summon': return summon(item, color);
      default: return marker(item);
    }
  }

  function ball(item: UtilityItem): Omit<Piece, 'item' | 'until'> {
    const radius = item.radius ?? BLAST_CM;
    const metres = radius / 100;
    const around = 2 * Math.PI * metres;
    const geometry = new THREE.SphereGeometry(radius, 64, 40);
    const uv = geometry.getAttribute('uv');
    placed(geometry, i => [uv.getX(i) * around, uv.getY(i) * Math.PI * metres]);
    const mesh = new THREE.Mesh(geometry, paint(item, lookOf(item), { around }));
    place(mesh, item.at);
    return { object: mesh, update: time => mesh.scale.setScalar(Math.max(0.05, Math.min(1, (time - item.start_ms) / OPEN_MS, (item.end_ms - time) / OPEN_MS))) };
  }

  function disc(item: UtilityItem, color: string): Omit<Piece, 'item' | 'until'> {
    const object = new THREE.Group();
    const radius = item.radius!;
    const floor = new THREE.CircleGeometry(radius, 64).rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(placed(floor, (i, p) => [p.getX(i) / 100, p.getZ(i) / 100]), paint(item, { ...lookOf(item), opacity: 0.8 }, { disc: radius / 100 }));
    mesh.position.y = LIFT;
    object.add(mesh);
    if (item.kind === 'fire' && FLAMES.has(item.ability)) {
      // A spiral covers a circle evenly.
      const count = Math.round((radius / 100) ** 2 * 3);
      const spots = Array.from({ length: count }, (_, i): Spot => {
        const far = radius * 0.95 * Math.sqrt((i + 0.5) / count);
        return [far * Math.cos(i * 2.39996), 0, far * Math.sin(i * 2.39996)];
      });
      object.add(flames(item, spots).object);
    } else {
      // Only a guessed size is broken up.
      const rim = new THREE.Mesh(new THREE.RingGeometry(radius - 8, radius, 48, 1).rotateX(-Math.PI / 2), glow(color, guessed(item) ? 0.3 : 0.9));
      rim.position.y = LIFT + 1;
      object.add(rim);
    }
    place(object, item.at);
    return { object };
  }

  /** Tongues of fire standing on the ground, each two crossed cards. `show` lights the first few. */
  function flames(item: UtilityItem, spots: readonly Spot[]): { object: THREE.Mesh; show(count: number): void } {
    const points: number[] = [];
    const places: number[] = [];
    const sides: number[] = [];
    spots.forEach(([x, y, z], i) => {
      for (const turn of [i * 1.3, i * 1.3 + Math.PI / 2]) {
        const [dx, dz] = [(Math.cos(turn) * FLAME_WIDE) / 2, (Math.sin(turn) * FLAME_WIDE) / 2];
        for (const [side, up] of [[-1, 0], [1, 0], [1, 1], [-1, 0], [1, 1], [-1, 1]]) {
          points.push(x + side * dx, y + up * FLAME_TALL, z + side * dz);
          places.push(i * 0.37 + turn + (side * FLAME_WIDE) / 200, (up * FLAME_TALL) / 100);
          sides.push(side, up);
        }
      }
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    geometry.setAttribute('place', new THREE.Float32BufferAttribute(places, 2));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(sides, 2));
    geometry.computeVertexNormals();
    return { object: new THREE.Mesh(geometry, paint(item, lookOf(item), { tall: FLAME_TALL / 100, card: true })), show: count => geometry.setDrawRange(0, count * 12) };
  }

  /** The ground as the replay has it, one patch at a time as it spreads. */
  function ground(item: UtilityItem): Omit<Piece, 'item' | 'until'> {
    const cells = [...item.cells!].sort((a, b) => a.t_ms - b.t_ms);
    const points: number[] = [];
    const ends = cells.map(cell => {
      const at = (i: number) => [cell.hull[i][0], cell.z + LIFT, cell.hull[i][1]];
      // The outlines are convex, so a fan fills them.
      for (let i = 2; i < cell.hull.length; i++) points.push(...at(0), ...at(i - 1), ...at(i));
      return points.length / 3;
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    geometry.computeVertexNormals();
    placed(geometry, (i, p) => [p.getX(i) / 100, p.getZ(i) / 100]);
    const object = new THREE.Group();
    object.add(new THREE.Mesh(geometry, paint(item, { ...lookOf(item), opacity: 0.85 })));
    const spots: Spot[] = [];
    const lit: number[] = [];
    if (FLAMES.has(item.ability)) for (const cell of cells) {
      const middle = (axis: 0 | 1) => cell.hull.reduce((sum, corner) => sum + corner[axis], 0) / cell.hull.length;
      const spot: Spot = [middle(0), cell.z, middle(1)];
      if (spots.some(other => Math.hypot(other[0] - spot[0], other[2] - spot[2]) < FLAME_WIDE * 0.4)) continue;
      spots.push(spot);
      lit.push(cell.t_ms);
    }
    const fire = spots.length ? flames(item, spots) : null;
    if (fire) object.add(fire.object);
    return {
      object,
      update: time => {
        geometry.setDrawRange(0, ends[cells.filter(cell => cell.t_ms <= time).length - 1] ?? 0);
        fire?.show(lit.filter(t => t <= time).length);
      },
    };
  }

  /** A wall along its points, as tall as the ability's wall is. */
  function ribbon(item: UtilityItem): Omit<Piece, 'item' | 'until'> {
    const line = item.line!;
    const height = item.height ?? 300;
    const under = FLAT.has(item.ability) ? UNDER_CM : 0;
    const points: number[] = [];
    const places: number[] = [];
    let along = 0;
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]];
      const next = along + Math.hypot(b[1] - a[1], b[2] - a[2]) / 100;
      for (const [p, far, up] of [[a, along, -under], [b, next, -under], [b, next, height], [a, along, -under], [b, next, height], [a, along, height]] as const) {
        points.push(p[1], p[3] + up, p[2]);
        places.push(far, (up + under) / 100);
      }
      along = next;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    geometry.setAttribute('place', new THREE.Float32BufferAttribute(places, 2));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, paint(item, lookOf(item), { tall: (height + under) / 100 }));
    return {
      object: mesh,
      update: time => geometry.setDrawRange(0, isOn(item, time) ? 6 * Math.max(0, line.filter(p => p[0] <= time).length - 1) : 0),
    };
  }

  /** One block of Sage's wall: ice with cut faces. */
  function block(item: UtilityItem): Omit<Piece, 'item' | 'until'> {
    const [width, thick, height] = item.size!;
    const ice = new THREE.BoxGeometry(thick, height, width, 2, 5, 5).translate(0, height / 2, 0);
    const corner = ice.getAttribute('position');
    for (let i = 0; i < corner.count; i++) {
      const [x, y, z] = [corner.getX(i), corner.getY(i), corner.getZ(i)];
      // The same corner of two faces has to move the same way, so the shift comes from where it is.
      const shift = Math.sin(y * 0.071 + z * 0.093 + item.at.x) * Math.cos(z * 0.057 - y * 0.041 + item.at.y);
      const inside = Math.abs(z) < width / 2 - 1;
      corner.setX(i, x * (1 + 0.3 * shift));
      if (y > height - 1) corner.setY(i, y - (inside ? 8 : 26) - 10 * shift);
    }
    const cut = ice.toNonIndexed();
    cut.computeVertexNormals();
    placed(cut, (i, p) => [(p.getZ(i) + p.getX(i)) / 100 + item.at.x, p.getY(i) / 100]);
    ice.dispose();
    const mesh = new THREE.Mesh(cut, paint(item, lookOf(item)));
    place(mesh, item.at);
    faceYaw(mesh, item.yaw ?? 0);
    return { object: mesh, update: time => mesh.scale.setY(Math.max(0.05, Math.min(1, (time - item.start_ms) / OPEN_MS))) };
  }

  function blast(item: UtilityItem, color: string): Omit<Piece, 'item' | 'until'> {
    const material = glow(color, 0.3);
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(item.radius ?? BLAST_CM, 32, 20), material);
    place(mesh, item.at);
    return {
      object: mesh,
      update: time => {
        const age = (time - item.start_ms) / Math.max(1, item.end_ms - item.start_ms);
        mesh.scale.setScalar(Math.min(1, 0.2 + 2 * age));
        material.opacity = 0.35 * (1 - age);
      },
    };
  }

  /** Something thrown, and the light if it is a flash. */
  function flight(item: UtilityItem, color: string): Omit<Piece, 'item' | 'until'> {
    const object = new THREE.Group();
    const thing = new THREE.Group();
    const hawk = item.ability === 'Guiding Light' ? bird(paint(item, BODIES.Trailblazer.look), glow(BODIES.Trailblazer.light)) : null;
    thing.add(hawk?.object ?? new THREE.Mesh(new THREE.SphereGeometry(5, 16, 12), glow('#ffffff')), shine(color, hawk ? 60 : 46));
    const burst = shine('#ffffff', POP_CM * 2);
    object.add(thing, burst);
    return {
      object,
      update: time => {
        const pose = poseAt(item, item.pop_ms !== undefined ? Math.min(time, item.pop_ms) : time);
        place(object, pose);
        faceYaw(object, pose.yaw);
        hawk?.stride?.(time, 0);
        const age = popAge(item, time);
        burst.visible = age !== null;
        thing.visible = item.pop_ms === undefined || time < item.pop_ms;
        if (age === null) return;
        burst.scale.setScalar(POP_CM * 2 * (0.4 + 0.6 * age));
        burst.material.opacity = 1 - age;
      },
    };
  }

  function summon(item: UtilityItem, color: string): Omit<Piece, 'item' | 'until'> {
    const object = new THREE.Group();
    if (item.ability === 'FAKEOUT') return decoy(item, object);
    const kind = BODIES[item.ability];
    const body = kind?.build({ skin: paint(item, kind.look), light: glow(kind.light), metal: surface('#4a5258', 1) });
    if (body) object.add(body.object);
    const label = icon(item);
    if (label) {
      label.position.y = body?.top ?? 0;
      object.add(label);
    } else if (!body) object.add(new THREE.Mesh(new THREE.OctahedronGeometry(18), surface(color, 1)));
    return {
      object,
      update: time => {
        const pose = poseAt(item, time);
        place(object, pose);
        faceYaw(object, pose.yaw);
        body?.stride?.(time, speedAt(item, time));
      },
    };
  }

  const speedAt = (item: UtilityItem, time: number): number => {
    const [now, before] = [poseAt(item, time), poseAt(item, Math.max(item.start_ms, time - 100))];
    return Math.hypot(now.x - before.x, now.y - before.y) * 10;
  };

  /** Yoru's decoy is a copy of Yoru, so it gets the agent's own model. The icon tells it from the real one. */
  function decoy(item: UtilityItem, object: THREE.Group): Omit<Piece, 'item' | 'until'> {
    const label = icon(item);
    if (label) {
      label.position.y = 120;
      object.add(label);
    }
    let figure: Figure | null = null;
    const lit = createLit();
    if (!plain) waiting.push(loadFigure('Yoru', [DECOY_GUN], renderer, lit).catch(() => null).then(loaded => {
      if (disposed) return loaded?.dispose();
      if (!loaded) return;
      figure = loaded;
      figures.push(loaded);
      object.add(loaded.object);
    }));
    const still = createTarget(surface(utilityColor(item), 1));
    object.add(still);
    const sample = (time: number): Sample => {
      const { x, y, z, yaw } = poseAt(item, time);
      return { position: { x, y, z }, yaw, pitch: 0, eyeHeight: 76 };
    };
    return {
      object,
      update: (time, shine) => {
        const now = sample(time);
        place(object, now.position);
        faceYaw(object, now.yaw);
        still.visible = !figure;
        shine?.(lit, object.position);
        const speed = speedAt(item, time);
        const mix = mixFor({ speed, heading: 0, crouch: 0, aim: 0 });
        figure?.pose({ now, mix, step: (((time - item.start_ms) * speed) / 1000 / DECOY_STRIDE) % 1, sinceAir: 0, crouch: 0, kick: 0, reload: null }, DECOY_GUN);
      },
    };
  }

  /** Traps and anything without a shape of its own: the ability's icon where it is. */
  function marker(item: UtilityItem): Omit<Piece, 'item' | 'until'> {
    const object = icon(item) ?? new THREE.Mesh(new THREE.OctahedronGeometry(10), surface(utilityColor(item), 1));
    place(object, item.at);
    return { object };
  }

  return {
    ready: Promise.all(waiting),
    update(time, xray, shine) {
      for (const [material, start] of painted) material.uniforms.seconds.value = (time - start) / 1000;
      for (const [material, opacity] of solid) {
        const wanted = xray ? Math.min(opacity, XRAY_OPACITY) : opacity;
        if (material.opacity === wanted) continue;
        material.opacity = wanted;
        if (material instanceof THREE.ShaderMaterial) material.uniforms.opacity.value = wanted;
        material.transparent = wanted < 1;
        material.depthWrite = wanted === 1;
        material.needsUpdate = true;
      }
      for (const { item, until, object, update } of pieces) {
        object.visible = time >= item.start_ms && time < until;
        if (object.visible) update?.(time, shine);
      }
    },
    dispose() {
      disposed = true;
      for (const figure of figures) figure.dispose();
      patterns.dispose();
      halo.dispose();
      for (const material of materials) material.dispose();
      for (const texture of textures.values()) texture.dispose();
    },
  };
}
