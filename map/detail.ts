import type * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { BufferGeometry, InstancedBufferAttribute, InstancedMesh, LoadingManager, Object3D } from 'three';
import { LIGHT_PLACE } from './light';
import transcoderScript from 'three/examples/jsm/libs/basis/basis_transcoder.js?url';
import transcoderModule from 'three/examples/jsm/libs/basis/basis_transcoder.wasm?url';

/** Vite renames the texture decoder's two files, so point the loader at where they ended up. */
function manager(): LoadingManager {
  const loading = new LoadingManager();
  loading.setURLModifier(url =>
    url.endsWith('basis_transcoder.js') ? transcoderScript : url.endsWith('basis_transcoder.wasm') ? transcoderModule : url);
  return loading;
}

/**
 * Repeated parts of a map say per copy where its light is in the light picture. The loader puts that on
 * the shape, which other parts may share, so give each part its own.
 */
async function placeLight({ parser }: GLTF): Promise<void> {
  await Promise.all([...parser.associations].map(async ([object, { nodes }]) => {
    const accessor = nodes === undefined ? undefined : parser.json.nodes[nodes].extensions?.EXT_mesh_gpu_instancing?.attributes[LIGHT_PLACE];
    if (accessor === undefined || !(object instanceof Object3D)) return;
    const { array } = (await parser.getDependency('accessor', accessor)) as THREE.BufferAttribute;
    object.traverse(part => {
      if (!(part instanceof InstancedMesh)) return;
      const shape = new BufferGeometry();
      for (const [name, attribute] of Object.entries((part.geometry as THREE.BufferGeometry).attributes)) shape.setAttribute(name, attribute);
      shape.setAttribute(LIGHT_PLACE, new InstancedBufferAttribute(array, 4));
      shape.setIndex(part.geometry.index);
      part.geometry = shape;
    });
  }));
}

/** A compressed model: meshopt geometry and Basis textures. Null when there is no such file. */
async function load(url: string, renderer: THREE.WebGLRenderer): Promise<GLTF | null> {
  const response = await fetch(url);
  if (!response.ok) return null;
  const loading = manager();
  const textures = new KTX2Loader(loading).setTranscoderPath('').detectSupport(renderer);
  try {
    const model = await new GLTFLoader(loading).setKTX2Loader(textures).setMeshoptDecoder(MeshoptDecoder).parseAsync(await response.arrayBuffer(), '');
    await placeLight(model);
    return model;
  } finally {
    textures.dispose();
  }
}

/** Keeps the last few results of `make`, so the next duel doesn't unpack the same files again. Failures are tried again. */
export function keepLast<A extends unknown[], T>(limit: number, make: (key: string, ...rest: A) => Promise<T>) {
  const kept = new Map<string, Promise<T>>();
  return (key: string, ...rest: A): Promise<T> => {
    const found = kept.get(key);
    kept.delete(key);
    const pending = found ?? make(key, ...rest);
    kept.set(key, pending); // now the newest
    if (!found) pending.catch(() => { if (kept.get(key) === pending) kept.delete(key); });
    for (const oldest of kept.keys()) {
      if (kept.size <= limit) break;
      kept.delete(oldest);
    }
    return pending;
  };
}

// Shared between duels: add a clone to a scene, not the object itself. A map takes far more memory
// than an agent or gun, so only the current one is kept.
export const loadMap = keepLast(1, load);
/** A duel can show ten agents, each with a gun or two. */
export const loadModel = keepLast(40, load);

/** Start downloading a file the page will need soon. The browser's own cache keeps it. */
export function preload(url: string): void {
  void fetch(url).then(response => response.arrayBuffer()).catch(() => undefined);
}

/** Visitors who asked their browser to save data get the plain map and target. */
export function savesData(): boolean {
  return (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
}
