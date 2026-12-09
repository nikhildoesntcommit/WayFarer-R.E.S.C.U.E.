import { datan2 } from './dmath';
/**
 * Marching squares on a regular scalar field (row-major, `rows` x `cols`).
 * Vertices are the field samples; output coordinates are in sample units: x = column, y = row (fractional).
 */
export type Segment = [x0: number, y0: number, x1: number, y1: number];

export function contourSegments(field: ArrayLike<number>, rows: number, cols: number, level: number): Segment[] {
  const out: Segment[] = [];
  const lerp = (a: number, b: number) => {
    const d = b - a;
    return Math.abs(d) < 1e-12 ? 0.5 : (level - a) / d;
  };
  for (let r = 0; r < rows - 1; r++) {
    const row = r * cols;
    for (let c = 0; c < cols - 1; c++) {
      // indexed directly: this loop runs over every cell of plans' outlines after each edit (ENG-17)
      const tl = field[row + c]!;
      const tr = field[row + c + 1]!;
      const br = field[row + cols + c + 1]!;
      const bl = field[row + cols + c]!;
      const idx = (tl >= level ? 8 : 0) | (tr >= level ? 4 : 0) | (br >= level ? 2 : 0) | (bl >= level ? 1 : 0);
      if (idx === 0 || idx === 15) continue;
      // a cell with a value missing is skipped (checked after the case, which skips most cells sooner: the same result)
      if (!(Number.isFinite(tl) && Number.isFinite(tr) && Number.isFinite(br) && Number.isFinite(bl))) continue;

      // where the level crosses each side of the cell: top (tx, r), right (c + 1, ry), bottom (bx, r + 1), left (c, ly);
      // written out per case so that no closure or point is made for a cell (ENG-17)
      switch (idx) {
        case 1: case 14: out.push([c, r + lerp(tl, bl), c + lerp(bl, br), r + 1]); break;
        case 2: case 13: out.push([c + lerp(bl, br), r + 1, c + 1, r + lerp(tr, br)]); break;
        case 3: case 12: out.push([c, r + lerp(tl, bl), c + 1, r + lerp(tr, br)]); break;
        case 4: case 11: out.push([c + lerp(tl, tr), r, c + 1, r + lerp(tr, br)]); break;
        case 6: case 9: out.push([c + lerp(tl, tr), r, c + lerp(bl, br), r + 1]); break;
        case 7: case 8: out.push([c + lerp(tl, tr), r, c, r + lerp(tl, bl)]); break;
        case 5: {
          const centreAbove = (tl + tr + br + bl) / 4 >= level;
          if (centreAbove) { out.push([c + lerp(tl, tr), r, c, r + lerp(tl, bl)]); out.push([c + lerp(bl, br), r + 1, c + 1, r + lerp(tr, br)]); }
          else { out.push([c + lerp(tl, tr), r, c + 1, r + lerp(tr, br)]); out.push([c, r + lerp(tl, bl), c + lerp(bl, br), r + 1]); }
          break;
        }
        case 10: {
          const centreAbove = (tl + tr + br + bl) / 4 >= level;
          if (centreAbove) { out.push([c + lerp(tl, tr), r, c + 1, r + lerp(tr, br)]); out.push([c, r + lerp(tl, bl), c + lerp(bl, br), r + 1]); }
          else { out.push([c + lerp(tl, tr), r, c, r + lerp(tl, bl)]); out.push([c + lerp(bl, br), r + 1, c + 1, r + lerp(tr, br)]); }
          break;
        }
      }
    }
  }
  return out;
}

/**
 * Join segments that share endpoints into polylines (useful for smooth strokes and label placement). Endpoints are the
 * same when they agree to 1e-4 of a sample. Keys are numbers where the coordinates allow (every field this app
 * contours), strings otherwise; chains grow at both ends and are put in order once, so a long chain costs its length.
 */
export function chainSegments(segments: Segment[]): [number, number][][] {
  let numeric = true;
  for (const s of segments) if (!(s[0] >= 0 && s[1] >= 0 && s[2] >= 0 && s[3] >= 0 && s[0] < 9e3 && s[1] < 9e3 && s[2] < 9e3 && s[3] < 9e3)) { numeric = false; break; }
  const key: (x: number, y: number) => number | string = numeric
    ? (x, y) => Math.round(x * 1e4) * 1e8 + Math.round(y * 1e4)
    : (x, y) => `${Math.round(x * 1e4)},${Math.round(y * 1e4)}`;
  const ends = new Map<number | string, number[]>();
  segments.forEach((s, i) => {
    for (const k of [key(s[0], s[1]), key(s[2], s[3])]) {
      const arr = ends.get(k);
      if (arr) arr.push(i);
      else ends.set(k, [i]);
    }
  });
  const used = new Uint8Array(segments.length);
  const lines: [number, number][][] = [];
  const next = (k: number | string): number => {
    for (const i of ends.get(k) ?? []) if (!used[i]) return i;
    return -1;
  };
  for (let i = 0; i < segments.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const s = segments[i]!;
    const fwd: [number, number][] = [[s[0], s[1]], [s[2], s[3]]];
    const back: [number, number][] = []; // grown from the start, nearest first
    for (const dir of [1, 0]) {
      for (;;) {
        const tip = dir ? fwd[fwd.length - 1]! : back.length ? back[back.length - 1]! : fwd[0]!;
        const j = next(key(tip[0], tip[1]));
        if (j < 0) break;
        used[j] = 1;
        const t = segments[j]!;
        const a: [number, number] = [t[0], t[1]];
        const b: [number, number] = [t[2], t[3]];
        const far = key(a[0], a[1]) === key(tip[0], tip[1]) ? b : a;
        (dir ? fwd : back).push(far);
      }
    }
    lines.push(back.length ? [...back.reverse(), ...fwd] : fwd);
  }
  return lines;
}

/** Midpoint (by vertex count) of a polyline, with the local direction, for label placement. */
export function labelAnchor(line: [number, number][]): { x: number; y: number; angle: number } {
  const i = Math.floor((line.length - 1) / 2);
  const a = line[i]!;
  const b = line[Math.min(line.length - 1, i + 1)]!;
  return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, angle: datan2(b[1] - a[1], b[0] - a[0]) };
}
