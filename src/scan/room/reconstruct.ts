/**
 * Room scan, step 2: evidence -> floor plan (V4).
 *
 *  1. Wall lines. Straight lines are pulled out of the wall evidence one at a time (RANSAC, refined by least squares).
 *  2. Squaring up (optional). Most rooms have one pair of perpendicular directions; lines within 12 degrees of it are
 *     turned exactly onto it. Walls at a real angle are left alone.
 *  3. Which side is the room. The lines cut the floor into pieces; a piece belongs to the room when most of it was seen
 *     to be empty space. This is what makes L-shapes and alcoves come out right, and what closes a wall that was never
 *     scanned (it is closed at the edge of the space that was seen, and reported as "inferred").
 *  4. Corners are the exact intersections of neighbouring wall lines, so a corner hidden behind a cupboard is still found.
 *  5. Doorways: stretches of a wall with no surface at any height and open space seen beyond.
 *  6. Furniture: clusters of low surfaces well inside the room become boxes people must walk round.
 *
 * Everything is reported with its support in the data, so the review screen can say which walls were measured and which
 * were guessed.
 */
import { isSimplePolygon } from '../../marking/areas';
import type { WorldPoint, WorldPolygon } from '../../types';
import { chainSegments, contourSegments } from '../../utils/contour';
import { pointInPolygon, polygonArea, simplifyPolyline } from '../../utils/geo';
import { SeededRandom } from '../../utils/seeds';
import { cellKey, EV, keyX, keyY, type Evidence } from './evidence';

export interface FitLine {
  /** unit normal and offset: n . p = c */
  nx: number;
  ny: number;
  c: number;
  /** extent along the direction (-ny, nx) */
  t0: number;
  t1: number;
  /** metres of the line that carry wall evidence */
  supportM: number;
  rms: number;
  inferred: boolean;
}

export interface ScanEdge { a: WorldPoint; b: WorldPoint; /** share of its length with wall evidence, 0..1 */ support: number; inferred: boolean }
export interface ScanOpening { edge: number; a: WorldPoint; b: WorldPoint; widthM: number }

export interface ScanResult {
  ok: boolean;
  problem?: string;
  polygon: WorldPolygon;
  edges: ScanEdge[];
  openings: ScanOpening[];
  obstacles: WorldPolygon[];
  lines: FitLine[];
  quality: {
    /** RMS distance of the wall evidence from the fitted walls, metres */
    rmsM: number;
    /** share of the outline that is backed by wall evidence */
    measuredShare: number;
    areaM2: number;
    wallCells: number;
    squared: boolean;
    /** the room's main direction, degrees */
    angleDeg: number;
  };
}

export interface ReconstructOptions {
  squareUp?: boolean;
  /** skip doorways and furniture (the quick pass run during capture) */
  outlineOnly?: boolean;
  /** a piece counts as walked, and so as this room, only with this share of the walk in it (0: any step in it). Pieces not
   *  cut off by a wall still join it. For a walk that may have gone out through a door. */
  walkedShare?: number;
  /** square every wall within this many degrees of the room's grid, however well it was measured: for a sensor that bends
   *  walls smoothly, so that the scatter along a wall does not show how wrong its direction is */
  squareWithinDeg?: number;
  /** furniture: a box less than half filled is cut into smaller ones (cutBlocks) */
  cutFurniture?: boolean;
}

const TOL = 0.06;
const MIN_SUPPORT_M = 0.6;
const SQUARE_TOL_DEG = 12;
/** ... but a wall measured well enough is squared only within this (the real angle is kept beyond it) */
const SQUARE_MIN_DEG = 2;
/** Points this close to a wall line belong to it (depth noise grows with distance, so a wall has a fringe). */
const FRINGE = 0.22;
/** Does the point (x, y) project inside the stretch of line `o` that carries evidence (with 0.5 m to spare)? */
const tm0 = (o: { nx: number; ny: number; t0: number; t1: number }, x: number, y: number): boolean => { const t = -o.ny * x + o.nx * y; return t > o.t0 - 0.5 && t < o.t1 + 0.5; };
const EMPTY = (problem: string): ScanResult => ({
  ok: false, problem, polygon: [], edges: [], openings: [], obstacles: [], lines: [],
  quality: { rmsM: NaN, measuredShare: 0, areaM2: 0, wallCells: 0, squared: false, angleDeg: 0 },
});

interface WorkLine extends FitLine { idx: number[] }

function fitLine(X: Float64Array, Y: Float64Array, Wt: Float64Array, idx: number[], fixed?: { nx: number; ny: number }): { nx: number; ny: number; c: number } {
  let sw = 0, mx = 0, my = 0;
  for (const i of idx) { sw += Wt[i]!; mx += X[i]! * Wt[i]!; my += Y[i]! * Wt[i]!; }
  mx /= sw; my /= sw;
  if (fixed) return { nx: fixed.nx, ny: fixed.ny, c: fixed.nx * mx + fixed.ny * my };
  let sxx = 0, sxy = 0, syy = 0;
  for (const i of idx) { const dx = X[i]! - mx; const dy = Y[i]! - my; sxx += Wt[i]! * dx * dx; sxy += Wt[i]! * dx * dy; syy += Wt[i]! * dy * dy; }
  // direction = principal axis; normal is perpendicular to it
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const nx = -Math.sin(th);
  const ny = Math.cos(th);
  return { nx, ny, c: nx * mx + ny * my };
}

