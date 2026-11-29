/**
 * EDIT-11. Editing walls as a set: splitting at junctions, joining straight runs back together, bending a wall into an
 * arc and changing that bend. Pure functions over the plan.
 */
import type { Plan, WallSegment, WorldPoint } from '../types';
import { closestOnSegment } from '../utils/geo';
import { splitWall } from './model';
import { same, SAME, thicknessOf, unit } from './walls';

/**
 * A wall that ends on another wall's middle makes a junction: the other wall is split there, so that both halves are
 * walls of their own (a door can go in either, either can be moved or deleted). Repeated until no end lies on a wall.
 */
export function splitAtJunctions(plan: Plan, newId: () => string): Plan {
  let p = plan;
  for (let guard = 0; guard < 500; guard++) {
    const segs = p.wallSegments ?? [];
    let hit: { id: string; at: WorldPoint } | null = null;
    for (const s of segs) {
      for (const e of [s.a, s.b]) {
        for (const o of segs) {
          if (o.id === s.id) continue;
          const c = closestOnSegment(e, o.a, o.b);
          if (c.d <= SAME && !same(e, o.a) && !same(e, o.b) && c.t > 0.02 && c.t < 0.98) { hit = { id: o.id, at: e }; break; }
        }
        if (hit) break;
      }
      if (hit) break;
    }
    if (!hit) return p;
    const next = splitWall(p, hit.id, hit.at, newId());
    if (next === p) return p;
    p = next;
  }
  return p;
}

/**
 * The reverse, after a wall is deleted: where exactly two walls are left meeting in a straight line, with the same
 * thickness and kind and no curve, they become one wall again (the doors of the second move to the first).
 */
export function joinCollinear(plan: Plan, at: WorldPoint[]): Plan {
  let p = plan;
  for (const P of at) {
    const segs = p.wallSegments ?? [];
    const meet = segs.filter((s) => same(s.a, P) || same(s.b, P));
    if (meet.length !== 2) continue;
    const [s, o] = meet as [WallSegment, WallSegment];
    if (s.curve || o.curve || thicknessOf(s) !== thicknessOf(o) || (s.kind ?? 'solid') !== (o.kind ?? 'solid')) continue;
    const far = (w: WallSegment) => (same(w.a, P) ? w.b : w.a);
    const A = far(s);
    const B = far(o);
    const u = unit(P, A);
    const v = unit(P, B);
    if (u.x * v.x + u.y * v.y > -0.9999) continue; // not in a straight line
    const merged: WallSegment = { ...s, a: A, b: B };
    p = {
      ...p,
      wallSegments: segs.filter((w) => w.id !== o.id).map((w) => (w.id === s.id ? merged : w)),
      doors: p.doors.map((d) => (d.wallId === o.id ? { ...d, wallId: s.id } : d)),
      windows: p.windows?.map((x) => (x.wallId === o.id ? { ...x, wallId: s.id } : x)),
    };
  }
  return p;
}

/**
 * EDIT-11. Bend a straight wall into an arc that bulges `sagittaM` from its chord (positive to the left of a → b), made
 * of short straight pieces (at most 0.5 m, at least six) that all carry the arc's centre and radius. Refused (the plan is
 * returned unchanged) for a wall with doors in it.
 */
