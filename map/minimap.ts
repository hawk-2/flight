import { loadImage, mapAsset, type Catalog, type MapAsset } from '@roost/match/catalog';
import { median } from '@roost/match/format';
import type { SpikeRow } from '@roost/match/types';
import { minimapPoint, type Square } from './projection';

/** The CSS tokens --bg, --text, --muted, --line and --shot, for canvases. INK outlines marks and writes on them. */
export const INK = '#0b1014';
export const TEXT = '#edf1f3';
export const MUTED = '#9aa8b2';
export const GRID = '#27323b';
export const SHOT = '#f2c14e';

/** A loaded minimap and the numbers that place world positions on it. */
export interface MapLayer { asset: MapAsset; image: HTMLImageElement; sites?: SiteLabel[] }
/** A bomb site's letter, in world coordinates. */
export interface SiteLabel { site: string; x: number; y: number }

export async function loadMapLayer(catalog: Catalog, mapId: string): Promise<MapLayer | null> {
  const asset = mapAsset(catalog, mapId);
  if (!asset) return null;
  const image = await loadImage(asset.minimap);
  return image ? { asset, image } : null;
}

/** The sites, placed at the middle of where the spike was planted. A site nobody planted on has no letter. */
export function siteLabels(spikes: readonly Pick<SpikeRow, 'site' | 'at'>[]): SiteLabel[] {
  return [...new Set(spikes.flatMap(spike => spike.site ?? []))].sort().flatMap(site => {
    const at = spikes.flatMap(spike => (spike.site === site && spike.at ? [spike.at] : []));
    return at.length ? [{ site, x: median(at.map(p => p.x))!, y: median(at.map(p => p.y))! }] : [];
  });
}

/** The part of the image that holds the map, as fractions of its size. The files have wide empty margins. */
export interface ContentBox { left: number; top: number; right: number; bottom: number }

const FULL: ContentBox = { left: 0, top: 0, right: 1, bottom: 1 };
const SCAN = 128;
const boxes = new WeakMap<HTMLImageElement, ContentBox>();

export function contentBox({ image }: MapLayer): ContentBox {
  let box = boxes.get(image);
  if (!box) boxes.set(image, (box = scan(image)));
  return box;
}

function scan(image: HTMLImageElement): ContentBox {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SCAN;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return FULL;
  ctx.drawImage(image, 0, 0, SCAN, SCAN);
  const { data } = ctx.getImageData(0, 0, SCAN, SCAN);
  let [left, top, right, bottom] = [SCAN, SCAN, 0, 0];
  for (let y = 0; y < SCAN; y++) {
    for (let x = 0; x < SCAN; x++) {
      if (data[(y * SCAN + x) * 4 + 3] < 24) continue;
      left = Math.min(left, x); right = Math.max(right, x + 1);
      top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
    }
  }
  return right > left ? { left: left / SCAN, top: top / SCAN, right: right / SCAN, bottom: bottom / SCAN } : FULL;
}

/** The square to draw the whole image in so that the map itself fills the box. */
export function fitMap(layer: MapLayer, width: number, height: number, padding = 12): Square {
  const { left, top, right, bottom } = contentBox(layer);
  const size = Math.max(1, Math.min((width - 2 * padding) / (right - left), (height - 2 * padding) / (bottom - top)));
  return { left: width / 2 - ((left + right) / 2) * size, top: height / 2 - ((top + bottom) / 2) * size, size };
}

/** The minimap, darkened so that marks stand out on it. */
export function drawMinimap(ctx: CanvasRenderingContext2D, layer: MapLayer, square: Square, opacity = 0.5): void {
  ctx.save();
  ctx.globalAlpha *= opacity;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(layer.image, square.left, square.top, square.size, square.size);
  ctx.restore();
  drawSites(ctx, layer, at => minimapPoint(layer.asset, square, at.x, at.y), Math.max(16, square.size / 22));
}

/** Under the marks and see-through, so they name the place without hiding what happened there. */
export function drawSites(ctx: CanvasRenderingContext2D, layer: MapLayer, project: (at: SiteLabel) => { x: number; y: number }, size: number): void {
  ctx.save();
  ctx.globalAlpha *= 0.6;
  ctx.fillStyle = TEXT;
  ctx.font = `800 ${size}px Archivo, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const label of layer.sites ?? []) {
    const { x, y } = project(label);
    ctx.fillText(label.site, x, y);
  }
  ctx.restore();
}

/** A round agent icon with a team-colored ring, or a plain dot when there is no icon. */
export function drawMarker(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, icon: HTMLImageElement | undefined, radius = 10): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, icon ? radius : radius / 2, 0, Math.PI * 2);
  ctx.fillStyle = icon ? INK : color;
  ctx.fill();
  if (icon) {
    ctx.clip();
    ctx.drawImage(icon, x - radius, y - radius, radius * 2, radius * 2);
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(x, y, icon ? radius : radius / 2, 0, Math.PI * 2);
  ctx.strokeStyle = icon ? color : INK;
  ctx.lineWidth = icon ? 2 : 1.5;
  ctx.stroke();
}

/** Size a canvas to its CSS box and draw now, on resize and on `redraw`. */
export function autoSizeCanvas(canvas: HTMLCanvasElement, draw: (ctx: CanvasRenderingContext2D, width: number, height: number) => void): { stop: () => void; redraw: () => void } {
  const render = () => {
    const ctx = canvas.getContext('2d');
    const { width, height } = canvas.getBoundingClientRect();
    if (!ctx || !width || !height) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw(ctx, width, height);
  };
  const observer = new ResizeObserver(render);
  observer.observe(canvas);
  return { stop: () => observer.disconnect(), redraw: render };
}
