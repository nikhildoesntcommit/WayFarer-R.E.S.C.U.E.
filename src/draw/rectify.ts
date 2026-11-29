/**
 * EDIT-18. Squaring up a photographed paper plan: the four corners of the sheet, as they appear in the photo, are mapped
 * to the corners of a rectangle by a projective transform (a homography), and the photo is resampled through it. Pure
 * functions over RGBA pixels, so they can be tested without a browser.
 */
export type Pt = { x: number; y: number };
/** 3 x 3 matrix, row by row */
export type H = number[];

/** Solve A x = b by Gaussian elimination with partial pivoting (A is n x n, row by row). */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r;
    if (Math.abs(M[p]![c]!) < 1e-12) return null;
    [M[c], M[p]] = [M[p]!, M[c]!];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r]![c]! / M[c]![c]!;
      for (let k = c; k <= n; k++) M[r]![k] = M[r]![k]! - f * M[c]![k]!;
    }
  }
  return M.map((row, i) => row[n]! / row[i]!);
}

/** The projective transform taking each of the four `from` points to the matching `to` point. */
export function homography(from: Pt[], to: Pt[]): H | null {
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i]!;
    const { x: u, y: v } = to[i]!;
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = solve(A, b);
  return h ? [...h, 1] : null;
}

export function applyH(h: H, p: Pt): Pt {
  const w = h[6]! * p.x + h[7]! * p.y + h[8]!;
  return { x: (h[0]! * p.x + h[1]! * p.y + h[2]!) / w, y: (h[3]! * p.x + h[4]! * p.y + h[5]!) / w };
}

/** The size of the squared-up picture: the longer of each pair of opposite sides, at most `max` pixels a side. */
export function rectifiedSize(c: Pt[], max = 1800): { w: number; h: number } {
  const d = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y);
  let w = Math.max(d(c[0]!, c[1]!), d(c[3]!, c[2]!));
  let h = Math.max(d(c[0]!, c[3]!), d(c[1]!, c[2]!));
  const k = Math.min(1, max / Math.max(w, h));
  w = Math.max(2, Math.round(w * k));
  h = Math.max(2, Math.round(h * k));
  return { w, h };
}

/**
 * Resample the quadrilateral with corners `c` (top-left, top-right, bottom-right, bottom-left, in source pixels) into a
 * w by h rectangle, with bilinear interpolation. Pixels outside the source are transparent.
 */
export function rectify(src: ArrayLike<number>, sw: number, sh: number, c: Pt[], w: number, h: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(new ArrayBuffer(w * h * 4));
  // from the output rectangle to the source quadrilateral
  const H = homography([{ x: 0, y: 0 }, { x: w - 1, y: 0 }, { x: w - 1, y: h - 1 }, { x: 0, y: h - 1 }], c);
  if (!H) return out;
  for (let v = 0; v < h; v++) {
    for (let u = 0; u < w; u++) {
      const p = applyH(H, { x: u, y: v });
      if (p.x < 0 || p.y < 0 || p.x > sw - 1 || p.y > sh - 1) continue;
      const x0 = Math.floor(p.x);
      const y0 = Math.floor(p.y);
      const x1 = Math.min(sw - 1, x0 + 1);
      const y1 = Math.min(sh - 1, y0 + 1);
      const fx = p.x - x0;
      const fy = p.y - y0;
      const o = (v * w + u) * 4;
      for (let k = 0; k < 4; k++) {
        const a = src[(y0 * sw + x0) * 4 + k]!;
        const b = src[(y0 * sw + x1) * 4 + k]!;
        const cc = src[(y1 * sw + x0) * 4 + k]!;
        const dd = src[(y1 * sw + x1) * 4 + k]!;
        out[o + k] = a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + cc * (1 - fx) * fy + dd * fx * fy;
      }
    }
  }
  return out;
}
