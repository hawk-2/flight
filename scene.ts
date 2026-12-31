import * as THREE from 'three';
import { mountTracers, wallsOf } from './tracers';
import { mountUtility, type UtilitySource } from './utility-3d';
import { toThree, viewDirection } from '@roost/match/coords';
import { duelColors, playerColor } from './inset';
import { mountBody, teammateMark, type Body } from './body';
import { loadMap, savesData } from './map/detail';
import { createSky, DAYLIGHT, lightMap, setLit, type Lit, type MapLight } from './map/light';
import { detailUrl, geometryUrl, loadGeometry } from '@roost/match/geometry';
import { standInMap, type StandInSource } from './map/stand-in-map';
import { DEAD_MS, deathOf } from './motion';
import type { DuelEnd } from './duel';
import { FLOOR_DROP } from './target';
import { sampleTrack } from '@roost/match/track';
import type { Bystander, DuelClip, Vec3 } from '@roost/match/types';
import { mountViewmodel } from './viewmodel';

/** glTF maps are in metres; the scene is in game centimetres. */
const CM_PER_METRE = 100;
export const EFFECT_MS = 150; // how long shot rays and hit markers stay visible
/** The game's vertical field of view: 103 degrees across a 16:9 screen. */
const FIELD_OF_VIEW = 70.53;
/** How far from the eye the player's own tracers start, in cm. */
const MUZZLE_DEPTH = 90;
const SKY = 0x33434f;
/** Where the eyes of a player who died end up: in cm above the floor, tipped over, after so long. */
const LYING_EYE = 35;
const FALL_ROLL = 0.9;
const FALL_MS = 650;
/** How long to keep going after a clip ends with a death. */
export const AFTER_MS = DEAD_MS - 100;
const EYE_ABOVE_FLOOR = 170;
const DAY_SKY = 0xb9d3e2;
const HIGH_SKY = 0x5d93c4;

export interface RenderOptions {
  xray: boolean;
  /** Draw everyone else where they were this many ms earlier (peeker's advantage). */
  opponentDelayMs: number;
  /** Magnifies around the crosshair. 1 when left out. */
  zoom?: number;
  /** The player's own sights, 0 from the hip to 1. */
  sights?: number;
  /** A sniper's scope hides the gun. */
  scope?: boolean;
  /** How long the picture has gone on after the clip's end, in ms, to show the death. */
  after?: number;
}

/** What the players end up standing in: the game's own map, its gray boxes, the simplified map, or a floor grid when there is neither. */
export type MapKind = 'detail' | 'mesh' | 'stand-in' | 'grid';

const vector = (v: Vec3) => new THREE.Vector3(v.x, v.y, v.z);

