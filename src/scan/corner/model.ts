import { SIM } from '../../constants';
import { buildFromSpec } from '../../templates/catalogue';
import type { Plan, ScanInfo, WorldPoint } from '../../types';
import { offsetOutline } from '../planBuilder';

/**
 * The corner scan: the phone is held at a known height and aimed at points on the floor. The angle below the horizon
 * and the compass heading give each point's position (d = h / tan θ). Corners of the floor make the room; the two
 * sides of each doorway, where the frame meets the floor, make a door on the nearest wall.
 */

export interface ScanDoor { a: WorldPoint; b: WorldPoint }

export interface SnappedDoor { wall: number; at: WorldPoint; widthM: number; t0: number; t1: number }

export const MIN_DOOR_M = 0.6;
export const MAX_DOOR_M = 3;

/** Signed area (positive: anticlockwise). */
export function signedArea(p: WorldPoint[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) { const a = p[i]!; const b = p[(i + 1) % p.length]!; s += a.x * b.y - b.x * a.y; }
  return s / 2;
}

export function area(p: WorldPoint[]): number { return Math.abs(signedArea(p)); }

export function wallLengths(p: WorldPoint[]): number[] {
  return p.map((a, i) => { const b = p[(i + 1) % p.length]!; return Math.hypot(b.x - a.x, b.y - a.y); });
}

/** True if two walls of the outline cross each other (the corners were taken out of order). */
export function selfCrossing(p: WorldPoint[]): boolean {
  const n = p.length;
  const cross = (a: WorldPoint, b: WorldPoint, c: WorldPoint) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(i - j) <= 1 || (i === 0 && j === n - 1)) continue;
      const a = p[i]!, b = p[(i + 1) % n]!, c = p[j]!, d = p[(j + 1) % n]!;
      const d1 = cross(a, b, c), d2 = cross(a, b, d), d3 = cross(c, d, a), d4 = cross(c, d, b);
      if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
    }
  }
  return false;
}

/** A wall within this many degrees of one of the room's two directions is taken to be square to it. */
const SQUARE_TOL_DEG = 28;

export interface Squared { corners: WorldPoint[]; /** some walls were made square */ squared: boolean; /** furthest any corner was moved (m) */ movedM: number; /** the room's direction (radians), by which to turn it to lie straight */ turn: number }

/**
 * The room with square corners that lies closest to the corners as aimed at. Every wall near one of the room's two
 * directions is made to run exactly along it; the corners are then moved as little as possible (least squares, each
 * corner weighted by how well it can be aimed at from where the person stood: a far corner is less certain than a near
 * one). Works for any outline, L-shapes included. A wall that really runs at a slant stays at a slant.
 *
 * A wall along x ties the y of its two corners together, and one along y their x: each tied group takes the weighted mean
 * of its members, which is the exact least-squares answer for a given direction. The direction is then searched for.
 */