function describe(X: Float64Array, Y: Float64Array, l: { nx: number; ny: number; c: number }, idx: number[]): { t0: number; t1: number; supportM: number; rms: number } {
  const bins = new Set<number>();
  let t0 = Infinity, t1 = -Infinity, ss = 0;
  for (const i of idx) {
    const t = -l.ny * X[i]! + l.nx * Y[i]!;
    if (t < t0) t0 = t;
    if (t > t1) t1 = t;
    bins.add(Math.floor(t / 0.1));
    const d = l.nx * X[i]! + l.ny * Y[i]! - l.c;
    ss += d * d;
  }
  return { t0, t1, supportM: bins.size * 0.1, rms: idx.length ? Math.sqrt(ss / idx.length) : 0 };
}

function intersect(a: FitLine, b: FitLine): WorldPoint | null {
  const det = a.nx * b.ny - a.ny * b.nx;
  // nearly parallel (under about 4 degrees): the meeting point is too unsure to use. Callers check it is near the
  // corner they expect, so a wall meeting another at 10 degrees still gets its true corner (it was refused under 12)
  if (Math.abs(det) < 0.07) return null;
  return { x: (a.c * b.ny - b.c * a.ny) / det, y: (a.nx * b.c - b.nx * a.c) / det };
}

/** SCAN-02: raised whenever the reconstruction changes what it makes of the same evidence, so a stored scan can say which version drew it. */
export const RECONSTRUCTION_VERSION = 10;

/**
 * Each 10 cm along a wall of the outline (counter-clockwise, so outward is to the right): a surface was seen there at
 * some height ('#'), no surface but open space seen beyond it ('o', a doorway), or neither ('?', not seen yet).
 */
export function wallSteps(ev: Evidence, e: { a: WorldPoint; b: WorldPoint }): string[] {
  const len = Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y);
  const dx = (e.b.x - e.a.x) / (len || 1), dy = (e.b.y - e.a.y) / (len || 1);
  const ox = dy, oy = -dx;
  const steps = Math.floor(len / 0.1);
  const state: string[] = [];
  for (let k = 0; k <= steps; k++) {
    const px = e.a.x + dx * (k * 0.1 + 0.05), py = e.a.y + dy * (k * 0.1 + 0.05);
    // a surface anywhere across the thickness of the wall line, at this exact spot along it
    let surface = false;
    for (let c = -3; c <= 3 && !surface; c++) surface = ev.surfaceAt(px + ox * c * 0.05, py + oy * c * 0.05);
    const beyond = ev.isFree(px + ox * 0.35, py + oy * 0.35) || ev.isFree(px + ox * 0.55, py + oy * 0.55);
    state.push(surface ? '#' : beyond ? 'o' : '?');
  }
  return state;
}

