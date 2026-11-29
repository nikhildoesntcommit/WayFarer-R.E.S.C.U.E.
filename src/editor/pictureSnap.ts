/**
 * EDIT-13. The straight lines of the traced picture, in plan metres, for snapping. They are found once per picture
 * (on a copy at most 400 pixels a side) and then follow the picture wherever it is placed and however it is scaled.
 */
import { detectLines, type PixelLine } from '../draw/pictureLines';
import { underlayImage } from '../draw/render';
import type { Plan, WorldPoint } from '../types';

const found = new Map<string, { lines: PixelLine[]; w: number; h: number }>();

function linesOf(dataUrl: string): { lines: PixelLine[]; w: number; h: number } | null {
  const hit = found.get(dataUrl);
  if (hit) return hit;
  const img = underlayImage(dataUrl);
  if (!img || typeof document === 'undefined') return null;
  const k = Math.min(1, 400 / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(8, Math.round(img.naturalWidth * k));
  const h = Math.max(8, Math.round(img.naturalHeight * k));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, w, h);
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) gray[i] = Math.round(0.299 * rgba[4 * i]! + 0.587 * rgba[4 * i + 1]! + 0.114 * rgba[4 * i + 2]!);
  const r = { lines: detectLines(gray, w, h), w, h };
  if (found.size > 3) found.clear();
  found.set(dataUrl, r);
  return r;
}

export function pictureLines(plan: Plan | null): [WorldPoint, WorldPoint][] | undefined {
  const u = plan?.underlay;
  if (!u || !u.dataUrl.startsWith('data:')) return undefined;
  const r = linesOf(u.dataUrl);
  if (!r) return undefined;
  const toWorld = (x: number, y: number): WorldPoint => ({ x: u.x + (x / r.w) * u.widthM, y: u.y + u.heightM - (y / r.h) * u.heightM });
  return r.lines.map((l) => [toWorld(l.x1, l.y1), toWorld(l.x2, l.y2)]);
}
