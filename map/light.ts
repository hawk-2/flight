/**
 * The game's own lighting. A textured map carries it as two pictures: how much light falls on every
 * surface, and mostly from which side. Players are lit by what falls on the floor they stand on.
 */
import * as THREE from 'three';

/** The map file keeps its light on a triangle without size, so that a map stays one file. */
const HOLDER = 'baked-light';
/** Per copy of a repeated part: the scale and offset of its piece of the light picture. */
export const LIGHT_PLACE = '_LM';
const BYTES_PER_PROBE = 12;
/** Probes are stored in steps of 2 cm. */
const PROBE_CM = 2;
const CELL_CM = 200;

interface Stored {
  /** What white in the light picture stands for. */
  scale: number;
  /** The direction picture goes from minus this to this. */
  range: number;
  probes?: { count: number; data: string };
}

/** The light at one place: its colour, and the direction it mostly comes from (as in the direction picture). */
export interface Light {
  color: THREE.Vector3;
  from: THREE.Vector3;
}

/** Plain daylight, for where the map has none of its own. */
export const DAYLIGHT: Light = { color: new THREE.Vector3(2.6, 2.7, 2.9), from: new THREE.Vector3(0.06, 0.16, 0.08) };

const LIGHT = /* glsl */ `
/** Light on a surface that faces n, times pi. The 0.28 is the constant of the first spherical harmonic. */
vec3 litBy(vec3 color, vec3 from, vec3 n) {
  return color * max(0.03, dot(from, n.zyx) + 0.28209479) / 0.28209479;
}
/** Bright surfaces are held back, then the film curve: how the game's look was matched by openVaim. */
vec3 filmed(vec3 c) {
  float over = max(dot(c, vec3(0.2126, 0.7152, 0.0722)) - 0.25, 0.0);
  c *= 1.0 - 0.75 * over / (over + 0.25);
  c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * (c / 0.6);
  vec3 a = c * (c + 0.0245786) - 0.000090537;
  vec3 b = c * (c * 0.983729 + 0.4329510) + 0.238081;
  return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * (a / b), 0.0, 1.0);
}`;

const swap = (source: string, chunk: string, by: string) => source.replace(`#include <${chunk}>`, by);

/** A wall or floor lit by the map's light pictures. Cheap: no lamp is worked out for it. */
function litSurface(from: THREE.MeshStandardMaterial, pictures: { [name: string]: THREE.IUniform }, instanced: boolean): THREE.MeshBasicMaterial {
  const surface = new THREE.MeshBasicMaterial({
    name: from.name, map: from.map, color: from.color, side: from.side, vertexColors: from.vertexColors,
    transparent: from.transparent, opacity: from.opacity, alphaTest: from.alphaTest, depthWrite: from.depthWrite,
  });
  const least = { value: from.emissive.clone() };
  surface.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, pictures, { least });
    shader.vertexShader = swap(swap(shader.vertexShader, 'common', `#include <common>
      attribute vec2 uv1;
      ${instanced ? `attribute vec4 ${LIGHT_PLACE};` : ''}
      varying vec2 vLightUv;
      varying vec3 vFacing;`), 'begin_vertex', `#include <begin_vertex>
      vLightUv = ${instanced ? `uv1 * ${LIGHT_PLACE}.xy + ${LIGHT_PLACE}.zw` : 'uv1'};
      vFacing = normal;
      #ifdef USE_INSTANCING
        mat3 turned = mat3(instanceMatrix);
        vFacing = turned * (vFacing / vec3(dot(turned[0], turned[0]), dot(turned[1], turned[1]), dot(turned[2], turned[2])));
      #endif
      vFacing = mat3(modelMatrix) * vFacing;`);
    shader.fragmentShader = swap(swap(swap(shader.fragmentShader, 'common', `#include <common>
      uniform sampler2D lightPicture;
      uniform sampler2D directionPicture;
      uniform vec2 lightScale;
      uniform vec3 least;
      varying vec2 vLightUv;
      varying vec3 vFacing;
      ${LIGHT}`), 'aomap_fragment', `
      vec3 facing = normalize(vFacing) * (gl_FrontFacing ? 1.0 : -1.0);
      vec3 from = texture2D(directionPicture, vLightUv).rgb * (2.0 * lightScale.y) - lightScale.y;
      #ifdef USE_ALPHATEST
        // Leaves let light through, so they are as bright from behind.
        if (dot(from, facing.zyx) < 0.0) facing = -facing;
      #endif
      reflectedLight.indirectDiffuse = litBy(texture2D(lightPicture, vLightUv).rgb * lightScale.x, from, facing) * RECIPROCAL_PI + least;`),
    'tonemapping_fragment', 'gl_FragColor.rgb = filmed(gl_FragColor.rgb);');
  };
  surface.customProgramCacheKey = () => (instanced ? 'lit-instanced' : 'lit');
  return surface;
}