export function reconstructRoom(ev: Evidence, opts: ReconstructOptions = {}): ScanResult {
  const squareUp = opts.squareUp !== false;
  // ---- wall points ----
  // the wall band, and above door height the walls behind tall furniture; a high surface with open space seen
  // through it from below is a ceiling (or the ceiling over a cupboard), not a wall
  const cells = new Map<number, { n: number; sx: number; sy: number }>();
  for (const [k, c] of ev.wall) cells.set(k, { ...c });
  for (const [k, c] of ev.high) {
    if (ev.isFree(c.sx / c.n, c.sy / c.n, 6)) continue;
    const w = cells.get(k);
    if (w) { w.n += c.n; w.sx += c.sx; w.sy += c.sy; } else cells.set(k, { ...c });
  }
  // a cell measured once is noise in a densely measured room, but most of a big room seen from a few metres away is
  // measured only once or twice: thin out singletons only where the walls were measured densely (by cell count alone,
  // a 16 x 9 m hall lost the walls it had been walked along, and fell back to "only one wall")
  const counts = [...cells.values()].map((c) => c.n).sort((a, b) => a - b);
  const medianN = counts.length ? counts[Math.floor(counts.length / 2)]! : 0;
  const minN = cells.size > 1500 && medianN >= 3 ? 1.2 : 0.3;
  const xs: number[] = [];
  const ys: number[] = [];
  const ws: number[] = [];
  for (const c of cells.values()) {
    if (c.n < minN) continue;
    xs.push(c.sx / c.n);
    ys.push(c.sy / c.n);
    ws.push(Math.min(c.n, 12));
  }
  if (xs.length < 30) return EMPTY('Not enough of the walls has been seen yet. Point the camera at the walls, above the furniture, and move along them.');
  const X = Float64Array.from(xs);
  const Y = Float64Array.from(ys);
  const Wt = Float64Array.from(ws);
  const N = X.length;

  // ---- 1. lines, one at a time ----
  const rng = new SeededRandom(20261);
  const alive = new Uint8Array(N).fill(1);
  const lines: WorkLine[] = [];
  let fails = 0;
  while (lines.length < 30 && fails < 4) {
    const rem: number[] = [];
    for (let i = 0; i < N; i++) if (alive[i]) rem.push(i);
    if (rem.length < 12) break;
    const stride = Math.max(1, Math.floor(rem.length / 3000));
    let best: { nx: number; ny: number; c: number } | null = null;
    let bestScore = 0;
    for (let it = 0; it < 220; it++) {
      const i = rem[rng.int(rem.length)]!;
      let j = -1;
      for (let k = 0; k < 10; k++) {
        const q = rem[rng.int(rem.length)]!;
        const d = Math.hypot(X[q]! - X[i]!, Y[q]! - Y[i]!);
        if (d > 0.4 && d < 3.5) { j = q; break; }
      }
      if (j < 0) continue;
      const dx = X[j]! - X[i]!;
      const dy = Y[j]! - Y[i]!;
      const len = Math.hypot(dx, dy);
      const nx = -dy / len;
      const ny = dx / len;
      const c = nx * X[i]! + ny * Y[i]!;
      let score = 0;
      for (let k = 0; k < rem.length; k += stride) { const p = rem[k]!; if (Math.abs(nx * X[p]! + ny * Y[p]! - c) <= TOL) score += Wt[p]!; }
      if (score > bestScore) { bestScore = score; best = { nx, ny, c }; }
    }
    if (!best) { fails++; continue; }
    let l = best;
    let idx: number[] = [];
    for (let pass = 0; pass < 3; pass++) {
      idx = rem.filter((p) => Math.abs(l.nx * X[p]! + l.ny * Y[p]! - l.c) <= TOL);
      if (idx.length < 8) break;
      l = fitLine(X, Y, Wt, idx);
    }
    if (idx.length >= 24) {
      // trim the ends where the points run off steadily to one side: there the band has caught the start of another
      // wall meeting this one at a shallow angle, which would lengthen this wall and rob the other of its points
      const tOf = (p: number) => -l.ny * X[p]! + l.nx * Y[p]!;
      const res = (p: number) => l.nx * X[p]! + l.ny * Y[p]! - l.c;
      const bins = new Map<number, { s: number; n: number }>();
      for (const p of idx) { const b = Math.floor(tOf(p) / 0.1); const e = bins.get(b) ?? { s: 0, n: 0 }; e.s += res(p); e.n++; bins.set(b, e); }
      const keys = [...bins.keys()].sort((a, b) => a - b);
      const lim = Math.max(0.012, 1.2 * Math.sqrt(idx.reduce((s2, p) => s2 + res(p) ** 2, 0) / idx.length));
      const off = (k: number) => { const e = bins.get(k)!; return e.s / e.n; };
      let lo = 0, hi = keys.length - 1;
      while (hi - lo > 6 && Math.abs(off(keys[lo]!)) > lim && Math.sign(off(keys[lo]!)) === Math.sign(off(keys[lo + 1]!)) && Math.abs(off(keys[lo]!)) >= Math.abs(off(keys[lo + 1]!))) lo++;
      while (hi - lo > 6 && Math.abs(off(keys[hi]!)) > lim && Math.sign(off(keys[hi]!)) === Math.sign(off(keys[hi - 1]!)) && Math.abs(off(keys[hi]!)) >= Math.abs(off(keys[hi - 1]!))) hi--;
      if (lo > 0 || hi < keys.length - 1) {
        const t0 = keys[lo]! * 0.1, t1 = (keys[hi]! + 1) * 0.1;
        idx = idx.filter((p) => { const t = tOf(p); return t >= t0 && t < t1; });
        l = fitLine(X, Y, Wt, idx);
      }
    }
    const d = idx.length >= 8 ? describe(X, Y, l, idx) : null;
    if (!d || d.supportM < MIN_SUPPORT_M || idx.length < 12) {
      // the best remaining candidate is not a wall: retire its points so the search can move on
      for (const p of idx) alive[p] = 0;
      fails++;
      continue;
    }
    // the noisy fringe of a wall already found is not a second wall
    const tm = (d.t0 + d.t1) / 2;
    const mx = l.nx * l.c - l.ny * tm;
    const my = l.ny * l.c + l.nx * tm;
    const echo = lines.some((o) => Math.abs(o.nx * l.ny - o.ny * l.nx) < 0.12 && Math.abs(o.nx * mx + o.ny * my - o.c) < FRINGE && o.supportM >= d.supportM && tm0(o, mx, my));
    // retire the line's points and its noisy fringe, but only along the stretch where the wall was seen: beyond its
    // ends the same line may run close to another wall meeting it at a shallow angle
    for (const p of rem) {
      if (Math.abs(l.nx * X[p]! + l.ny * Y[p]! - l.c) > (echo ? TOL : FRINGE)) continue;
      const t = -l.ny * X[p]! + l.nx * Y[p]!;
      if (t >= d.t0 - 0.1 && t <= d.t1 + 0.1) alive[p] = 0;
    }
    if (echo) continue;
    fails = 0;
    lines.push({ ...l, ...d, inferred: false, idx });
  }
  // ---- 1b. furniture fronts ----
  // A line just inside a parallel wall that was seen right behind it along most of the line's length (above the
  // furniture, or round its ends) is the front of a cupboard or shelf standing against that wall, not a wall. An
  // alcove is not: its back wall is seen only where the main wall has its opening, never beyond both its ends.
  if (ev.path.length) {
    const binsOf = (l: WorkLine, ux: number, uy: number) => new Set(l.idx.map((p) => Math.floor((ux * X[p]! + uy * Y[p]!) / 0.1)));
    const drop = new Set<WorkLine>();
    for (const inner of lines) {
      const tm = (inner.t0 + inner.t1) / 2;
      const mx = inner.nx * inner.c - inner.ny * tm, my = inner.ny * inner.c + inner.nx * tm;
      let near = ev.path[0]!;
      for (const q of ev.path) if (Math.hypot(q.x - mx, q.y - my) < Math.hypot(near.x - mx, near.y - my)) near = q;
      const sIn = inner.nx * near.x + inner.ny * near.y - inner.c; // the phone's side of the line
      for (const outer of lines) {
        if (outer === inner || drop.has(outer)) continue;
        const dot = inner.nx * outer.nx + inner.ny * outer.ny;
        if (Math.abs(dot) < 0.995) continue;
        const sg = Math.sign(dot);
        const sOut = sg * (outer.nx * near.x + outer.ny * near.y) - sg * outer.c;
        // the outer line is farther from the phone, on the same side, between 15 cm and 1.1 m behind
        const gap = Math.abs(sOut) - Math.abs(sIn);
        if (Math.sign(sOut) !== Math.sign(sIn) || gap < 0.15 || gap > 1.1) continue;
        const ux = -inner.ny, uy = inner.nx;
        const a = binsOf(inner, ux, uy), b = binsOf(outer, ux, uy);
        let covered = 0;
        for (const k of a) if (b.has(k) || b.has(k - 1) || b.has(k + 1)) covered++;
        // or, where little is seen above it, the wall behind is seen on both sides of it, beyond each end
        const ia = [...a], ib = [...b];
        const round = Math.min(...ib) <= Math.min(...ia) - 3 && Math.max(...ib) >= Math.max(...ia) + 3;
        if (covered >= 0.6 * a.size || (round && covered >= 0.35 * a.size)) { drop.add(inner); break; }
      }
    }
    for (let i = lines.length - 1; i >= 0; i--) if (drop.has(lines[i]!)) lines.splice(i, 1);
  }
  if (lines.length < 2) return EMPTY('Only one wall has been seen so far. Keep going round the room.');

  // ---- 2. main direction, squaring up ----
  // the room's square grid, from its walls; then again from only the walls within 5 degrees of that grid, so a long
  // wall at a real slant does not turn the grid (a 10 degree wall of 6 m turned it 2.6 degrees, and a short wall
  // squared to the turned grid came out tilted)
  const grid = (keep: (th: number) => boolean) => {
    let s4 = 0, c4 = 0;
    for (const l of lines) { const th = Math.atan2(l.nx, -l.ny); if (keep(th)) { s4 += l.supportM * Math.sin(4 * th); c4 += l.supportM * Math.cos(4 * th); } }
    return s4 === 0 && c4 === 0 ? null : Math.atan2(s4, c4) / 4;
  };
  const offGrid = (th: number, g: number) => { const d = (th - g) / (Math.PI / 2); return Math.abs(d - Math.round(d)) * 90; };
  let theta0 = grid(() => true) ?? 0;
  for (let pass = 0; pass < 2; pass++) theta0 = grid((th) => offGrid(th, theta0) <= 5) ?? theta0;
  if (squareUp) {
    for (const l of lines) {
      const th = Math.atan2(l.nx, -l.ny); // direction angle
      const k = Math.round((th - theta0) / (Math.PI / 2));
      const snapped = theta0 + (k * Math.PI) / 2;
      // how sure the wall's direction is: a long, well-measured wall at a real angle keeps it; a short or scattered one
      // within a few degrees of square is squared (rooms are built square to about 2 degrees, and drift bends walls)
      const sigma = (Math.max(l.rms, 0.01) * Math.sqrt(12)) / (Math.max(l.supportM, 0.3) * Math.sqrt(Math.max(l.idx.length, 1)));
      const tol = opts.squareWithinDeg !== undefined ? (opts.squareWithinDeg * Math.PI) / 180 : Math.min((SQUARE_TOL_DEG * Math.PI) / 180, Math.max((SQUARE_MIN_DEG * Math.PI) / 180, 3 * sigma));
      if (Math.abs(th - snapped) <= tol) {
        const f = fitLine(X, Y, Wt, l.idx, { nx: -Math.sin(snapped), ny: Math.cos(snapped) });
        Object.assign(l, f, describe(X, Y, f, l.idx));
      }
    }
  }
  // merge pieces of one wall (either side of a doorway, or split by a cupboard)
  for (let a = 0; a < lines.length; a++)
    for (let b = lines.length - 1; b > a; b--) {
      const A = lines[a]!;
      const B = lines[b]!;
      const cross = Math.abs(A.nx * B.ny - A.ny * B.nx);
      if (cross > 0.07) continue;
      const tm = (B.t0 + B.t1) / 2;
      const mx = B.nx * B.c - B.ny * tm;
      const my = B.ny * B.c + B.nx * tm;
      if (Math.abs(A.nx * mx + A.ny * my - A.c) > 0.12) continue;
      const idx = [...A.idx, ...B.idx];
      const f = fitLine(X, Y, Wt, idx, squareUp && cross < 1e-9 ? { nx: A.nx, ny: A.ny } : undefined);
      Object.assign(A, f, describe(X, Y, f, idx), { idx });
      lines.splice(b, 1);
    }

  // ---- 3. which side of each line is the room ----
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const freeCells: [number, number][] = [];
  for (const [k, n] of ev.free) {
    if (n < 2) continue;
    const fx = (keyX(k) + 0.5) * EV.freeCellM;
    const fy = (keyY(k) + 0.5) * EV.freeCellM;
    freeCells.push([fx, fy]);
    if (fx < minX) minX = fx;
    if (fy < minY) minY = fy;
    if (fx > maxX) maxX = fx;
    if (fy > maxY) maxY = fy;
  }
  if (freeCells.length < 20) return EMPTY('Not enough open floor has been seen yet.');
  for (let i = 0; i < N; i++) { minX = Math.min(minX, X[i]!); minY = Math.min(minY, Y[i]!); maxX = Math.max(maxX, X[i]!); maxY = Math.max(maxY, Y[i]!); }
  const pad = 0.8;
  minX -= pad; minY -= pad; maxX += pad; maxY += pad;
  const res = Math.max(0.05, Math.max(maxX - minX, maxY - minY) / 520);
  const W = Math.ceil((maxX - minX) / res) + 1;
  const H = Math.ceil((maxY - minY) / res) + 1;
  const freeMask = new Uint8Array(W * H);
  const fr = Math.max(1, Math.round(EV.freeCellM / res / 2));
  for (const [fx, fy] of freeCells) {
    const cx = Math.floor((fx - minX) / res);
    const cy = Math.floor((fy - minY) / res);
    for (let a = -fr; a <= fr; a++) for (let b = -fr; b <= fr; b++) {
      const px = cx + a, py = cy + b;
      if (px >= 0 && py >= 0 && px < W && py < H) freeMask[py * W + px] = 1;
    }
  }
  // closing lines at the edge of the seen space, for walls that were never scanned
  const ux = Math.cos(theta0), uy = Math.sin(theta0);
  const pu = freeCells.map(([x, y]) => x * ux + y * uy).sort((a, b) => a - b);
  const pv = freeCells.map(([x, y]) => -x * uy + y * ux).sort((a, b) => a - b);
  const q = (v: number[], p: number) => v[Math.min(v.length - 1, Math.max(0, Math.round(p * (v.length - 1))))]!;
  const all: FitLine[] = lines.map((l) => ({ nx: l.nx, ny: l.ny, c: l.c, t0: l.t0, t1: l.t1, supportM: l.supportM, rms: l.rms, inferred: false }));
  const closing: [number, number, number][] = [[ux, uy, q(pu, 0.002) - 0.12], [ux, uy, q(pu, 0.998) + 0.12], [-uy, ux, q(pv, 0.002) - 0.12], [-uy, ux, q(pv, 0.998) + 0.12]];
  for (const [nx, ny, c] of closing) {
    // not needed where a measured wall already runs along that side
    if (all.some((l) => !l.inferred && Math.abs(l.nx * nx + l.ny * ny) > 0.97 && Math.abs((l.nx * nx + l.ny * ny > 0 ? l.c : -l.c) - c) < 0.35)) continue;
    all.push({ nx, ny, c, t0: -1e3, t1: 1e3, supportM: 0, rms: 0, inferred: true });
  }

  const barrier = new Uint8Array(W * H);
  const diag = Math.hypot(maxX - minX, maxY - minY);
  const cxm = (minX + maxX) / 2, cym = (minY + maxY) / 2;
  for (const l of all) {
    const tc = -l.ny * cxm + l.nx * cym;
    for (let t = tc - diag; t <= tc + diag; t += res / 2) {
      const bx = l.nx * l.c - l.ny * t;
      const by = l.ny * l.c + l.nx * t;
      for (const o of [-0.5, 0, 0.5]) {
        const px = Math.floor((bx + l.nx * o * res - minX) / res);
        const py = Math.floor((by + l.ny * o * res - minY) / res);
        if (px >= 0 && py >= 0 && px < W && py < H) barrier[py * W + px] = 1;
      }
    }
  }
  const comp = new Int32Array(W * H).fill(-1);
  const compArea: number[] = [];
  const compFree: number[] = [];
  const stack: number[] = [];
  for (let s = 0; s < W * H; s++) {
    if (barrier[s] || comp[s] >= 0) continue;
    const id = compArea.length;
    let area = 0, free = 0;
    comp[s] = id;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop()!;
      area++;
      if (freeMask[i]) free++;
      const x = i % W;
      const push = (j: number) => { if (!barrier[j] && comp[j] < 0) { comp[j] = id; stack.push(j); } };
      if (x > 0) push(i - 1);
      if (x < W - 1) push(i + 1);
      if (i >= W) push(i - W);
      if (i < W * (H - 1)) push(i + W);
    }
    compArea.push(area);
    compFree.push(free);
  }
  // Pieces the person walked through are the room. A piece that was only SEEN joins the room when it is mostly open
  // space and is not on the far side of a measured wall: what is seen through a doorway is another room, not this one.
  const insideComp = compArea.map(() => false);
  const steps = new Map<number, number>();
  for (const p of ev.path) {
    const px = Math.floor((p.x - minX) / res), py = Math.floor((p.y - minY) / res);
    if (px >= 0 && py >= 0 && px < W && py < H && comp[py * W + px]! >= 0) steps.set(comp[py * W + px]!, (steps.get(comp[py * W + px]!) ?? 0) + 1);
  }
  const most = Math.max(0, ...steps.values()), enough = Math.min(most, (opts.walkedShare ?? 0) * ev.path.length);
  for (const [c, k] of steps) if (k >= enough) insideComp[c] = true;
  if (!insideComp.some(Boolean)) {
    // no path recorded (a scan from one spot): start from the piece with the most open space
    let b = -1;
    compFree.forEach((f, i) => { if (b < 0 || f > compFree[b]!) b = i; });
    if (b >= 0) insideComp[b] = true;
  }
  const shared = new Map<number, { total: number; wall: number }>();
  const nC = compArea.length;
  for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
    const i = y * W + x;
    if (!barrier[i]) continue;
    for (const [da, db] of [[-2, 2], [-2 * W, 2 * W]] as const) {
      const a = comp[i + da]!, b = comp[i + db]!;
      if (a < 0 || b < 0 || a === b) continue;
      const key = Math.min(a, b) * nC + Math.max(a, b);
      const e = shared.get(key) ?? { total: 0, wall: 0 };
      e.total++;
      if (ev.hasSurface(minX + (x + 0.5) * res, minY + (y + 0.5) * res, 2, false)) e.wall++;
      shared.set(key, e);
    }
  }
  for (let grew = true; grew; ) {
    grew = false;
    for (const [key, e] of shared) {
      const a = Math.floor(key / nC), b = key % nC;
      if (insideComp[a] === insideComp[b] || e.total < 3 || e.wall / e.total >= 0.5) continue;
      const other = insideComp[a] ? b : a;
      if (compFree[other]! / compArea[other]! >= 0.5 && compArea[other]! * res * res >= 0.2) { insideComp[other] = true; grew = true; }
    }
  }
  let mask: Uint8Array = new Uint8Array(W * H);
  let any = false;
  for (let i = 0; i < W * H; i++) if (comp[i]! >= 0 && insideComp[comp[i]!]) { mask[i] = 1; any = true; }
  if (!any) return EMPTY('The walls seen so far do not enclose the floor that was seen. Keep going round the room.');
  // closing (grow then shrink by 2 pixels) fills the lines that run through the inside of the room
  const morph = (src: Uint8Array, grow: boolean): Uint8Array => {
    const out = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let v = grow ? 0 : 1;
      for (let a = -1; a <= 1 && (grow ? !v : v); a++) for (let b = -1; b <= 1; b++) {
        const xx = x + b, yy = y + a;
        const s = xx >= 0 && yy >= 0 && xx < W && yy < H ? src[yy * W + xx]! : 0;
        if (grow ? s : !s) { v = grow ? 1 : 0; break; }
      }
      out[y * W + x] = v;
    }
    return out;
  };
  mask = morph(morph(morph(morph(mask, true), true), false), false);

  const field = Float32Array.from(mask);
  let ring: WorldPolygon | null = null;
  let ringArea = 0;
  for (const ch of chainSegments(contourSegments(field, H, W, 0.5))) {
    let r: WorldPolygon = ch.map(([x, y]) => ({ x: minX + (x + 0.5) * res, y: minY + (y + 0.5) * res }));
    if (r.length > 1 && Math.hypot(r[0]!.x - r[r.length - 1]!.x, r[0]!.y - r[r.length - 1]!.y) < 1e-9) r = r.slice(0, -1);
    const a = polygonArea(r);
    if (a > ringArea) { ringArea = a; ring = r; }
  }
  if (!ring || ringArea < 1) return EMPTY('The space seen so far is too small to be a room.');
  const raw = simplifyPolyline(ring, res * 1.6, true);

  // ---- 4. corners from the wall lines ----
  const n = raw.length;
  const labelOf = (a: WorldPoint, b: WorldPoint): number => {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-6) return -1;
    const dx = (b.x - a.x) / len, dy = (b.y - a.y) / len;
    let best = -1, bd = res * 2.5 + 0.1;
    all.forEach((l, k) => {
      if (Math.abs(dx * l.nx + dy * l.ny) > 0.21) return; // more than about 12 degrees off the line
      const d = Math.max(Math.abs(l.nx * a.x + l.ny * a.y - l.c), Math.abs(l.nx * b.x + l.ny * b.y - l.c));
      if (d < bd) { bd = d; best = k; }
    });
    return best;
  };
  // runs of consecutive outline edges on the same line
  const runs: { line: number; from: number; to: number }[] = []; // vertices raw[from] .. raw[to] (indices mod n)
  for (let i = 0; i < n; i++) {
    const a = raw[i]!, b = raw[(i + 1) % n]!;
    let lab = labelOf(a, b);
    if (lab < 0 && Math.hypot(b.x - a.x, b.y - a.y) < 0.6) lab = -2; // a short piece on no wall line is a chamfered corner of the raster: dropped
    if (lab === -2) continue;
    const last = runs[runs.length - 1];
    if (last && lab >= 0 && last.line === lab) last.to = i + 1;
    else runs.push({ line: lab, from: i, to: i + 1 });
  }
  if (runs.length > 1 && runs[0]!.line >= 0 && runs[0]!.line === runs[runs.length - 1]!.line) { runs[0]!.from = runs[runs.length - 1]!.from - n; runs.pop(); }
  let polygon: WorldPolygon = [];
  const project = (p: WorldPoint, l: FitLine): WorldPoint => { const d = l.nx * p.x + l.ny * p.y - l.c; return { x: p.x - l.nx * d, y: p.y - l.ny * d }; };
  const at = (i: number) => raw[((i % n) + n) % n]!;
  for (let r = 0; r < runs.length; r++) {
    const A = runs[r]!;
    const B = runs[(r + 1) % runs.length]!;
    const endA = at(A.to);
    const startB = at(B.from);
    if (A.line >= 0 && B.line >= 0) {
      const x = intersect(all[A.line]!, all[B.line]!);
      if (x && Math.hypot(x.x - endA.x, x.y - endA.y) < 0.8 + res * 3) polygon.push(x);
      else { polygon.push(project(endA, all[A.line]!)); polygon.push(project(startB, all[B.line]!)); }
    } else if (A.line >= 0) { polygon.push(project(endA, all[A.line]!)); if (Math.hypot(endA.x - startB.x, endA.y - startB.y) > 0.05) polygon.push(startB); }
    else if (B.line >= 0) { polygon.push(endA); polygon.push(project(startB, all[B.line]!)); }
    else { polygon.push(endA); if (Math.hypot(endA.x - startB.x, endA.y - startB.y) > 0.05) polygon.push(startB); }
    if (B.line < 0) for (let i = B.from + 1; i < B.to; i++) polygon.push(at(i));
  }
  polygon = polygon.filter((p, i) => { const prev = polygon[(i + polygon.length - 1) % polygon.length]!; return Math.hypot(p.x - prev.x, p.y - prev.y) > 0.05; });
  // drop corners that lie on a straight line
  polygon = polygon.filter((p, i) => {
    const a = polygon[(i + polygon.length - 1) % polygon.length]!;
    const b = polygon[(i + 1) % polygon.length]!;
    const cross = (p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x);
    return Math.abs(cross) > 0.02 * Math.hypot(p.x - a.x, p.y - a.y) * Math.hypot(b.x - p.x, b.y - p.y) + 1e-9;
  });
  if (polygon.length < 3 || !isSimplePolygon(polygon)) polygon = raw; // the snapped outline is unusable: keep the traced one
  // counter-clockwise, so the outside is to the right of each edge
  let signed = 0;
  for (let i = 0; i < polygon.length; i++) { const a = polygon[i]!, b = polygon[(i + 1) % polygon.length]!; signed += a.x * b.y - b.x * a.y; }
  if (signed < 0) polygon.reverse();

  // ---- support of each edge ----
  const edges: ScanEdge[] = [];
  let measuredLen = 0, totalLen = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!, b = polygon[(i + 1) % polygon.length]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.round(len / 0.1));
    let hit = 0;
    // a wall seen only above tall furniture is measured too
    for (let k = 0; k <= steps; k++) { const t = k / steps; if (ev.hasSurface(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, 2, false, true)) hit++; }
    const support = hit / (steps + 1);
    edges.push({ a, b, support, inferred: support < 0.35 });
    totalLen += len;
    measuredLen += len * support;
  }
  let rmsW = 0, rmsS = 0;
  for (const l of lines) { rmsW += l.supportM; rmsS += l.supportM * l.rms * l.rms; }
  const result: ScanResult = {
    ok: true, polygon, edges, openings: [], obstacles: [], lines: all,
    quality: { rmsM: rmsW > 0 ? Math.sqrt(rmsS / rmsW) : NaN, measuredShare: totalLen > 0 ? measuredLen / totalLen : 0, areaM2: polygonArea(polygon), wallCells: N, squared: squareUp, angleDeg: (theta0 * 180) / Math.PI },
  };
  if (result.quality.measuredShare < 0.3 || (edges.filter((e) => !e.inferred).length < 3 && result.quality.measuredShare < 0.6)) {
    return { ...EMPTY('Too little of the outline has been seen to draw the room. Keep going round it.'), lines: all, quality: result.quality };
  }
  if (opts.outlineOnly) return result;

  // ---- 5. doorways ----
  edges.forEach((e, ei) => {
    const len = Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y);
    if (len < 0.7) return;
    const dx = (e.b.x - e.a.x) / len, dy = (e.b.y - e.a.y) / len;
    const steps = Math.floor(len / 0.1);
    // A doorway is a stretch without surfaces, mostly open beyond: a spot here and there where nothing happened to be
    // seen through it does not split it, and unseen ends are trimmed off.
    const state = wallSteps(ev, e);
    const accept = (r0: number, r1: number) => {
      // trim the unseen ends: the doorway is from its first to its last open spot, unless the unseen end is short
      // (30 cm or less) and ends at a jamb that was seen: that is the doorway's edge seen at a slant
      let s0 = r0, s1 = r1;
      while (s0 <= s1 && state[s0] !== 'o') s0++;
      while (s1 >= s0 && state[s1] !== 'o') s1--;
      if (s0 > s1) return;
      if (s0 - r0 <= 3 && state[r0 - 1] === '#') s0 = r0;
      if (r1 - s1 <= 3 && state[r1 + 1] === '#') s1 = r1;
      let open = 0;
      for (let k = s0; k <= s1; k++) if (state[k] === 'o') open++;
      if (open < 0.6 * (s1 - s0 + 1)) return;
      // the 10 cm step holding each jamb reads as wall, so the open steps miss on average half a step at each side;
      // 5 cm back makes the error even either way (simulated rooms: -5 or +5 cm in 78 of 85 doors). A reading of
      // 55 cm is a real door seen only in part: no doorway is that narrow, and missing one is worse than a narrow one.
      const width = Math.round(((s1 - s0 + 1) * 0.1 + 0.05) / 0.05) * 0.05;
      if (width >= 0.55 && width <= 3.2 && s0 > 1 && s1 < steps - 1) {
        const m = ((s0 + s1) / 2) * 0.1 + 0.05;
        result.openings.push({ edge: ei, widthM: width, a: { x: e.a.x + dx * (m - width / 2), y: e.a.y + dy * (m - width / 2) }, b: { x: e.a.x + dx * (m + width / 2), y: e.a.y + dy * (m + width / 2) } });
      }
    };
    let start = -1;
    for (let k = 0; k <= steps + 1; k++) {
      if (k <= steps && state[k] !== '#') { if (start < 0) start = k; continue; }
      if (start >= 0) accept(start, k - 1);
      start = -1;
    }
  });

  // ---- 6. furniture ----
  const coarse = new Set<number>();
  const edgeDist = (p: WorldPoint): number => {
    let d = Infinity;
    for (const e of edges) {
      const ex = e.b.x - e.a.x, ey = e.b.y - e.a.y;
      const l2 = ex * ex + ey * ey;
      const t = Math.max(0, Math.min(1, ((p.x - e.a.x) * ex + (p.y - e.a.y) * ey) / (l2 || 1)));
      d = Math.min(d, Math.hypot(p.x - e.a.x - t * ex, p.y - e.a.y - t * ey));
    }
    return d;
  };
  for (const [k, cnt] of ev.low) {
    if (cnt < 0.5) continue;
    const p = { x: (keyX(k) + 0.5) * EV.cellM, y: (keyY(k) + 0.5) * EV.cellM };
    if (!pointInPolygon(p, polygon) || edgeDist(p) < 0.3) continue;
    coarse.add(cellKey(Math.floor(p.x / 0.1), Math.floor(p.y / 0.1)));
  }
  const seen = new Set<number>();
  for (const start of coarse) {
    if (seen.has(start)) continue;
    const cells: number[] = [];
    const st = [start];
    seen.add(start);
    while (st.length) {
      const k = st.pop()!;
      cells.push(k);
      const ix = keyX(k), iy = keyY(k);
      for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) {
        const nk = cellKey(ix + a, iy + b);
        if (coarse.has(nk) && !seen.has(nk)) { seen.add(nk); st.push(nk); }
      }
    }
    if (cells.length < 8) continue; // a table is often seen only round its edge, so a ring of cells is enough
    for (const part of opts.cutFurniture ? cutBlocks(cells, ux, uy, 0.4 * result.quality.areaM2) : [cells]) {
      const { u0, u1, v0, v1 } = boxOf(part, ux, uy);
      if ((u1 - u0) * (v1 - v0) > 0.4 * result.quality.areaM2 || u1 - u0 < 0.25 || v1 - v0 < 0.25) continue;
      const pt = (u: number, v: number): WorldPoint => ({ x: u * ux - v * uy, y: u * uy + v * ux });
      result.obstacles.push([pt(u0, v0), pt(u1, v0), pt(u1, v1), pt(u0, v1)]);
    }
    if (result.obstacles.length >= 40) break;
  }
  return result;
}