export function squareFit(p: WorldPoint[], phoneHeightM = 1.4): Squared {
  const n = p.length;
  const none: Squared = { corners: p, squared: false, movedM: 0, turn: 0 };
  if (n < 4) return none;
  const lens = wallLengths(p);
  const w = p.map((q) => { const d = Math.hypot(q.x, q.y); return 1 / ((d * d + phoneHeightM * phoneHeightM) / phoneHeightM) ** 2; });
  const ang = p.map((a, i) => { const b = p[(i + 1) % n]!; return Math.atan2(b.y - a.y, b.x - a.x); });
  // the room's direction modulo 90 degrees: the mean of four times each wall's angle, long walls counting more
  let sx = 0, sy = 0;
  ang.forEach((t, i) => { sx += lens[i]! * Math.cos(4 * t); sy += lens[i]! * Math.sin(4 * t); });
  const start = Math.atan2(sy, sx) / 4;
  const tol = (SQUARE_TOL_DEG * Math.PI) / 180;

  const fit = (theta: number): { corners: WorldPoint[]; cost: number; tied: number } => {
    const c = Math.cos(theta), s = Math.sin(theta);
    const r = p.map((q) => ({ x: q.x * c + q.y * s, y: -q.x * s + q.y * c }));
    const root = { x: p.map((_, i) => i), y: p.map((_, i) => i) };
    const find = (g: number[], i: number): number => { while (g[i] !== i) i = g[i]!; return i; };
    let tied = 0;
    ang.forEach((t, i) => {
      const j = (i + 1) % n;
      const quarter = Math.round((t - theta) / (Math.PI / 2));
      if (Math.abs(t - theta - (quarter * Math.PI) / 2) > tol) return;
      const g = Math.abs(quarter) % 2 === 0 ? root.y : root.x;
      g[find(g, i)] = find(g, j);
      tied++;
    });
    const settle = (k: 'x' | 'y'): number[] => {
      const sum = new Array<number>(n).fill(0), wt = new Array<number>(n).fill(0);
      r.forEach((q, i) => { const g = find(root[k], i); sum[g]! += w[i]! * q[k]; wt[g]! += w[i]!; });
      return r.map((_, i) => { const g = find(root[k], i); return sum[g]! / wt[g]!; });
    };
    const X = settle('x'), Y = settle('y');
    let cost = 0;
    r.forEach((q, i) => { cost += w[i]! * ((X[i]! - q.x) ** 2 + (Y[i]! - q.y) ** 2); });
    return { corners: X.map((x, i) => ({ x: x * c - Y[i]! * s, y: x * s + Y[i]! * c })), cost, tied };
  };
  let best = { theta: start, ...fit(start) };
  for (const step of [2, 0.25, 0.03]) {
    const at = best.theta;
    for (let k = -8; k <= 8; k++) {
      const theta = at + (k * step * Math.PI) / 180;
      const f = fit(theta);
      if (f.tied > best.tied || (f.tied === best.tied && f.cost < best.cost)) best = { theta, ...f };
    }
  }
  if (best.tied < 2) return none;
  // a room whose walls would vanish or cross is not a square room: leave it as it was measured
  const out = wallLengths(best.corners);
  if (out.some((L, i) => L < 0.3 && lens[i]! >= 0.5) || selfCrossing(best.corners)) return none;
  return { corners: best.corners, squared: true, movedM: Math.max(...p.map((q, i) => Math.hypot(q.x - best.corners[i]!.x, q.y - best.corners[i]!.y))), turn: best.theta };
}

/** The wall a doorway belongs to, and where along it, from the two points taken at its sides. */
export function snapDoor(corners: WorldPoint[], d: ScanDoor): SnappedDoor | null {
  const n = corners.length;
  if (n < 3) return null;
  let best: { i: number; cost: number; t0: number; t1: number; len: number } | null = null;
  for (let i = 0; i < n; i++) {
    const a = corners[i]!, b = corners[(i + 1) % n]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 0.5) continue;
    const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
    const proj = (p: WorldPoint) => ({ t: (p.x - a.x) * ux + (p.y - a.y) * uy, off: Math.abs((p.x - a.x) * uy - (p.y - a.y) * ux) });
    const pa = proj(d.a), pb = proj(d.b);
    const outside = (t: number) => (t < 0 ? -t : t > len ? t - len : 0);
    const cost = pa.off + pb.off + 2 * (outside(pa.t) + outside(pb.t));
    if (!best || cost < best.cost) best = { i, cost, t0: Math.min(pa.t, pb.t), t1: Math.max(pa.t, pb.t), len };
  }
  if (!best) return null;
  const w = Math.min(MAX_DOOR_M, Math.max(MIN_DOOR_M, best.t1 - best.t0));
  const mid = Math.min(best.len - w / 2, Math.max(w / 2, (best.t0 + best.t1) / 2));
  const a = corners[best.i]!, b = corners[(best.i + 1) % n]!;
  const k = mid / best.len;
  return { wall: best.i, widthM: Math.round(w * 100) / 100, at: { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }, t0: mid - w / 2, t1: mid + w / 2 };
}

/** The room and its doorways turned to lie straight along the page. */
export function straighten(corners: WorldPoint[], doors: ScanDoor[], turn: number): { corners: WorldPoint[]; doors: ScanDoor[] } {
  if (!turn) return { corners, doors };
  const c = Math.cos(turn), s = Math.sin(turn);
  const r = (p: WorldPoint) => ({ x: p.x * c + p.y * s, y: -p.x * s + p.y * c });
  return { corners: corners.map(r), doors: doors.map((d) => ({ a: r(d.a), b: r(d.b) })) };
}