/** Dirt and shade drawn over a wall: it only darkens what's behind it. */
function stain(from: THREE.MeshStandardMaterial): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({
    name: from.name, map: from.map, color: from.color, side: from.side,
    transparent: true, depthWrite: false, fog: false, blending: THREE.MultiplyBlending, premultipliedAlpha: true,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });
  material.onBeforeCompile = shader => {
    shader.fragmentShader = swap(shader.fragmentShader, 'opaque_fragment', 'gl_FragColor = vec4(mix(vec3(1.0), outgoingLight, diffuseColor.a), 1.0);');
  };
  material.customProgramCacheKey = () => 'stain';
  return material;
}

/** The light on the floor, about one reading per metre of it. */
export class Probes {
  private readonly cells = new Map<string, (Light & { at: THREE.Vector3 })[]>();

  constructor({ scale, range, probes }: Stored) {
    if (!probes) return;
    const bytes = Uint8Array.from(atob(probes.data), c => c.charCodeAt(0));
    const view = new DataView(bytes.buffer);
    const color = new THREE.Color();
    for (let i = 0; i < probes.count; i++) {
      const o = i * BYTES_PER_PROBE;
      const at = new THREE.Vector3(view.getInt16(o, true), view.getInt16(o + 2, true), view.getInt16(o + 4, true)).multiplyScalar(PROBE_CM);
      color.setRGB(bytes[o + 6] / 255, bytes[o + 7] / 255, bytes[o + 8] / 255, THREE.SRGBColorSpace);
      const key = this.key(at.x, at.z);
      const list = this.cells.get(key) ?? [];
      this.cells.set(key, list);
      list.push({
        at, color: new THREE.Vector3(color.r, color.g, color.b).multiplyScalar(scale),
        from: new THREE.Vector3(bytes[o + 9], bytes[o + 10], bytes[o + 11]).multiplyScalar((2 * range) / 255).subScalar(range),
      });
    }
  }

  private key(x: number, z: number, dx = 0, dz = 0): string {
    return `${Math.floor(x / CELL_CM) + dx},${Math.floor(z / CELL_CM) + dz}`;
  }

  /** The light around feet standing at a place in the scene. Null where nothing was read nearby. */
  near(feet: THREE.Vector3): Light | null {
    const color = new THREE.Vector3();
    const from = new THREE.Vector3();
    let total = 0;
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      for (const probe of this.cells.get(this.key(feet.x, feet.z, dx, dz)) ?? []) {
        // Another floor above or below counts for little.
        const far = Math.hypot(probe.at.x - feet.x, (probe.at.y - feet.y) * 3, probe.at.z - feet.z) / CELL_CM;
        const weight = Math.max(0, 1 - far) ** 2;
        color.addScaledVector(probe.color, weight);
        from.addScaledVector(probe.from, weight);
        total += weight;
      }
    }
    return total > 0 ? { color: color.divideScalar(total), from: from.divideScalar(total) } : null;
  }
}

export interface MapLight {
  probes: Probes;
  pictures: THREE.Texture[];
}

const prepared = new WeakMap<THREE.Object3D, MapLight | null>();

