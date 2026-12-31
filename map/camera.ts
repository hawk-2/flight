/** A zoom on a flat map. `x`, `y` is the point of the unzoomed picture, in px, that sits in the middle. */
import type { Square } from './projection';

export interface Point { x: number; y: number }
export interface Camera { k: number; x: number; y: number }
/** The part of a picture that something covers, in px from each edge. */
export interface Inset { top: number; right: number; bottom: number; left: number }
export interface Box { left: number; top: number; right: number; bottom: number }
/** How fast a camera moves, per ms. `k` is in equal ratios. */
export type Drift = Camera;

/** Closer than this the minimap is a blur. */
const MAX_ZOOM = 4.5;
const MIN_ZOOM = 1.8;
/** The share of the shorter side the framed points may span. */
const SPAN = 0.45;
/** Points too far apart for the smallest zoom may span this much, and then the zoom gives way. */
const MOST_SPAN = 0.8;

export const wholeMap = (width: number, height: number): Camera => ({ k: 1, x: width / 2, y: height / 2 });

/** What an inset leaves free, never less than a quarter of the picture either way. */
export function freeBox(width: number, height: number, inset: Inset | undefined): Box {
  const span = (size: number, before: number, after: number): [number, number] => {
    const from = Math.min(Math.max(0, before), size);
    const to = Math.max(size - Math.max(0, after), 0);
    if (to - from >= size / 4) return [from, to];
    const middle = Math.min(size * 0.875, Math.max(size / 8, (from + to) / 2));
    return [middle - size / 8, middle + size / 8];
  };
  const [left, right] = span(width, inset?.left ?? 0, inset?.right ?? 0);
  const [top, bottom] = span(height, inset?.top ?? 0, inset?.bottom ?? 0);
  return { left, top, right, bottom };
}

/** Moves what a camera has in the middle of the picture to the middle of a box in it. */
export function centreIn(camera: Camera, box: Box, width: number, height: number): Camera {
  return { k: camera.k, x: camera.x - ((box.left + box.right) / 2 - width / 2) / camera.k, y: camera.y - ((box.top + box.bottom) / 2 - height / 2) / camera.k };
}

/** The zoom that puts all the points in view, with room around them. `whole` is the zoom that shows the whole map. */
export function frameOn(points: readonly Point[], width: number, height: number, whole = 1): Camera {
  if (!points.length) return { ...wholeMap(width, height), k: whole };
  const xs = points.map(p => p.x);
  const ys = points.map(p => p.y);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const fit = Math.min((width * SPAN) / Math.max(1, right - left), (height * SPAN) / Math.max(1, bottom - top));
  const least = Math.max(whole, Math.min(MIN_ZOOM * whole, (fit * MOST_SPAN) / SPAN));
  return { k: Math.max(least, Math.min(MAX_ZOOM, fit)), x: (left + right) / 2, y: (top + bottom) / 2 };
}

/** Part of the way from one view to another. The zoom grows by equal ratios, and the pan keeps pace with it on screen. */
export function between(from: Camera, to: Camera, share: number): Camera {
  if (share <= 0) return from;
  if (share >= 1) return to;
  const k = from.k * (to.k / from.k) ** share;
  const pan = Math.abs(to.k - from.k) < 1e-3 ? share : (1 / k - 1 / from.k) / (1 / to.k - 1 / from.k);
  return { k, x: from.x + (to.x - from.x) * pan, y: from.y + (to.y - from.y) * pan };
}

/** How long a camera keeps the speed it had when another zoom takes over. */
const COAST_MS = 140;

/** Where a camera drifts to in `t` ms, slowing down. Zooming from here on carries the speed over instead of stopping dead. */
export function coast(camera: Camera, drift: Drift, t: number): Camera {
  const far = COAST_MS * (1 - Math.exp(-Math.max(0, t) / COAST_MS));
  return { k: camera.k * Math.exp(drift.k * far), x: camera.x + drift.x * far, y: camera.y + drift.y * far };
}

export function driftOf(before: Camera, after: Camera, ms: number): Drift {
  return { k: Math.log(after.k / before.k) / ms, x: (after.x - before.x) / ms, y: (after.y - before.y) / ms };
}

export function throughCamera(camera: Camera, at: Point, width: number, height: number): Point {
  return { x: (at.x - camera.x) * camera.k + width / 2, y: (at.y - camera.y) * camera.k + height / 2 };
}

/** The square the whole minimap is drawn in, zoomed. */
export function zoomSquare(camera: Camera, square: Square, width: number, height: number): Square {
  const corner = throughCamera(camera, { x: square.left, y: square.top }, width, height);
  return { left: corner.x, top: corner.y, size: square.size * camera.k };
}

export const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
