/**
 * Editing operations on a plan (V4 editor). Pure functions: plan in, plan out, so every one of them can be unit-tested
 * and undone. None of them rebuilds the derived geometry; callers pass the result through `rebuildPlan`.
 */
import { SIM } from '../constants';
import { fastMarchingFlat } from '../engine/fmm';
import { rasterize } from '../engine/grid';
import type { Door, Plan, WallSegment, WorldPoint, WorldPolygon } from '../types';
import { chainSegments, contourSegments } from '../utils/contour';
import { closestOnSegment, dist, polygonArea, simplifyPolyline } from '../utils/geo';
import { datan2, dcos, dsin, hyp } from '../utils/dmath';

export const SAME_POINT_M = 0.02;
const same = (a: WorldPoint, b: WorldPoint): boolean => Math.abs(a.x - b.x) <= SAME_POINT_M && Math.abs(a.y - b.y) <= SAME_POINT_M;

// ---------------------------------------------------------------------------------------------------------------------
// Snapping
// ---------------------------------------------------------------------------------------------------------------------

export type SnapKind = 'vertex' | 'midpoint' | 'wall' | 'angle' | 'align' | 'grid' | 'none';

export interface SnapOptions {
  /** screen pixels per metre: tolerances are in pixels so snapping feels the same at any zoom */
  scale: number;
  /** start of the wall being drawn: enables angle and length snapping */
  from?: WorldPoint | null;
  /** grid step in metres, 0 = off */
  grid: number;
  angle: boolean;
  /** walls to ignore (the ones being dragged) */
  ignore?: Set<string>;
  /** a point to ignore as a vertex target (the vertex being dragged) */
  ignorePoint?: WorldPoint | null;
}

export interface SnapResult {
  p: WorldPoint;
  kind: SnapKind;
  /** helper lines to draw (alignment with another corner, the angle ray) */
  guides: [WorldPoint, WorldPoint][];
  /** angle of the wall being drawn, degrees, when `from` is given */
  angleDeg?: number;
}

export const ANGLE_STEP_DEG = 15;
const ANGLE_TOL_DEG = 5;

/**
 * Where a pointer position should land. In order: an existing corner, the middle of a wall, a point on a wall, a round
 * angle from the start point (0, 15, 30, 45 ... degrees) with the length rounded to the grid, alignment with another
 * corner, the grid.
 */