/** Gives a freshly loaded map its own lighting. Null for a map file without any. Safe to call again. */
export function lightMap(map: THREE.Object3D): MapLight | null {
  const done = prepared.get(map);
  if (done !== undefined) return done;
  const holder = map.getObjectByName(HOLDER) as THREE.Mesh | undefined;
  const material = holder?.material as THREE.MeshStandardMaterial | undefined;
  if (!holder || !material?.map || !material.aoMap) {
    prepared.set(map, null);
    return null;
  }
  holder.removeFromParent();
  const stored = material.userData as Stored;
  const pictures = [material.map, material.aoMap];
  for (const picture of pictures) {
    picture.generateMipmaps = false; // neighbours in the picture aren't neighbours on the map
    picture.minFilter = THREE.LinearFilter;
  }
  const uniforms = { lightPicture: { value: pictures[0] }, directionPicture: { value: pictures[1] }, lightScale: { value: new THREE.Vector2(stored.scale, stored.range) } };
  const made = new Map<string, THREE.Material>();
  map.traverse(part => {
    if (!(part instanceof THREE.Mesh)) return;
    const own = part.material as THREE.MeshStandardMaterial;
    const instanced = part instanceof THREE.InstancedMesh && !!part.geometry.getAttribute(LIGHT_PLACE);
    const key = `${own.uuid} ${instanced}`;
    if (!made.has(key)) made.set(key, own.userData.through ? stain(own) : litSurface(own, uniforms, instanced));
    part.material = made.get(key)!;
    if (own.userData.through) part.renderOrder = 1;
  });
  const light = { probes: new Probes(stored), pictures };
  prepared.set(map, light);
  return light;
}

/** What lights one player or their gun. Shared by all of its materials, and changed as they move. */
export interface Lit {
  color: THREE.IUniform<THREE.Vector3>;
  from: THREE.IUniform<THREE.Vector3>;
  /** Turns the camera's directions into the map's. */
  turn: THREE.IUniform<THREE.Matrix3>;
}

export const createLit = (): Lit => ({
  color: { value: DAYLIGHT.color.clone() }, from: { value: DAYLIGHT.from.clone() }, turn: { value: new THREE.Matrix3() },
});

export function setLit(lit: Lit, light: Light, camera: THREE.Camera): void {
  lit.color.value.copy(light.color);
  lit.from.value.copy(light.from);
  lit.turn.value.setFromMatrix4(camera.matrixWorld);
}

/** A copy of a model's material that takes its light from the place it's at, with a soft shine. */
export function litMaterial<M extends THREE.Material>(material: M, lit: Lit): M {
  if (!(material instanceof THREE.MeshStandardMaterial)) return material.clone();
  const copy = material.clone();
  copy.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { placeLight: lit.color, placeFrom: lit.from, placeTurn: lit.turn });
    shader.fragmentShader = swap(swap(swap(shader.fragmentShader, 'common', `#include <common>
      uniform vec3 placeLight;
      uniform vec3 placeFrom;
      uniform mat3 placeTurn;
      ${LIGHT}`), 'lights_fragment_end', `
      reflectedLight.directDiffuse = vec3(0.0);
      reflectedLight.directSpecular = vec3(0.0);
      vec3 facing = placeTurn * normal;
      // Floors bounce light back up, so nothing on a player is black.
      irradiance = litBy(placeLight, placeFrom, facing) + placeLight * 0.18;
      // Metal mirrors a bright sky over a dim floor.
      vec3 mirrored = placeTurn * reflect(-geometryViewDir, normal);
      radiance = (litBy(placeLight, placeFrom, mirrored) + placeLight * 0.1) * mix(0.5, 2.6, smoothstep(-0.1, 0.8, mirrored.y)) * RECIPROCAL_PI;
      #include <lights_fragment_end>`),
    'tonemapping_fragment', 'gl_FragColor.rgb = filmed(gl_FragColor.rgb);');
  };
  copy.customProgramCacheKey = () => 'lit-model';
  return copy;
}

/** The sky: pale at the horizon, bluer above. Drawn around the camera, behind everything. */
export function createSky(horizon: THREE.Color, top: THREE.Color): THREE.Mesh {
  const sky = new THREE.Mesh(new THREE.SphereGeometry(20000, 24, 12), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
    uniforms: { horizon: { value: horizon }, top: { value: top } },
    vertexShader: 'varying vec3 vWay; void main() { vWay = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 horizon; uniform vec3 top; varying vec3 vWay;
      void main() {
        gl_FragColor = vec4(mix(horizon, top, pow(clamp(normalize(vWay).y, 0.0, 1.0), 0.55)), 1.0);
        #include <colorspace_fragment>
      }`,
  }));
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  return sky;
}

/** A soft dark spot under a player's feet. */
export function createShadow(): THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const fade = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  fade.addColorStop(0, 'rgba(0,0,0,0.62)');
  fade.addColorStop(0.45, 'rgba(0,0,0,0.34)');
  fade.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, size, size);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  }));
  shadow.renderOrder = 2;
  return shadow;
}
