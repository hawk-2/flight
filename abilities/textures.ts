import * as THREE from 'three';
import { loadModel } from '../map/detail';
import { STATIC_SITE } from '@roost/match/site';

/** The patterns ability surfaces are painted with. `geometry/abilities.glb` has the game's own. */
export const PATTERNS = ['water', 'fire', 'clouds', 'wind', 'gust', 'veins', 'flow', 'swirl', 'curls', 'soft'] as const;
export type Pattern = (typeof PATTERNS)[number];

export const patternsUrl = (staticSite = STATIC_SITE) => `${staticSite ? '' : '/api'}/geometry/abilities.glb`;

const SIDE = 128;

/** Smooth noise that repeats without a seam, 0 to 1, the same every time. */
export function noise(x: number, y: number, cells: number, seed: number): number {
  const at = (i: number, j: number) => {
    const n = Math.sin((((i % cells) + cells) % cells) * 127.1 + (((j % cells) + cells) % cells) * 311.7 + seed * 74.7) * 43758.5453;
    return n - Math.floor(n);
  };
  const [u, v] = [x * cells, y * cells];
  const [i, j] = [Math.floor(u), Math.floor(v)];
  const ease = (t: number) => t * t * (3 - 2 * t);
  const [a, b] = [ease(u - i), ease(v - j)];
  return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
}

function repeating<T extends THREE.Texture>(texture: T): T {
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  // The patterns are masks, not pictures.
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** What a surface is painted with until the game's patterns arrive, or when there are none. */
function standIn(seed: number): THREE.DataTexture {
  const pixels = new Uint8Array(SIDE * SIDE * 4);
  for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) {
    const value = (k: number) => 255 * ([4, 8, 16] as const).reduce((sum, cells, i) => sum + noise(x / SIDE, y / SIDE, cells, seed + k + i * 9) / 2 ** (i + 1), 0.06);
    pixels.set([value(0), value(31), value(57), 255], 4 * (y * SIDE + x));
  }
  const texture = repeating(new THREE.DataTexture(pixels, SIDE, SIDE));
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export interface Patterns {
  /** A uniform that switches to the game's pattern by itself once it has loaded. */
  uniform(pattern: Pattern): THREE.IUniform<THREE.Texture>;
  ready: Promise<void>;
  dispose(): void;
}

export function mountPatterns(renderer: THREE.WebGLRenderer, plain: boolean): Patterns {
  const uniforms = new Map<Pattern, THREE.IUniform<THREE.Texture>>();
  const own: THREE.Texture[] = [];
  const game = new Map<string, THREE.Texture>();
  const ready = plain ? Promise.resolve() : loadModel(patternsUrl(), renderer).catch(() => null).then(file => {
    file?.scene.traverse(part => {
      const map = part instanceof THREE.Mesh && (part.material as THREE.MeshStandardMaterial).map;
      if (map) game.set(part.name, repeating(map.clone()));
    });
    for (const [pattern, uniform] of uniforms) uniform.value = game.get(pattern) ?? uniform.value;
  });
  return {
    ready,
    uniform(pattern) {
      let uniform = uniforms.get(pattern);
      if (!uniform) {
        let value = game.get(pattern);
        if (!value) own.push(value = standIn(PATTERNS.indexOf(pattern)));
        uniforms.set(pattern, uniform = { value });
      }
      return uniform;
    },
    dispose() {
      for (const texture of [...own, ...game.values()]) texture.dispose();
    },
  };
}

/** A soft round light. */
export function glowTexture(): THREE.DataTexture {
  const side = 64;
  const pixels = new Uint8Array(side * side * 4);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const far = Math.min(1, Math.hypot(x - (side - 1) / 2, y - (side - 1) / 2) / (side / 2));
    pixels.set([255, 255, 255, 255 * (1 - far) ** 2], 4 * (y * side + x));
  }
  const texture = new THREE.DataTexture(pixels, side, side);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
