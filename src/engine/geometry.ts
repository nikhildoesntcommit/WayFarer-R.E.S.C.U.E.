import { SIM } from '../constants';
import type { Door, Plan, WorldPolygon } from '../types';
import { hyp } from '../utils/dmath';

/**
 * Solid geometry (V4). Walls are no longer turned into blocked grid cells: every wall face is kept as an exact line
 * segment, with the door openings cut out of it. People cannot cross a solid edge, the route field cannot leak through
 * one, and a 0.9 m door is 0.9 m wide whatever the grid resolution.
 */
export interface SolidIndex {
  /** x0,y0,x1,y1 for every solid edge */
  edges: Float64Array;
  count: number;
  /** bucket grid (CSR): edges that pass within `reachM` of each bucket */
  bx0: number;
  by0: number;
  bsize: number;
  bcols: number;
  brows: number;
  start: Int32Array;
  items: Int32Array;
  reachM: number;
}

const DOOR_CLIP_EXTRA_M = 0.15;

/** Parameter interval [t0,t1] of segment P->Q that lies inside the door's clearing rectangle, or null. */
function clipToDoor(px: number, py: number, qx: number, qy: number, d: Door, halfPerp: number): [number, number] | null {
  const dx = d.endWorld.x - d.startWorld.x;
  const dy = d.endWorld.y - d.startWorld.y;
  const len = hyp(dx, dy);
  if (len < 1e-9) return null;
  const ux = dx / len;
  const uy = dy / len;
  // door-local coordinates: a along the door (0..len), b across it (-halfPerp..halfPerp)
  const a0 = (px - d.startWorld.x) * ux + (py - d.startWorld.y) * uy;
  const b0 = -(px - d.startWorld.x) * uy + (py - d.startWorld.y) * ux;
  const a1 = (qx - d.startWorld.x) * ux + (qy - d.startWorld.y) * uy;
  const b1 = -(qx - d.startWorld.x) * uy + (qy - d.startWorld.y) * ux;
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number): boolean => {
    // p*t <= q
    if (Math.abs(p) < 1e-12) return q >= 0;
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
    else { if (r < t0) return false; if (r < t1) t1 = r; }
    return true;
  };
  const eps = 1e-6;
  if (!clip(-(a1 - a0), a0 + eps)) return null;
  if (!clip(a1 - a0, len + eps - a0)) return null;
  if (!clip(-(b1 - b0), b0 + halfPerp)) return null;
  if (!clip(b1 - b0, halfPerp - b0)) return null;
  return t1 - t0 > 1e-9 ? [t0, t1] : null;
}

function pushEdgeMinusDoors(out: number[], px: number, py: number, qx: number, qy: number, doors: Door[], halfPerp: number): void {
  const cuts: [number, number][] = [];
  for (const d of doors) {
    const c = clipToDoor(px, py, qx, qy, d, halfPerp);
    if (c) cuts.push(c);
  }
  if (cuts.length === 0) { out.push(px, py, qx, qy); return; }
  cuts.sort((a, b) => a[0] - b[0]);
  let t = 0;
  const len = hyp(qx - px, qy - py);
  const emit = (a: number, b: number) => {
    if ((b - a) * len > 1e-4) out.push(px + (qx - px) * a, py + (qy - py) * a, px + (qx - px) * b, py + (qy - py) * b);
  };
  for (const [a, b] of cuts) {
    if (a > t) emit(t, a);
    if (b > t) t = b;
  }
  if (t < 1) emit(t, 1);
}

/** Every solid edge of a plan: wall faces and the outline with door openings removed, door jambs, obstacle outlines. */
export function solidEdges(plan: Plan): Float64Array {
  const out: number[] = [];
  const halfPerp = SIM.wallThicknessM / 2 + DOOR_CLIP_EXTRA_M;
  const polys: WorldPolygon[] = [...plan.wallsWorld];
  if (plan.buildingPerimeterWorld.length >= 3) polys.push(plan.buildingPerimeterWorld);
  for (const poly of polys) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!;
      const q = poly[(i + 1) % poly.length]!;
      pushEdgeMinusDoors(out, p.x, p.y, q.x, q.y, plan.doors, halfPerp);
    }
  }
  // jambs: the cut ends of the wall on either side of a door
  const h = SIM.wallThicknessM / 2;
  for (const d of plan.doors) {
    const dx = d.endWorld.x - d.startWorld.x;
    const dy = d.endWorld.y - d.startWorld.y;
    const len = hyp(dx, dy);
    if (len < 1e-9) continue;
    const nx = (-dy / len) * h;
    const ny = (dx / len) * h;
    out.push(d.startWorld.x - nx, d.startWorld.y - ny, d.startWorld.x + nx, d.startWorld.y + ny);
    out.push(d.endWorld.x - nx, d.endWorld.y - ny, d.endWorld.x + nx, d.endWorld.y + ny);
  }
  for (const poly of plan.obstaclesWorld) {
    if (poly.length < 2) continue;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!;
      const q = poly[(i + 1) % poly.length]!;
      out.push(p.x, p.y, q.x, q.y);
    }
  }
  return Float64Array.from(out);
}

