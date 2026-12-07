/**
 * EDIT-11. Walls as solid shapes: each wall is a band of its own thickness about its centre-line, and where walls meet
 * the bands are mitred, so a corner is one clean shape with no notch. A free end is cut square at the end point; the end
 * of a wall that runs into another wall (a T) is extended into it by half its thickness.
 *
 * The mitred shapes are what the plan is DRAWN with. The simulation keeps one plain band per wall (`deriveGeometry`):
 * at a corridor mouth a mitre fills a 0.1 m notch on the walkable side, and on the 0.25 m routing grid that cut the
 * modelled flow through the verification bottlenecks by about a fifth (caught by the regression lock, VV-23). The
 * movement model was validated with plain bands, so it keeps them until a validation says otherwise.
 */
import { SIM } from '../constants';
import type { Plan, WallSegment, WorldPoint, WorldPolygon } from '../types';

export const SAME = 0.02;
export const same = (a: WorldPoint, b: WorldPoint) => Math.abs(a.x - b.x) <= SAME && Math.abs(a.y - b.y) <= SAME;

export const thicknessOf = (s: Pick<WallSegment, 'thicknessM'>): number => (s.thicknessM && s.thicknessM > 0 ? s.thicknessM : SIM.wallThicknessM);

/** The thickness of the wall a door is in (the default if the wall is not found). */
export function doorWallThickness(plan: Pick<Plan, 'wallSegments'>, wallId: string): number {
  const s = (plan.wallSegments ?? []).find((w) => w.id === wallId);
  return s ? thicknessOf(s) : SIM.wallThicknessM;
}

export const unit = (from: WorldPoint, to: WorldPoint): WorldPoint => { const dx = to.x - from.x; const dy = to.y - from.y; const l = Math.hypot(dx, dy) || 1; return { x: dx / l, y: dy / l }; };

/** Where line p + t·d meets line q + k·e (null when parallel). */
function meet(p: WorldPoint, d: WorldPoint, q: WorldPoint, e: WorldPoint): WorldPoint | null {
  const den = d.x * e.y - d.y * e.x;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((q.x - p.x) * e.y - (q.y - p.y) * e.x) / den;
  return { x: p.x + t * d.x, y: p.y + t * d.y };
}

/** The two corners of a wall's band at one end P, the wall leaving P in direction d: [left of d, right of d]. */
function endCorners(P: WorldPoint, d: WorldPoint, h: number, others: { v: WorldPoint; h: number }[]): [WorldPoint, WorldPoint] {
  const nd = { x: -d.y, y: d.x };
  const butt: [WorldPoint, WorldPoint] = [{ x: P.x + nd.x * h, y: P.y + nd.y * h }, { x: P.x - nd.x * h, y: P.y - nd.y * h }];
  if (others.length === 0) return butt;
  const square: [WorldPoint, WorldPoint] = [{ x: P.x - d.x * h + nd.x * h, y: P.y - d.y * h + nd.y * h }, { x: P.x - d.x * h - nd.x * h, y: P.y - d.y * h - nd.y * h }];
  // a wall carrying straight on through P: the band simply continues
  if (others.some((o) => o.v.x * d.x + o.v.y * d.y < -0.999)) return butt;
  if (others.length > 1) return square;
  const { v, h: hv } = others[0]!;
  const left = meet({ x: P.x + nd.x * h, y: P.y + nd.y * h }, d, { x: P.x + v.y * hv, y: P.y - v.x * hv }, v);
  const right = meet({ x: P.x - nd.x * h, y: P.y - nd.y * h }, d, { x: P.x - v.y * hv, y: P.y + v.x * hv }, v);
  const limit = 4 * Math.max(h, hv);
  if (!left || !right || Math.hypot(left.x - P.x, left.y - P.y) > limit || Math.hypot(right.x - P.x, right.y - P.y) > limit) return square;
  return [left, right];
}

/** One polygon per wall, in the order of `segs`. */
export function wallPolygons(segs: WallSegment[]): WorldPolygon[] {
  const ends = segs.map((s) => [s.a, s.b] as const);
  // ENG-17: wall ends hashed on a grid as fine as the "same point" tolerance, so finding the walls that meet at an end
  // looks at the nine cells round it instead of at every wall (2,000 walls took 50 ms on every change)
  const cellOf = (v: number) => Math.floor(v / SAME);
  const buckets = new Map<string, number[]>();
  segs.forEach((o, j) => {
    for (const P of [o.a, o.b]) {
      const key = `${cellOf(P.x)},${cellOf(P.y)}`;
      const list = buckets.get(key);
      if (list) { if (list[list.length - 1] !== j) list.push(j); } else buckets.set(key, [j]);
    }
  });
  const neighbours = (k: number, P: WorldPoint) => {
    const cx = cellOf(P.x), cy = cellOf(P.y);
    const near = new Set<number>();
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const j of buckets.get(`${cx + dx},${cy + dy}`) ?? []) near.add(j);
    const out: { v: WorldPoint; h: number }[] = [];
    // in wall order, testing the start before the end, exactly as a scan of every wall would
    for (const j of [...near].sort((x, y) => x - y)) {
      if (j === k) continue;
      const o = segs[j]!;
      if (same(o.a, P)) out.push({ v: unit(o.a, o.b), h: thicknessOf(o) / 2 });
      else if (same(o.b, P)) out.push({ v: unit(o.b, o.a), h: thicknessOf(o) / 2 });
    }
    return out;
  };
  return segs.map((s, k) => {
    const h = thicknessOf(s) / 2;
    const u = unit(s.a, s.b);
    const [aL, aR] = endCorners(ends[k]![0], u, h, neighbours(k, s.a));
    const [bL, bR] = endCorners(ends[k]![1], { x: -u.x, y: -u.y }, h, neighbours(k, s.b));
    // left of u at a, then the same side at b (which is the right of -u), round to the other side
    return [aL, bR, bL, aR];
  });
}
