/**
 * EDIT-13. Straight lines in a traced picture (a photographed or scanned floor plan), so that walls can be drawn by
 * snapping to the lines on it. Edges are found with a Sobel filter; straight lines with a Hough transform; each line is
 * kept as the stretch along it that edge pixels actually cover. Works on a grey-level image of at most a few hundred
 * pixels a side (the editor shrinks the picture first). Pure: pixels in, segments in pixel coordinates out.
 */
export interface PixelLine { x1: number; y1: number; x2: number; y2: number; votes: number }

export function detectLines(gray: ArrayLike<number>, w: number, h: number, maxLines = 40): PixelLine[] {
  // 1. edges: Sobel gradient magnitude, kept above a threshold set from the image itself
  const mag = new Float32Array(w * h);
  let maxMag = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = -gray[i - w - 1]! - 2 * gray[i - 1]! - gray[i + w - 1]! + gray[i - w + 1]! + 2 * gray[i + 1]! + gray[i + w + 1]!;
      const gy = -gray[i - w - 1]! - 2 * gray[i - w]! - gray[i - w + 1]! + gray[i + w - 1]! + 2 * gray[i + w]! + gray[i + w + 1]!;
      const m = Math.hypot(gx, gy);
      mag[i] = m;
      if (m > maxMag) maxMag = m;
    }
  }
  if (maxMag <= 0) return [];
  const thr = maxMag * 0.35;
  const edges: number[] = [];
  for (let i = 0; i < mag.length; i++) if (mag[i]! >= thr) edges.push(i);

  // 2. Hough accumulator over angle (1 degree) and distance (1 pixel)
  const NT = 180;
  const diag = Math.ceil(Math.hypot(w, h));
  const NR = 2 * diag + 1;
  const acc = new Uint32Array(NT * NR);
  const cs = Float64Array.from({ length: NT }, (_, t) => Math.cos((t * Math.PI) / NT));
  const sn = Float64Array.from({ length: NT }, (_, t) => Math.sin((t * Math.PI) / NT));
  for (const i of edges) {
    const x = i % w;
    const y = (i / w) | 0;
    for (let t = 0; t < NT; t++) acc[t * NR + Math.round(x * cs[t]! + y * sn[t]!) + diag]!++;
  }

  // 3. peaks: local maxima with enough votes, strongest first, none within 4 degrees and 4 pixels of a stronger one
  const minVotes = Math.max(20, Math.round(Math.min(w, h) * 0.15));
  const peaks: { t: number; r: number; v: number }[] = [];
  for (let t = 0; t < NT; t++) for (let r = 0; r < NR; r++) { const v = acc[t * NR + r]!; if (v >= minVotes) peaks.push({ t, r, v }); }
  peaks.sort((a, b) => b.v - a.v);
  const kept: { t: number; r: number; v: number }[] = [];
  for (const p of peaks) {
    if (kept.length >= maxLines) break;
    if (kept.some((k) => { const dt = Math.min(Math.abs(k.t - p.t), NT - Math.abs(k.t - p.t)); return dt <= 4 && Math.abs(k.r - p.r) <= 4; })) continue;
    kept.push(p);
  }

  // 4. each line as the stretch its edge pixels cover
  const out: PixelLine[] = [];
  for (const k of kept) {
    const c = cs[k.t]!;
    const s = sn[k.t]!;
    const rho = k.r - diag;
    let lo = Infinity;
    let hi = -Infinity;
    for (const i of edges) {
      const x = i % w;
      const y = (i / w) | 0;
      if (Math.abs(x * c + y * s - rho) > 1.5) continue;
      const along = -x * s + y * c;
      if (along < lo) lo = along;
      if (along > hi) hi = along;
    }
    if (!(hi - lo > minVotes * 0.8)) continue;
    // point on the line nearest the origin, then along it
    const px = rho * c;
    const py = rho * s;
    out.push({ x1: px - lo * s, y1: py + lo * c, x2: px - hi * s, y2: py + hi * c, votes: k.v });
  }
  return out;
}
