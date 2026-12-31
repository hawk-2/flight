import * as THREE from 'three';
import type { Terrain } from '@roost/match/types';
import type { MapLayer } from './minimap';
import { buildFloor, buildWalls, fillFloor, maskFromAlpha, wallSegments, type Triangles } from './stand-in';

/** What the stand-in map is made of. Either can be missing: assets are optional and old analyses have no terrain. */
export interface StandInSource { layer: MapLayer | null; terrain: Terrain | null }

/** A little lighter than the minimap's floor, so the foot of a wall is easy to see. */
const WALL_COLOR = 0xc8d0d4;

function mesh({ positions, normals, uvs, indices }: Triangles, material: THREE.Material): THREE.Mesh {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  return new THREE.Mesh(geometry, material);
}

function build(layer: MapLayer, terrain: Terrain): THREE.Object3D | null {
  const { asset, image } = layer;
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);

  const mask = maskFromAlpha(pixels.data, pixels.width, pixels.height);
  const floor = fillFloor(mask, asset, terrain);
  if (!floor) return null;

  const texture = new THREE.Texture(image);
  texture.flipY = false; // the texture coordinates are minimap coordinates, counted from the top
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8; // the floor is mostly seen at a low angle
  texture.needsUpdate = true;
  // The alpha test cuts the square cells to the minimap's outline.
  const floorMaterial = new THREE.MeshLambertMaterial({ map: texture, alphaTest: 0.5, side: THREE.DoubleSide });
  const wallMaterial = new THREE.MeshLambertMaterial({ color: WALL_COLOR, side: THREE.DoubleSide });

  const map = new THREE.Group();
  map.add(mesh(buildFloor(floor, asset), floorMaterial), mesh(buildWalls(wallSegments(mask), mask, asset, floor), wallMaterial));
  return map;
}

/** One build per match, shared by every duel opened on the page. */
const built = new WeakMap<Terrain, THREE.Object3D | null>();

/**
 * A simplified map in scene coordinates, made only from the minimap and where players walked, or
 * null when either is missing. Shared like `loadGeometry`'s: add a clone to a scene.
 */
export function standInMap({ layer, terrain }: StandInSource): THREE.Object3D | null {
  if (!layer || !terrain) return null;
  let map = built.get(terrain);
  if (map === undefined) {
    try {
      map = build(layer, terrain);
    } catch {
      map = null; // a browser that won't hand over the pixels still gets the grid
    }
    built.set(terrain, map);
  }
  return map;
}