export function snapPoint(plan: Plan | null, raw: WorldPoint, o: SnapOptions): SnapResult {
  const px = (n: number) => n / Math.max(1e-6, o.scale);
  const segs = (plan?.wallSegments ?? []).filter((s) => !o.ignore?.has(s.id));
  const guides: [WorldPoint, WorldPoint][] = [];
  const skip = (p: WorldPoint) => !!o.ignorePoint && same(p, o.ignorePoint);

  // 1. corners
  let best: WorldPoint | null = null;
  let bd = Math.max(0.15, px(12));
  for (const s of segs)
    for (const e of [s.a, s.b]) {
      if (skip(e)) continue;
      const d = dist(e, raw);
      if (d < bd) { bd = d; best = e; }
    }
  if (best) return { p: { ...best }, kind: 'vertex', guides, angleDeg: o.from ? angleOf(o.from, best) : undefined };

  // 2. middle of a wall
  bd = Math.max(0.12, px(9));
  for (const s of segs) {
    const m = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
    const d = dist(m, raw);
    if (d < bd) { bd = d; best = m; }
  }
  if (best) return { p: best, kind: 'midpoint', guides, angleDeg: o.from ? angleOf(o.from, best) : undefined };

  // 3. a round angle from the start point
  let p = { ...raw };
  let kind: SnapKind = 'none';
  let angleDeg: number | undefined;
  if (o.from) {
    const dx = raw.x - o.from.x;
    const dy = raw.y - o.from.y;
    const len = hyp(dx, dy);
    angleDeg = (datan2(dy, dx) * 180) / Math.PI;
    if (o.angle && len > 1e-6) {
      const snapped = Math.round(angleDeg / ANGLE_STEP_DEG) * ANGLE_STEP_DEG;
      if (Math.abs(snapped - angleDeg) <= ANGLE_TOL_DEG) {
        const a = (snapped * Math.PI) / 180;
        const along = dx * dcos(a) + dy * dsin(a);
        const l = o.grid > 0 ? Math.max(o.grid, Math.round(along / o.grid) * o.grid) : along;
        p = { x: o.from.x + dcos(a) * l, y: o.from.y + dsin(a) * l };
        // keep exact zeros for axis-aligned walls
        if (snapped % 180 === 0) p.y = o.from.y;
        if ((snapped - 90) % 180 === 0) p.x = o.from.x;
        kind = 'angle';
        angleDeg = snapped;
      }
    }
  }

  // 4. a point on a wall (so a partition can end exactly on the wall it meets)
  bd = Math.max(0.12, px(9));
  let onWall: WorldPoint | null = null;
  for (const s of segs) {
    const c = closestOnSegment(kind === 'angle' ? p : raw, s.a, s.b);
    if (c.d < bd && c.t > 0.001 && c.t < 0.999) { bd = c.d; onWall = c.point; }
  }
  if (onWall) return { p: onWall, kind: 'wall', guides, angleDeg: o.from ? angleOf(o.from, onWall) : undefined };
  if (kind === 'angle') {
    guides.push([o.from!, p]);
    return { p, kind, guides, angleDeg };
  }

  // 5. alignment with another corner (same x or same y), then the grid
  const tol = Math.max(0.1, px(8));
  let ax: WorldPoint | null = null;
  let ay: WorldPoint | null = null;
  let dxBest = tol;
  let dyBest = tol;
  const corners: WorldPoint[] = segs.flatMap((s) => [s.a, s.b]);
  if (o.from) corners.push(o.from);
  for (const c of corners) {
    if (skip(c)) continue;
    if (Math.abs(c.x - raw.x) < dxBest) { dxBest = Math.abs(c.x - raw.x); ax = c; }
    if (Math.abs(c.y - raw.y) < dyBest) { dyBest = Math.abs(c.y - raw.y); ay = c; }
  }
  const g = (v: number) => (o.grid > 0 ? Math.round(v / o.grid) * o.grid : v);
  p = { x: ax ? ax.x : g(raw.x), y: ay ? ay.y : g(raw.y) };
  if (ax) guides.push([ax, p]);
  if (ay) guides.push([ay, p]);
  return { p, kind: ax || ay ? 'align' : o.grid > 0 ? 'grid' : 'none', guides, angleDeg: o.from ? angleOf(o.from, p) : undefined };
}

