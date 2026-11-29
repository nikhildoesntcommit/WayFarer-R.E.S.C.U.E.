/**
 * EDIT-04. The plan's static drawing (grid, walls, doors, furniture, areas) is drawn once into an off-screen layer twice
 * the size of the view, and only that picture is moved while panning; the tool's overlay (the wall being drawn, the
 * snap mark, the pointer) is drawn live over it. The layer is redrawn when the plan, the selection, the zoom or the size
 * changes, or when panning leaves its margin.
 */
import type { Gfx } from '../components/PlanCanvas';
import type { WorldPoint } from '../types';

interface Layer {
  canvas: HTMLCanvasElement;
  key: unknown[];
  /** the world point at the layer's centre, and its size in CSS pixels */
  cx: number;
  cy: number;
  w: number;
  h: number;
}

let layer: Layer | null = null;
let epoch = 0;
/** statistics for the Diagnostics page and the performance test: how often the layer was redrawn and blitted */
export const layerStats = { redraws: 0, blits: 0, lastRedrawMs: 0 };
if (typeof window !== 'undefined') (window as unknown as { __layerStats?: typeof layerStats }).__layerStats = layerStats;

/** Throw the layer away (a traced picture finished loading, a setting changed). */
export function invalidateLayer(): void { epoch++; }

const sameKey = (a: unknown[], b: unknown[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * Draw `draw` through the layer. `key` lists everything the drawing depends on besides the view (the plan object, the
 * selected id, options); objects are compared by identity, so an unchanged plan is never redrawn.
 */
export function drawCached(g: Gfx, key: unknown[], draw: (g: Gfx) => void): void {
  if (typeof document === 'undefined') { draw(g); return; }
  const centre: WorldPoint = g.s2w(g.width / 2, g.height / 2);
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const fullKey = [...key, g.scale, g.width, g.height, dpr, epoch];
  const W = g.width * 2;
  const H = g.height * 2;
  const fits = (l: Layer) => Math.abs((centre.x - l.cx) * g.scale) <= (l.w - g.width) / 2 && Math.abs((centre.y - l.cy) * g.scale) <= (l.h - g.height) / 2;
  if (!layer || !sameKey(layer.key, fullKey) || !fits(layer)) {
    const t0 = performance.now();
    const canvas = layer?.canvas ?? document.createElement('canvas');
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) { draw(g); return; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const lg: Gfx = {
      ctx, scale: g.scale, width: W, height: H,
      w2s: (p) => ({ x: W / 2 + (p.x - centre.x) * g.scale, y: H / 2 - (p.y - centre.y) * g.scale }),
      s2w: (x, y) => ({ x: centre.x + (x - W / 2) / g.scale, y: centre.y - (y - H / 2) / g.scale }),
    };
    draw(lg);
    layer = { canvas, key: fullKey, cx: centre.x, cy: centre.y, w: W, h: H };
    layerStats.redraws++;
    layerStats.lastRedrawMs = performance.now() - t0;
  }
  // where the layer's centre is on screen now
  const sx = g.width / 2 + (layer.cx - centre.x) * g.scale;
  const sy = g.height / 2 - (layer.cy - centre.y) * g.scale;
  g.ctx.drawImage(layer.canvas, sx - layer.w / 2, sy - layer.h / 2, layer.w, layer.h);
  layerStats.blits++;
}