/** the box round some 10 cm cells, along the room's grid (its direction is (ux, uy)) */
function boxOf(cells: number[], ux: number, uy: number): { u0: number; u1: number; v0: number; v1: number } {
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const k of cells) {
    const x = (keyX(k) + 0.5) * 0.1, y = (keyY(k) + 0.5) * 0.1;
    const u = x * ux + y * uy, v = -x * uy + y * ux;
    u0 = Math.min(u0, u - 0.05); u1 = Math.max(u1, u + 0.05); v0 = Math.min(v0, v - 0.05); v1 = Math.max(v1, v + 0.05);
  }
  return { u0, u1, v0, v1 };
}

/** How many cells a thing takes up: a table is often seen only round its rim, and what its rim goes round counts too. */
function filled(cells: number[]): number {
  const rows = new Map<number, [number, number]>(), cols = new Map<number, [number, number]>();
  const grow = (m: Map<number, [number, number]>, k: number, v: number) => { const r = m.get(k); if (r) { r[0] = Math.min(r[0], v); r[1] = Math.max(r[1], v); } else m.set(k, [v, v]); };
  for (const k of cells) { grow(rows, keyY(k), keyX(k)); grow(cols, keyX(k), keyY(k)); }
  let n = 0;
  for (const [y, [x0, x1]] of rows) for (let x = x0; x <= x1; x++) { const c = cols.get(x); if (c && y >= c[0] && y <= c[1]) n++; }
  return n;
}