export function buildSolidIndex(edges: Float64Array, minX: number, minY: number, maxX: number, maxY: number, reachM = 0.8, bsize = 1.0): SolidIndex {
  const count = edges.length / 4;
  const bx0 = minX - reachM;
  const by0 = minY - reachM;
  const bcols = Math.max(1, Math.ceil((maxX - minX + 2 * reachM) / bsize));
  const brows = Math.max(1, Math.ceil((maxY - minY + 2 * reachM) / bsize));
  const counts = new Int32Array(bcols * brows + 1);
  const visit = (fn: (b: number, e: number) => void) => {
    for (let e = 0; e < count; e++) {
      const x0 = edges[4 * e]!, y0 = edges[4 * e + 1]!, x1 = edges[4 * e + 2]!, y1 = edges[4 * e + 3]!;
      const c0 = Math.max(0, Math.floor((Math.min(x0, x1) - reachM - bx0) / bsize));
      const c1 = Math.min(bcols - 1, Math.floor((Math.max(x0, x1) + reachM - bx0) / bsize));
      const r0 = Math.max(0, Math.floor((Math.min(y0, y1) - reachM - by0) / bsize));
      const r1 = Math.min(brows - 1, Math.floor((Math.max(y0, y1) + reachM - by0) / bsize));
      for (let r = r0; r <= r1; r++)
        for (let c = c0; c <= c1; c++) {
          fn(r * bcols + c, e);
        }
    }
  };
  visit((b) => { counts[b + 1] = counts[b + 1]! + 1; });
  for (let i = 0; i < bcols * brows; i++) counts[i + 1] = counts[i + 1]! + counts[i]!;
  const items = new Int32Array(counts[bcols * brows]!);
  const fill = counts.slice(0, bcols * brows);
  visit((b, e) => { items[fill[b]!] = e; fill[b] = fill[b]! + 1; });
  return { edges, count, bx0, by0, bsize, bcols, brows, start: counts, items, reachM };
}

export function bucketOf(s: SolidIndex, x: number, y: number): number {
  const c = Math.floor((x - s.bx0) / s.bsize);
  const r = Math.floor((y - s.by0) / s.bsize);
  if (c < 0 || r < 0 || c >= s.bcols || r >= s.brows) return -1;
  return r * s.bcols + c;
}

const orient = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

/** Do the closed segments AB and CD share a point? */
export function segmentsCross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const d1 = orient(cx, cy, dx, dy, ax, ay);
  const d2 = orient(cx, cy, dx, dy, bx, by);
  const d3 = orient(ax, ay, bx, by, cx, cy);
  const d4 = orient(ax, ay, bx, by, dx, dy);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const on = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    Math.min(px, qx) - 1e-12 <= rx && rx <= Math.max(px, qx) + 1e-12 && Math.min(py, qy) - 1e-12 <= ry && ry <= Math.max(py, qy) + 1e-12;
  if (d1 === 0 && on(cx, cy, dx, dy, ax, ay)) return true;
  if (d2 === 0 && on(cx, cy, dx, dy, bx, by)) return true;
  if (d3 === 0 && on(ax, ay, bx, by, cx, cy)) return true;
  if (d4 === 0 && on(ax, ay, bx, by, dx, dy)) return true;
  return false;
}

/** Does the straight move A -> B cross a solid edge? (A and B no more than `reachM` apart.) */
export function moveBlocked(s: SolidIndex, ax: number, ay: number, bx: number, by: number): boolean {
  const b = bucketOf(s, ax, ay);
  if (b < 0) return false;
  const E = s.edges;
  for (let k = s.start[b]!; k < s.start[b + 1]!; k++) {
    const e = 4 * s.items[k]!;
    if (segmentsCross(ax, ay, bx, by, E[e]!, E[e + 1]!, E[e + 2]!, E[e + 3]!)) return true;
  }
  return false;
}

/** Distance from (x,y) to the nearest solid edge within reach (Infinity if none), and the closest point. */
export function nearestSolid(s: SolidIndex, x: number, y: number, out?: { x: number; y: number }): number {
  const b = bucketOf(s, x, y);
  if (b < 0) return Infinity;
  const E = s.edges;
  let best = Infinity;
  for (let k = s.start[b]!; k < s.start[b + 1]!; k++) {
    const e = 4 * s.items[k]!;
    const x0 = E[e]!, y0 = E[e + 1]!;
    const ex = E[e + 2]! - x0;
    const ey = E[e + 3]! - y0;
    const l2 = ex * ex + ey * ey;
    let t = l2 > 0 ? ((x - x0) * ex + (y - y0) * ey) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const cx = x0 + t * ex;
    const cy = y0 + t * ey;
    const d2 = (x - cx) * (x - cx) + (y - cy) * (y - cy);
    if (d2 < best) { best = d2; if (out) { out.x = cx; out.y = cy; } }
  }
  return Math.sqrt(best);
}