/** Everything scaled about the first corner (a tape check of one wall). */
export function scaleAll(corners: WorldPoint[], doors: ScanDoor[], k: number): { corners: WorldPoint[]; doors: ScanDoor[] } {
  const o = corners[0] ?? { x: 0, y: 0 };
  const s = (p: WorldPoint) => ({ x: o.x + (p.x - o.x) * k, y: o.y + (p.y - o.y) * k });
  return { corners: corners.map(s), doors: doors.map((d) => ({ a: s(d.a), b: s(d.b) })) };
}

/** A sensible number of people for the floor: one per 1.5 m² of the floor less a 0.5 m strip round the walls. */
export function defaultPeople(corners: WorldPoint[]): number {
  return Math.max(1, Math.round(area(offsetOutline(corners, -0.5)) / 1.5));
}

/**
 * The plan of the scanned room. The corners are the inner faces of the walls, so the walls' centre lines are drawn half
 * a wall thickness outside them; every doorway becomes a door on its wall (a door in the outer wall is a way out); the
 * people stand on the floor less 0.45 m round the walls.
 */
export function cornerPlan(o: { corners: WorldPoint[]; doors: ScanDoor[]; people: number; response: NonNullable<Plan['response']>; name?: string; phoneHeightM?: number; ceilingM?: number; squared?: boolean; calibration?: ScanInfo['calibration']; device?: string }): Plan {
  if (o.corners.length < 3) throw new Error('A room needs at least three corners.');
  const centre = offsetOutline(o.corners, SIM.wallThicknessM / 2);
  const walls: Record<string, [number, number, number, number]> = {};
  centre.forEach((a, i) => { const b = centre[(i + 1) % centre.length]!; walls[`scan-${i}`] = [a.x, a.y, b.x, b.y]; });
  const doors = o.doors.flatMap((d, k) => {
    const s = snapDoor(o.corners, d);
    if (!s) return [];
    // the same place on the centre line: the door sits on the wall's middle
    const a = centre[s.wall]!, b = centre[(s.wall + 1) % centre.length]!;
    const ia = o.corners[s.wall]!, ib = o.corners[(s.wall + 1) % o.corners.length]!;
    const innerLen = Math.hypot(ib.x - ia.x, ib.y - ia.y) || 1;
    const k2 = ((s.t0 + s.t1) / 2) / innerLen;
    return [{ id: `door-${k + 1}`, wall: `scan-${s.wall}`, at: [a.x + (b.x - a.x) * k2, a.y + (b.y - a.y) * k2] as [number, number], width: s.widthM }];
  });
  const inner = offsetOutline(o.corners, -0.45).map((p) => [p.x, p.y] as [number, number]);
  const plan = buildFromSpec(o.name ?? 'Scanned room', {
    walls,
    doors,
    areas: [{ label: 'People in the room', poly: inner, people: Math.max(1, Math.round(o.people)) }],
    response: o.response,
  });
  plan.origin = 'scan';
  plan.source = 'draw';
  plan.scanInfo = {
    method: 'Camera corner scan',
    capturedAt: Date.now(),
    sensor: 'orientation',
    measuredFace: 'inner',
    walls: o.corners.length,
    samples: o.corners.length + 2 * o.doors.length,
    ...(o.squared ? { squared: true } : {}),
    ...(o.calibration ? { calibration: o.calibration } : {}),
    ...(o.device ? { device: o.device } : {}),
    ...(o.phoneHeightM ? { note: `Phone held ${o.phoneHeightM.toFixed(2)} m above the floor` } : {}),
  };
  return o.ceilingM ? withCeiling(plan, o.ceilingM) : plan;
}


export const CEILING = { minM: 2, maxM: 12, stepM: 0.1 } as const;

/** The plan with this floor-to-ceiling height: drawn in 3-D, and used by the smoke model (a higher ceiling holds more smoke). */
export function withCeiling(plan: Plan, heightM: number): Plan {
  const h = Math.round(Math.min(CEILING.maxM, Math.max(CEILING.minM, heightM)) * 100) / 100;
  const c = plan.container ?? { buildingId: `${plan.id}-building`, buildingName: plan.name, levelId: `${plan.id}-level`, levelName: 'Ground floor', elevationM: 0 };
  return { ...plan, container: { ...c, heightM: h } };
}