export function createScene(container: HTMLElement, clip: DuelClip, standIn: StandInSource = { layer: null, terrain: null }, abilities: UtilitySource = {}, icons?: ReadonlyMap<string, HTMLImageElement>, end: DuelEnd | null = null) {
  const subjectTrack = clip.tracks[clip.subject_id];
  const opponentTrack = clip.tracks[clip.opponent_id];
  if (!subjectTrack?.t_ms.length || !opponentTrack?.t_ms.length) {
    throw new Error('The subject or opponent has no movement track.');
  }

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  container.append(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY);
  const camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, 5, 50000);
  // A bright sky, dark ground and a sun off to one side, so walls facing different ways look different.
  const ambient = new THREE.HemisphereLight(0xc4d4e2, 0x2b3640, 1.5);
  scene.add(ambient);
  const sun = new THREE.DirectionalLight(0xfff6ea, 1.5);
  sun.position.set(0.8, 1, 0.35);
  scene.add(sun);
  scene.fog = new THREE.Fog(SKY, 2500, 9000);

  // A floor grid shows until the map arrives, and stays when there is none.
  const first = sampleTrack(subjectTrack, clip.start_ms)!;
  const grid = new THREE.GridHelper(20000, 100, 0x8697a3, 0x596b77);
  const floor = toThree({ ...first.position, z: first.position.z - FLOOR_DROP });
  grid.position.set(floor.x, floor.y, floor.z);
  scene.add(grid);
  const effects = new THREE.Group();
  scene.add(effects);
  const tracers = mountTracers(effects, clip);
  const plain = savesData();
  let map: THREE.Object3D | null = null;
  let light: MapLight | null = null;
  const sky = createSky(new THREE.Color(DAY_SKY), new THREE.Color(HIGH_SKY));
  let disposed = false;
  function show(object: THREE.Object3D): void {
    if (map) scene.remove(map);
    map = object;
    scene.add(map);
    grid.visible = false;
  }
  async function addMap(): Promise<MapKind> {
    // The simplified map needs no download, so it holds the place of the game's own.
    const simple = standInMap(standIn);
    if (simple) show(simple.clone());
    const detail = plain ? null : await loadMap(detailUrl(clip.map), renderer).catch(() => null);
    if (disposed) return 'grid';
    if (detail) {
      light = lightMap(detail.scene);
      const textured = detail.scene.clone();
      textured.scale.setScalar(CM_PER_METRE);
      show(textured);
      tracers.setWalls(wallsOf(textured));
      // Textured walls are darker than gray boxes, so they get daylight.
      ambient.color.set(0xf2f7ff);
      ambient.groundColor.set(0x9a8f80);
      ambient.intensity = 3.6;
      sun.intensity = 2.6;
      scene.background = new THREE.Color(DAY_SKY);
      scene.fog = new THREE.Fog(DAY_SKY, 5000, 22000);
      scene.add(sky);
      return 'detail';
    }
    const url = geometryUrl(clip.map);
    const real = url ? await loadGeometry(url) : null;
    if (disposed) return 'grid';
    if (real) {
      const boxes = real.clone();
      show(boxes);
      tracers.setWalls(wallsOf(boxes));
    }
    return real ? 'mesh' : simple ? 'stand-in' : 'grid';
  }
  const mapKind = addMap();

  /** Someone outside the duel who died in it. How they were hit isn't in the clip, so they take a shot from the front. */
  const fallOf = ({ alive, track }: Bystander) => {
    const until = alive.at(-1)?.[1];
    return until !== undefined && until < track.t_ms.at(-1)! ? { t_ms: until, clip: 'deathBodyFrontLG' } : null;
  };
  const mineEnds = end?.victim_id === clip.subject_id ? end.t_ms : null;

  // The opponent, then everyone else who was there.
  const shots = [...clip.shots, ...(clip.other_shots ?? [])];
  const player = (id: string) => clip.players.find(p => p.player_id === id) ?? { player_id: id, agent: null, team: 'unknown' };
  const mine = player(clip.subject_id).team;
  const marks: THREE.Texture[] = [];
  const opponent = mountBody(scene, { player: player(clip.opponent_id), track: opponentTrack, gear: { held: clip.held, zoomed: clip.zoomed, reloading: clip.reloading, shots }, color: duelColors(clip)[1], death: deathOf(clip, clip.opponent_id, end) });
  const bodies = new Map<string, Body>([[clip.opponent_id, opponent]]);
  for (const other of clip.others ?? []) {
    const { player_id, team } = other.player;
    const color = playerColor(team);
    const mark = team === mine && team !== 'unknown' ? teammateMark(color, icons?.get(player_id)) : null;
    if (mark) marks.push(mark);
    bodies.set(player_id, mountBody(scene, { player: other.player, track: other.track, gear: { held: { [player_id]: other.held }, reloading: clip.reloading, shots }, color, mark, alive: other.alive, death: fallOf(other) }));
  }
  // The opponent's model comes first: they are who the duel is about.
  const figureReady = plain ? Promise.resolve() : opponent.load(renderer);
  const everyoneReady = figureReady.then(async () => {
    if (!plain && !disposed) await Promise.all([...bodies.values()].filter(body => body !== opponent).map(body => body.load(renderer)));
  });
  const hands = plain ? null : mountViewmodel(renderer, clip);
  const hitMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const hitGeometry = new THREE.SphereGeometry(5, 8, 6);

  const utility = mountUtility(scene, clip, abilities, renderer, plain);
  // A hit on the viewer lands on the camera, so the page shows that one instead.
  const hits = clip.hits.filter(hit => hit.impact && hit.victim_id !== clip.subject_id).map(hit => {
    const marker = new THREE.Mesh(hitGeometry, hitMaterial);
    marker.position.copy(vector(toThree(hit.impact!)));
    effects.add(marker);
    return { time: hit.t_ms, object: marker };
  });

  const view = new THREE.Frustum();

  const lightAt = (feet: THREE.Vector3) => light?.probes.near(feet) ?? DAYLIGHT;
  const shine = (lit: Lit, feet: THREE.Vector3) => setLit(lit, lightAt(feet), camera);

  function render(clock: number, options: RenderOptions): void {
    const after = options.after ?? 0;
    const time = clock + after;
    const dead = mineEnds !== null && time > mineEnds ? THREE.MathUtils.smoothstep(time - mineEnds, 0, FALL_MS) : 0;
    const subject = sampleTrack(subjectTrack, dead ? mineEnds! : time)!;
    const eye = THREE.MathUtils.lerp(subject.eyeHeight, LYING_EYE - FLOOR_DROP, dead);
    camera.position.copy(vector(toThree({ ...subject.position, z: subject.position.z + eye })));
    camera.lookAt(camera.position.clone().add(vector(viewDirection(subject.yaw, subject.pitch * (1 - dead)))));
    if (dead) camera.rotateZ(dead * FALL_ROLL);
    sky.position.copy(camera.position);
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width && height) {
      camera.aspect = width / height;
      camera.zoom = options.zoom ?? 1;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      const mine = hands?.muzzle(time, camera.aspect, options.sights);
      const myMuzzle = mine
        ? camera.position.clone().addScaledVector(new THREE.Vector3(mine.x, mine.y, 0.5).unproject(camera).sub(camera.position).normalize(), MUZZLE_DEPTH)
        : null;
      tracers.update(time, width, height, shot => (shot.player_id === clip.subject_id ? myMuzzle?.clone() ?? null : bodies.get(shot.player_id)?.muzzle(shot, options.opponentDelayMs) ?? null));
    }

    view.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const body of bodies.values()) body.draw({ time, delayMs: options.opponentDelayMs, xray: options.xray, camera, view, height, probes: light?.probes });

    utility.update(time, options.xray, shine);
    for (const effect of hits) {
      effect.object.visible = time >= effect.time && time < effect.time + EFFECT_MS;
    }

    if (width && height) {
      renderer.setSize(width, height, false);
      renderer.render(scene, camera);
      if (hands && !options.scope && !dead) {
        hands.shine(lightAt(new THREE.Vector3(camera.position.x, camera.position.y - EYE_ABOVE_FLOOR, camera.position.z)), camera);
        hands.draw(time, camera.aspect, options.sights);
      }
    }
  }

  /** Where a place in the world is on the container, in pixels. Null behind the camera. Call after `render`. */
  function screen(place: Vec3): { x: number; y: number } | null {
    const point = vector(toThree(place)).applyMatrix4(camera.matrixWorldInverse);
    if (point.z >= -camera.near) return null;
    point.applyMatrix4(camera.projectionMatrix);
    return { x: ((point.x + 1) / 2) * container.clientWidth, y: ((1 - point.y) / 2) * container.clientHeight };
  }

  function dispose(): void {
    disposed = true;
    for (const body of bodies.values()) body.dispose();
    for (const mark of marks) mark.dispose();
    scene.traverse(object => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    // The map is shared between duels. This frees this renderer's copy; the next one uploads its own.
    map?.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      for (const material of [object.material].flat()) {
        material.map?.dispose();
        material.dispose();
      }
    });
    for (const picture of light?.pictures ?? []) picture.dispose();
    (sky.material as THREE.Material).dispose();
    sky.geometry.dispose();
    hitMaterial.dispose();
    tracers.dispose();
    hands?.dispose();
    utility.dispose();
    renderer.dispose();
    renderer.forceContextLoss(); // browsers only allow a few contexts, and each duel opens one
    renderer.domElement.remove();
  }

  return { render, screen, dispose, mapKind, figureReady, everyoneReady, handsReady: hands?.ready ?? Promise.resolve(), sighted: (time: number) => hands?.sighted(time) ?? false };
}