export function bendWall(plan: Plan, wallId: string, sagittaM: number, newId: (k: number) => string): Plan {
  const w = (plan.wallSegments ?? []).find((s) => s.id === wallId);
  if (!w || Math.abs(sagittaM) < 0.01 || plan.doors.some((d) => d.wallId === wallId)) return plan;
  const c = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
  if (c < 0.2 || Math.abs(sagittaM) > c / 2) return plan; // at most a half circle
  const R = (c * c) / (8 * Math.abs(sagittaM)) + Math.abs(sagittaM) / 2;
  const u = unit(w.a, w.b);
  const left = { x: -u.y, y: u.x };
  const mid = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
  const sign = Math.sign(sagittaM);
  // the centre lies on the perpendicular through the chord's middle, on the side away from the bulge
  const off = R - Math.abs(sagittaM);
  const cx = mid.x - left.x * sign * off;
  const cy = mid.y - left.y * sign * off;
  const a0 = Math.atan2(w.a.y - cy, w.a.x - cx);
  let a1 = Math.atan2(w.b.y - cy, w.b.x - cx);
  // go the short way round when the bulge is small, the long way when it is more than the radius
  let sweep = a1 - a0;
  while (sweep > Math.PI) sweep -= 2 * Math.PI;
  while (sweep < -Math.PI) sweep += 2 * Math.PI;
  if (Math.abs(sagittaM) > R) sweep = sweep > 0 ? sweep - 2 * Math.PI : sweep + 2 * Math.PI;
  a1 = a0 + sweep;
  const n = Math.max(6, Math.min(64, Math.ceil((Math.abs(sweep) * R) / 0.5)));
  const curve = { id: `curve-${wallId}`, cx, cy, radiusM: R };
  const pts = Array.from({ length: n + 1 }, (_, k) => (k === 0 ? w.a : k === n ? w.b : { x: cx + R * Math.cos(a0 + (sweep * k) / n), y: cy + R * Math.sin(a0 + (sweep * k) / n) }));
  const pieces: WallSegment[] = pts.slice(0, -1).map((p, k) => ({ ...w, id: k === 0 ? w.id : newId(k), a: p, b: pts[k + 1]!, curve }));
  return { ...plan, wallSegments: (plan.wallSegments ?? []).flatMap((s) => (s.id === wallId ? pieces : [s])) };
}

/** All the pieces of the curved wall a piece belongs to, in order from one end to the other, and those two ends. */
export function curveOf(plan: Plan, pieceId: string): { ids: string[]; a: WorldPoint; b: WorldPoint; radiusM: number; sagittaM: number } | null {
  const segs = plan.wallSegments ?? [];
  const piece = segs.find((s) => s.id === pieceId);
  if (!piece?.curve) return null;
  const parts = segs.filter((s) => s.curve?.id === piece.curve!.id);
  // the ends are the points used by exactly one piece
  const count = (P: WorldPoint) => parts.filter((s) => same(s.a, P) || same(s.b, P)).length;
  const ends = parts.flatMap((s) => [s.a, s.b]).filter((P) => count(P) === 1);
  if (ends.length !== 2) return null;
  const a = ends[0]!;
  const b = ends[1]!;
  const { cx, cy, radiusM } = piece.curve;
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const c = Math.hypot(b.x - a.x, b.y - a.y);
  const toCentre = Math.hypot(cx - mid.x, cy - mid.y);
  // which side the arc bulges: the side of the chord away from the centre, unless the arc is more than a half circle
  const u = unit(a, b);
  const sideOfCentre = Math.sign(-u.y * (cx - mid.x) + u.x * (cy - mid.y)) || 1;
  const sag = radiusM - Math.sqrt(Math.max(0, radiusM * radiusM - (c * c) / 4));
  return { ids: parts.map((s) => s.id), a, b, radiusM, sagittaM: -sideOfCentre * (toCentre > 1e-9 ? sag : radiusM) };
}

/** Replace a curved wall by a new bend (or by one straight wall, for a bend of 0). */
export function rebendCurve(plan: Plan, pieceId: string, sagittaM: number, newId: (k: number) => string): Plan {
  const cv = curveOf(plan, pieceId);
  if (!cv) return plan;
  const template = (plan.wallSegments ?? []).find((s) => s.id === pieceId)!;
  const straight: WallSegment = { ...template, id: cv.ids[0]!, a: cv.a, b: cv.b, curve: undefined };
  const ids = new Set(cv.ids);
  const p: Plan = { ...plan, wallSegments: [...(plan.wallSegments ?? []).filter((s) => !ids.has(s.id)), straight] };
  return Math.abs(sagittaM) < 0.01 ? p : bendWall(p, straight.id, sagittaM, newId);
}

