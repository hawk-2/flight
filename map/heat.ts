import type { Square } from './projection';

/** Work at a fraction of the size: the result is blurry anyway. */
const SCALE = 0.25;
/** --text: neutral, so the team colours of the marks stay readable on it. */
const HUE = [237, 241, 243] as const;
/** A spot needs about this many overlapping points before it is fully lit, so a single death stays faint. */
const FULL_AT = 3;
/** Radius of one point, as a share of the map. */
const REACH = 0.042;

/** Draws where points crowd together, in one hue that gets stronger with density. `mask` keeps it on the floor of the map. */
export function drawHeat(ctx: CanvasRenderingContext2D, points: readonly { x: number; y: number }[], square: Square, width: number, height: number, mask?: CanvasImageSource): void {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * SCALE));
  canvas.height = Math.max(1, Math.round(height * SCALE));
  const layer = canvas.getContext('2d', { willReadFrequently: true });
  if (!layer || !points.length) return;

  const pixels = layer.createImageData(canvas.width, canvas.height);
  const density = heat(points.map(p => ({ x: p.x * SCALE, y: p.y * SCALE })), canvas.width, canvas.height, square.size * SCALE * REACH);
  let peak = FULL_AT;
  for (const value of density) if (value > peak) peak = value;
  density.forEach((value, i) => {
    pixels.data.set(HUE, i * 4);
    pixels.data[i * 4 + 3] = 200 * Math.pow(value / peak, 0.85);
  });
  layer.putImageData(pixels, 0, 0);
  const ratio = ctx.canvas.width / width;
  const cut = document.createElement('canvas');
  cut.width = ctx.canvas.width;
  cut.height = ctx.canvas.height;
  const cutter = cut.getContext('2d');
  if (!cutter) return;
  cutter.scale(ratio, ratio);
  cutter.imageSmoothingQuality = 'high';
  cutter.drawImage(canvas, 0, 0, width, height);
  if (mask) {
    cutter.globalCompositeOperation = 'destination-in';
    cutter.drawImage(mask, square.left, square.top, square.size, square.size);
  }
  ctx.drawImage(cut, 0, 0, width, height);
}

/** Sum of a smooth bump of height 1 around each point, per pixel. */
export function heat(points: readonly { x: number; y: number }[], width: number, height: number, radius: number): Float32Array {
  const out = new Float32Array(width * height);
  const reach = Math.max(1, radius) * 2;
  for (const p of points) {
    for (let y = Math.max(0, Math.floor(p.y - reach)); y < Math.min(height, p.y + reach); y++) {
      for (let x = Math.max(0, Math.floor(p.x - reach)); x < Math.min(width, p.x + reach); x++) {
        const d = Math.hypot(x - p.x, y - p.y) / reach;
        if (d < 1) out[y * width + x] += (1 - d * d) ** 2;
      }
    }
  }
  return out;
}