function angleOf(a: WorldPoint, b: WorldPoint): number {
  return (datan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
}

// ---------------------------------------------------------------------------------------------------------------------
// Walls
// ---------------------------------------------------------------------------------------------------------------------

/** Doors keep their place along a wall (as a fraction of its length) and their width when the wall moves or changes length. */
function refitDoors(doors: Door[], before: WallSegment[], after: WallSegment[]): Door[] {
  const oldBy = new Map(before.map((s) => [s.id, s]));
  const newBy = new Map(after.map((s) => [s.id, s]));
  const out: Door[] = [];
  for (const d of doors) {
    const o = oldBy.get(d.wallId);
    const n = newBy.get(d.wallId);
    if (!o || !n) { if (!o) out.push(d); continue; } // a door on no known wall is left alone; a door whose wall is gone is dropped
    if (same(o.a, n.a) && same(o.b, n.b)) { out.push(d); continue; }
    const oldLen = dist(o.a, o.b) || 1;
    const mid = { x: (d.startWorld.x + d.endWorld.x) / 2, y: (d.startWorld.y + d.endWorld.y) / 2 };
    const t = closestOnSegment(mid, o.a, o.b).t;
    const len = dist(n.a, n.b);
    if (len < d.widthM + 0.02) continue; // the wall is now shorter than the door
    const ux = (n.b.x - n.a.x) / len;
    const uy = (n.b.y - n.a.y) / len;
    const half = d.widthM / 2;
    const c = Math.min(len - half, Math.max(half, (t * oldLen * len) / oldLen));
    out.push({ ...d, startWorld: { x: n.a.x + ux * (c - half), y: n.a.y + uy * (c - half) }, endWorld: { x: n.a.x + ux * (c + half), y: n.a.y + uy * (c + half) } });
  }
  return out;
}

function withWalls(plan: Plan, segs: WallSegment[]): Plan {
  const before = plan.wallSegments ?? [];
  const clean = segs.filter((s) => dist(s.a, s.b) >= 0.05);
  const doors = refitDoors(plan.doors, before, clean);
  const gone = new Set(plan.doors.filter((d) => !doors.some((x) => x.id === d.id)).map((d) => d.id));
  return {
    ...plan,
    wallSegments: clean,
    doors,
    hazards: gone.size ? plan.hazards.filter((h) => !(h.doorId && gone.has(h.doorId))) : plan.hazards,
    // a scanned plan's outline follows its walls once they are edited
    source: plan.source,
  };
}

/** Move a corner: every wall end that sits on `from` goes to `to`, so walls that met there still meet. */
export function moveVertex(plan: Plan, from: WorldPoint, to: WorldPoint): Plan {
  const segs = (plan.wallSegments ?? []).map((s) => ({ ...s, a: same(s.a, from) ? { ...to } : s.a, b: same(s.b, from) ? { ...to } : s.b }));
  return withWalls(plan, segs);
}

/** Slide a whole wall; the walls joined to its ends stretch to follow. */
export function moveWall(plan: Plan, wallId: string, dx: number, dy: number): Plan {
  const w = (plan.wallSegments ?? []).find((s) => s.id === wallId);
  if (!w) return plan;
  const a = { ...w.a };
  const b = { ...w.b };
  const na = { x: a.x + dx, y: a.y + dy };
  const nb = { x: b.x + dx, y: b.y + dy };
  const segs = (plan.wallSegments ?? []).map((s) => ({
    ...s,
    a: same(s.a, a) ? { ...na } : same(s.a, b) ? { ...nb } : s.a,
    b: same(s.b, a) ? { ...na } : same(s.b, b) ? { ...nb } : s.b,
  }));
  return withWalls(plan, segs);
}

/** Give a wall an exact length by moving its second end (and whatever is joined to it) along the wall. */
export function setWallLength(plan: Plan, wallId: string, lengthM: number): Plan {
  const w = (plan.wallSegments ?? []).find((s) => s.id === wallId);
  if (!w || !(lengthM >= 0.1)) return plan;
  const len = dist(w.a, w.b) || 1;
  const to = { x: w.a.x + ((w.b.x - w.a.x) / len) * lengthM, y: w.a.y + ((w.b.y - w.a.y) / len) * lengthM };
  return moveVertex(plan, w.b, to);
}

/** Cut a wall in two at the point nearest to `at`. Doors stay on whichever half they are in. */
export function splitWall(plan: Plan, wallId: string, at: WorldPoint, newId: string): Plan {
  const segs = plan.wallSegments ?? [];
  const w = segs.find((s) => s.id === wallId);
  if (!w) return plan;
  const c = closestOnSegment(at, w.a, w.b);
  if (c.t < 0.02 || c.t > 0.98) return plan;
  const first: WallSegment = { id: w.id, a: w.a, b: c.point };
  const second: WallSegment = { id: newId, a: c.point, b: w.b };
  const doors = plan.doors.map((d) => {
    if (d.wallId !== w.id) return d;
    const mid = { x: (d.startWorld.x + d.endWorld.x) / 2, y: (d.startWorld.y + d.endWorld.y) / 2 };
    return closestOnSegment(mid, w.a, w.b).t > c.t ? { ...d, wallId: newId } : d;
  });
  return { ...plan, doors, wallSegments: segs.flatMap((s) => (s.id === w.id ? [first, second] : [s])) };
}

export function deleteWall(plan: Plan, wallId: string): Plan {
  const on = new Set(plan.doors.filter((d) => d.wallId === wallId).map((d) => d.id));
  return {
    ...plan,
    wallSegments: (plan.wallSegments ?? []).filter((s) => s.id !== wallId),
    doors: plan.doors.filter((d) => !on.has(d.id)),
    hazards: plan.hazards.filter((h) => !(h.doorId && on.has(h.doorId))),
    clusterExitAssignment: Object.fromEntries(Object.entries(plan.clusterExitAssignment ?? {}).filter(([, e]) => !on.has(e))),
  };
}

/** Slide a door along its wall so that its middle is as near to `at` as the wall allows. */
export function slideDoor(plan: Plan, doorId: string, at: WorldPoint): Plan {
  const d = plan.doors.find((x) => x.id === doorId);
  const w = d ? (plan.wallSegments ?? []).find((s) => s.id === d.wallId) : undefined;
  if (!d || !w) return plan;
  const len = dist(w.a, w.b);
  if (len < d.widthM) return plan;
  const ux = (w.b.x - w.a.x) / len;
  const uy = (w.b.y - w.a.y) / len;
  const half = d.widthM / 2;
  const c = Math.min(len - half, Math.max(half, (at.x - w.a.x) * ux + (at.y - w.a.y) * uy));
  const moved = { ...d, startWorld: { x: w.a.x + ux * (c - half), y: w.a.y + uy * (c - half) }, endWorld: { x: w.a.x + ux * (c + half), y: w.a.y + uy * (c + half) } };
  return { ...plan, doors: plan.doors.map((x) => (x.id === doorId ? moved : x)) };
}

/** The four walls of a rectangular room. */
export function rectangleWalls(a: WorldPoint, b: WorldPoint, id: (k: number) => string): WallSegment[] {
  const x0 = Math.min(a.x, b.x);
  const x1 = Math.max(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const y1 = Math.max(a.y, b.y);
  const c = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  return c.map((p, i) => ({ id: id(i), a: p, b: c[(i + 1) % 4]! }));
}

/** New walls, minus any that would lie exactly on top of a wall that is already there (rooms sharing a wall). */
export function addWalls(plan: Plan, walls: WallSegment[]): Plan {
  const have = plan.wallSegments ?? [];
  const dup = (w: WallSegment) => have.some((s) => (same(s.a, w.a) && same(s.b, w.b)) || (same(s.a, w.b) && same(s.b, w.a)));
  return { ...plan, wallSegments: [...have, ...walls.filter((w) => dist(w.a, w.b) >= 0.05 && !dup(w))] };
}

// ---------------------------------------------------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------------------------------------------------

/** Add obstacles, keeping labels and ids in step with the polygons (three parallel lists until obstacles become objects). */
export function addObstacles(plan: Plan, polys: WorldPolygon[], label: string, newId: () => string): Plan {
  const n = plan.obstaclesWorld.length;
  const labels = Array.from({ length: n }, (_, k) => plan.obstacleLabels?.[k] ?? '');
  const ids = Array.from({ length: n }, (_, k) => plan.obstacleIds?.[k] ?? `obstacle-${k + 1}`);
  return { ...plan, obstaclesWorld: [...plan.obstaclesWorld, ...polys], obstacleLabels: [...labels, ...polys.map(() => label)], obstacleIds: [...ids, ...polys.map(() => newId())] };
}

export function removeObstacle(plan: Plan, index: number): Plan {
  const keep = <T,>(a: T[] | undefined): T[] | undefined => (a ? a.filter((_, i) => i !== index) : a);
  return { ...plan, obstaclesWorld: plan.obstaclesWorld.filter((_, i) => i !== index), obstacleLabels: keep(plan.obstacleLabels), obstacleIds: keep(plan.obstacleIds) };
}

export const rectPoly = (a: WorldPoint, b: WorldPoint): WorldPolygon => {
  const x0 = Math.min(a.x, b.x);
  const x1 = Math.max(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const y1 = Math.max(a.y, b.y);
  return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
};

export const movePoly = (poly: WorldPolygon, dx: number, dy: number): WorldPolygon => poly.map((p) => ({ x: p.x + dx, y: p.y + dy }));

/**
 * Rows of furniture (desks, benches, display tables) filling a rectangle: `rows` x `cols` blocks with equal aisles
 * between them. Returns nothing if the pieces do not fit with at least `minAisleM` between them.
 */
export function furnitureGrid(area: WorldPolygon, rows: number, cols: number, itemW: number, itemD: number, minAisleM = 0.3): WorldPolygon[] {
  const xs = area.map((p) => p.x);
  const ys = area.map((p) => p.y);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  if (rows < 1 || cols < 1 || itemW <= 0 || itemD <= 0) return [];
  const gapX = cols > 1 ? (x1 - x0 - cols * itemW) / (cols - 1) : 0;
  const gapY = rows > 1 ? (y1 - y0 - rows * itemD) / (rows - 1) : 0;
  if (x1 - x0 < cols * itemW - 1e-9 || y1 - y0 < rows * itemD - 1e-9) return [];
  if ((cols > 1 && gapX < minAisleM && rows > 1 && gapY < minAisleM)) return [];
  const out: WorldPolygon[] = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const ax = x0 + c * (itemW + gapX);
      const ay = y0 + r * (itemD + gapY);
      out.push(rectPoly({ x: ax, y: ay }, { x: ax + itemW, y: ay + itemD }));
    }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Rooms
// ---------------------------------------------------------------------------------------------------------------------

export interface Room {
  polygon: WorldPolygon;
  /** open floor inside it, m² */
  areaM2: number;
}

/**
 * The room that contains a point: the floor that can be reached from it without passing through a door or a wall.
 * Used by "fill a room with people" and to label rooms with their area.
 */
export function roomAt(plan: Plan, p: WorldPoint): Room | null {
  if (plan.buildingPerimeterWorld.length < 3) return null;
  let g;
  try {
    g = rasterize({ ...plan, doors: [], metresPerCell: Math.max(plan.metresPerCell, SIM.defaultMetresPerCell) });
  } catch {
    return null;
  }
  const col = Math.floor((p.x - g.originX) / g.metresPerCell);
  const row = Math.floor((p.y - g.originY) / g.metresPerCell);
  if (row < 0 || col < 0 || row >= g.rows || col >= g.cols || !g.walk[row * g.cols + col]) return null;
  const T = fastMarchingFlat(g.walk, g.rows, g.cols, [row * g.cols + col], 1, g.metresPerCell, g.links, undefined, { diag: g.diag });
  // pad by one sample all round so the outline closes at the edges of the grid
  const W = g.cols + 2;
  const H = g.rows + 2;
  const inside = new Float32Array(W * H);
  let cells = 0;
  for (let r = 0; r < g.rows; r++)
    for (let c = 0; c < g.cols; c++) if (Number.isFinite(T[r * g.cols + c]!)) { inside[(r + 1) * W + c + 1] = 1; cells++; }
  if (cells === 0) return null;
  const chains = chainSegments(contourSegments(inside, H, W, 0.5));
  let best: WorldPolygon | null = null;
  let bestArea = 0;
  for (const ch of chains) {
    let ring: WorldPolygon = ch.map(([x, y]) => ({ x: g.originX + (x - 0.5) * g.metresPerCell, y: g.originY + (y - 0.5) * g.metresPerCell }));
    if (ring.length > 1 && dist(ring[0]!, ring[ring.length - 1]!) < 1e-6) ring = ring.slice(0, -1);
    const a = polygonArea(ring);
    if (a > bestArea) { bestArea = a; best = ring; }
  }
  if (!best) return null;
  const polygon = simplifyPolyline(best, g.metresPerCell * 0.75, true);
  return polygon.length >= 3 ? { polygon, areaM2: cells * g.metresPerCell * g.metresPerCell } : null;
}

/** Rule-of-thumb floor space per person by use. Planning aids only: the figure that applies is the one in your local building code. */
export const OCCUPANCY_PRESETS: { id: string; label: string; m2PerPerson: number }[] = [
  { id: 'standing', label: 'Standing crowd', m2PerPerson: 0.5 },
  { id: 'seated', label: 'Seated audience', m2PerPerson: 0.8 },
  { id: 'dining', label: 'Dining / canteen', m2PerPerson: 1.5 },
  { id: 'classroom', label: 'Classroom', m2PerPerson: 2 },
  { id: 'shop', label: 'Shop floor', m2PerPerson: 4 },
  { id: 'office', label: 'Office', m2PerPerson: 10 },
];
