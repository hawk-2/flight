import type { MapAsset } from '@roost/match/catalog';

/**
 * World positions (Unreal centimetres) to minimap coordinates, both in [0, 1] across the image.
 * The minimap's axes are swapped: image x follows world Y and image y follows world X.
 */
export function toMinimap(map: MapAsset, x: number, y: number): { u: number; v: number } {
  return { u: y * map.xMultiplier + map.xScalarToAdd, v: x * map.yMultiplier + map.yScalarToAdd };
}

export function fromMinimap(map: MapAsset, u: number, v: number): { x: number; y: number } {
  return { x: (v - map.yScalarToAdd) / map.yMultiplier, y: (u - map.xScalarToAdd) / map.xMultiplier };
}

/** Unit screen vector on the minimap for a world yaw in degrees (0 = +X, 90 = +Y). */
export function headingOnMinimap(map: MapAsset, yawDeg: number): { x: number; y: number } {
  const r = (yawDeg * Math.PI) / 180;
  const x = Math.sin(r) * map.xMultiplier;
  const y = Math.cos(r) * map.yMultiplier;
  const length = Math.hypot(x, y) || 1;
  return { x: x / length, y: y / length };
}

export interface Square { left: number; top: number; size: number }

/** The largest centered square inside a box. Minimaps are square. */
export function squareFit(width: number, height: number, padding = 0): Square {
  const size = Math.max(1, Math.min(width, height) - 2 * padding);
  return { left: (width - size) / 2, top: (height - size) / 2, size };
}

export function minimapPoint(map: MapAsset, square: Square, x: number, y: number): { x: number; y: number } {
  const { u, v } = toMinimap(map, x, y);
  return { x: square.left + u * square.size, y: square.top + v * square.size };
}