/**
 * Things that touch come as one cluster, and the box round a sofa and a table in an L covers floor people can walk on. A
 * box less than half filled, or too large to be one thing (`largest`, m²), is cut straight across where that saves the most floor, again and again.
 */
function cutBlocks(cells: number[], ux: number, uy: number, largest: number): number[][] {
  const size = (c: number[]) => { const b = boxOf(c, ux, uy); return (b.u1 - b.u0) * (b.v1 - b.v0); };
  const whole = size(cells);
  if (cells.length < 8) return [];
  if ((filled(cells) * 0.01 >= 0.5 * whole && whole <= largest) || whole < 0.5) return [cells];
  let best: [number[], number[]] | null = null, least = 0.85 * whole;
  const b = boxOf(cells, ux, uy);
  for (const [lo, hi, along] of [[b.u0, b.u1, (x: number, y: number) => x * ux + y * uy], [b.v0, b.v1, (x: number, y: number) => -x * uy + y * ux]] as const) {
    for (let c = lo + 0.3; c < hi - 0.25; c += 0.1) {
      const p: number[] = [], q: number[] = [];
      for (const k of cells) (along((keyX(k) + 0.5) * 0.1, (keyY(k) + 0.5) * 0.1) < c ? p : q).push(k);
      if (!p.length || !q.length) continue;
      const s = size(p) + size(q);
      if (s < least) { least = s; best = [p, q]; }
    }
  }
  return best ? best.flatMap((c) => cutBlocks(c, ux, uy, largest)) : [cells];
}
