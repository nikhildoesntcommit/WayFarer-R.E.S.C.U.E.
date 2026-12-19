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

/**
 * Walls that are nearly square to each other are made exactly square, keeping the first wall's direction. A room
 * measured by hand is almost always rectangular, and a degree or two of aiming error otherwise shows as a skew.
 * Only applied when every corner is within `tolDeg` of 90°.
 */
export function squareUp(p: WorldPoint[], tolDeg = 12): WorldPoint[] {
  const n = p.length;
  if (n < 4) return p;
  for (let i = 0; i < n; i++) {
    const a = p[(i - 1 + n) % n]!, b = p[i]!, c = p[(i + 1) % n]!;
    const u = Math.atan2(a.y - b.y, a.x - b.x), v = Math.atan2(c.y - b.y, c.x - b.x);
    let d = Math.abs(((u - v) * 180) / Math.PI) % 180;
    if (d > 90) d = 180 - d;
    if (Math.abs(d - 90) > tolDeg) return p;
  }
  // rotate so the first wall runs along x, snap every wall to the nearest axis, then lay the corners out again
  const ang = Math.atan2(p[1]!.y - p[0]!.y, p[1]!.x - p[0]!.x);
  const cos = Math.cos(-ang), sin = Math.sin(-ang);
  const r = p.map((q) => ({ x: (q.x - p[0]!.x) * cos - (q.y - p[0]!.y) * sin, y: (q.x - p[0]!.x) * sin + (q.y - p[0]!.y) * cos }));
  const lens = wallLengths(r);
  const out: WorldPoint[] = [{ x: 0, y: 0 }];
  for (let i = 0; i < n - 1; i++) {
    const a = r[i]!, b = r[i + 1]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const prev = out[i]!;
    if (Math.abs(dx) >= Math.abs(dy)) out.push({ x: prev.x + Math.sign(dx) * lens[i]!, y: prev.y });
    else out.push({ x: prev.x, y: prev.y + Math.sign(dy) * lens[i]! });
  }
  // the last wall closes the room: spread its mismatch over the room by fitting each axis's two sides to their mean
  const xs = [...new Set(out.map((q) => Math.round(q.x * 1000) / 1000))];
  const ys = [...new Set(out.map((q) => Math.round(q.y * 1000) / 1000))];
  if (n === 4 && xs.length <= 3 && ys.length <= 3) {
    // a rectangle: width and depth are the means of the opposite walls
    const w = (lens[0]! + lens[2]!) / 2, h = (lens[1]! + lens[3]!) / 2;
    const sx = Math.sign(out[1]!.x - out[0]!.x) || 1, sy = Math.sign(out[2]!.y - out[1]!.y) || 1;
    const rect = [{ x: 0, y: 0 }, { x: sx * w, y: 0 }, { x: sx * w, y: sy * h }, { x: 0, y: sy * h }];
    return rect.map((q) => ({ x: p[0]!.x + q.x * Math.cos(ang) - q.y * Math.sin(ang), y: p[0]!.y + q.x * Math.sin(ang) + q.y * Math.cos(ang) }));
  }
  return p;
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
export function cornerPlan(o: { corners: WorldPoint[]; doors: ScanDoor[]; people: number; response: NonNullable<Plan['response']>; name?: string; heightM?: number; squared?: boolean; calibration?: ScanInfo['calibration']; device?: string }): Plan {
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
    ...(o.heightM ? { note: `Phone held ${o.heightM.toFixed(2)} m above the floor` } : {}),
  };
  return plan;
}
