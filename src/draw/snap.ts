/**
 * Where the pointer lands while drawing (EDIT-13). In order of priority: a wall corner; the crossing of two walls; the
 * middle of a wall; from the start of a wall being drawn, a direction perpendicular or parallel to a wall nearby, or a
 * round angle, with its length snapped to the grid or to the length of another wall; a point on a wall; the extension
 * of a wall beyond its end; a line traced from the picture under the plan; alignment with another corner; the grid.
 * Every kind can be switched off, and all of them at once (the editor does that while Alt is held).
 * Tolerances are in screen pixels so snapping feels the same at any zoom.
 */
import type { Plan, WorldPoint } from '../types';
import { datan2, dcos, dsin, hyp } from '../utils/dmath';
import { closestOnSegment, dist } from '../utils/geo';

export type SnapKind = 'vertex' | 'intersection' | 'midpoint' | 'perpendicular' | 'parallel' | 'wall' | 'extension' | 'picture' | 'angle' | 'align' | 'grid' | 'none';

/** The kinds a user can switch on and off in the snap menu. */
export type SnapToggle = 'corners' | 'intersections' | 'midpoints' | 'walls' | 'perpendicular' | 'parallel' | 'angles' | 'lengths' | 'extensions' | 'picture' | 'alignment' | 'grid';
export const SNAP_TOGGLES: { id: SnapToggle; label: string }[] = [
  { id: 'corners', label: 'Corners' }, { id: 'intersections', label: 'Crossings' }, { id: 'midpoints', label: 'Middles' },
  { id: 'walls', label: 'On a wall' }, { id: 'perpendicular', label: 'Perpendicular' }, { id: 'parallel', label: 'Parallel' },
  { id: 'angles', label: 'Round angles' }, { id: 'lengths', label: 'Equal lengths' }, { id: 'extensions', label: 'Extensions' },
  { id: 'picture', label: 'Picture lines' }, { id: 'alignment', label: 'Alignment' }, { id: 'grid', label: 'Grid' },
];

/** Every snap switched off (held Alt in the editor). */
export const ALL_SNAPS_OFF = Object.fromEntries(SNAP_TOGGLES.map((t) => [t.id, true])) as Record<SnapToggle, boolean>;

export interface SnapOptions {
  /** screen pixels per metre */
  scale: number;
  /** start of the wall being drawn: enables direction and length snapping */
  from?: WorldPoint | null;
  /** grid step in metres, 0 = off */
  grid: number;
  /** round angles (kept for callers that switch only this) */
  angle: boolean;
  ignore?: Set<string>;
  ignorePoint?: WorldPoint | null;
  /** switched-off kinds (absent = on) */
  off?: Partial<Record<SnapToggle, boolean>>;
  /** straight lines found in the traced picture, in plan metres */
  pictureLines?: [WorldPoint, WorldPoint][];
}

export interface SnapResult {
  p: WorldPoint;
  kind: SnapKind;
  /** helper lines to draw */
  guides: [WorldPoint, WorldPoint][];
  /** angle of the wall being drawn, degrees, when `from` is given */
  angleDeg?: number;
  /** the length was snapped to that of another wall */
  equalLength?: number;
}

export const ANGLE_STEP_DEG = 15;
const ANGLE_TOL_DEG = 5;
const SAME_M = 0.02;
const same = (a: WorldPoint, b: WorldPoint): boolean => Math.abs(a.x - b.x) <= SAME_M && Math.abs(a.y - b.y) <= SAME_M;
const angleOf = (a: WorldPoint, b: WorldPoint): number => (datan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;

/** Where two segments cross (not at an end of either), or null. */
export function crossing(a: WorldPoint, b: WorldPoint, c: WorldPoint, d: WorldPoint): WorldPoint | null {
  const r = { x: b.x - a.x, y: b.y - a.y };
  const s = { x: d.x - c.x, y: d.y - c.y };
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den;
  const u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / den;
  if (t <= 1e-6 || t >= 1 - 1e-6 || u <= 1e-6 || u >= 1 - 1e-6) return null;
  return { x: a.x + t * r.x, y: a.y + t * r.y };
}

export function snapPoint(plan: Plan | null, raw: WorldPoint, o: SnapOptions): SnapResult {
  const on = (k: SnapToggle) => !o.off?.[k];
  const px = (n: number) => n / Math.max(1e-6, o.scale);
  const segs = (plan?.wallSegments ?? []).filter((s) => !o.ignore?.has(s.id));
  const guides: [WorldPoint, WorldPoint][] = [];
  const skip = (p: WorldPoint) => !!o.ignorePoint && same(p, o.ignorePoint);
  const result = (p: WorldPoint, kind: SnapKind, extra: Partial<SnapResult> = {}): SnapResult => ({ p, kind, guides, angleDeg: o.from ? angleOf(o.from, p) : undefined, ...extra });

  // 1. corners
  let best: WorldPoint | null = null;
  let bd = Math.max(0.15, px(12));
  if (on('corners')) for (const s of segs) for (const e of [s.a, s.b]) { if (skip(e)) continue; const d = dist(e, raw); if (d < bd) { bd = d; best = e; } }
  if (best) return result({ ...best }, 'vertex');

  // 2. crossings of two walls
  bd = Math.max(0.15, px(10));
  if (on('intersections')) for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const x = crossing(segs[i]!.a, segs[i]!.b, segs[j]!.a, segs[j]!.b);
    if (x) { const d = dist(x, raw); if (d < bd) { bd = d; best = x; } }
  }
  if (best) return result(best, 'intersection');

  // 3. middle of a wall
  bd = Math.max(0.12, px(9));
  if (on('midpoints')) for (const s of segs) { const m = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 }; const d = dist(m, raw); if (d < bd) { bd = d; best = m; } }
  if (best) return result(best, 'midpoint');

  // 4. from the start of a wall being drawn: a direction (perpendicular or parallel to a nearby wall, or a round angle), then a length
  let p = { ...raw };
  let kind: SnapKind = 'none';
  let equalLength: number | undefined;
  let chosenDeg: number | undefined;
  if (o.from) {
    const f = o.from;
    const dx = raw.x - f.x;
    const dy = raw.y - f.y;
    const len = hyp(dx, dy);
    const ang = (datan2(dy, dx) * 180) / Math.PI;
    let dir: number | null = null;
    if (len > 1e-6) {
      // walls within a few metres of the start, nearest first
      const near = segs.map((s) => ({ s, d: closestOnSegment(f, s.a, s.b).d })).filter((x) => x.d < 6).sort((a, b) => a.d - b.d);
      const diff = (a: number, b: number) => { let d = (((a - b) % 180) + 180) % 180; if (d > 90) d = 180 - d; return d; };
      for (const { s } of near) {
        const wa = angleOf(s.a, s.b);
        // walls along the axes are served by round angles; these two are for walls at any other angle
        if (diff(wa, 0) < 0.5 || diff(wa, 90) < 0.5) continue;
        if (on('perpendicular') && diff(ang, wa + 90) < 3) { dir = wa + 90; kind = 'perpendicular'; guides.push([s.a, s.b]); break; }
        if (on('parallel') && diff(ang, wa) < 3) { dir = wa; kind = 'parallel'; guides.push([s.a, s.b]); break; }
      }
      if (dir === null && on('angles') && o.angle) {
        const snapped = Math.round(ang / ANGLE_STEP_DEG) * ANGLE_STEP_DEG;
        if (Math.abs(snapped - ang) <= ANGLE_TOL_DEG) { dir = snapped; kind = 'angle'; }
      }
      if (dir !== null) {
        // keep to the half-line on the pointer's side
        let a = (dir * Math.PI) / 180;
        if (dx * dcos(a) + dy * dsin(a) < 0) { dir += 180; a += Math.PI; }
        const along = dx * dcos(a) + dy * dsin(a);
        let l = o.grid > 0 && on('grid') ? Math.max(o.grid, Math.round(along / o.grid) * o.grid) : along;
        // equal lengths: the length of another wall, when the pointer is that close to it
        if (on('lengths')) {
          let bl = px(8);
          for (const s of segs) { const sl = dist(s.a, s.b); if (Math.abs(sl - along) < bl) { bl = Math.abs(sl - along); l = sl; equalLength = sl; } }
        }
        p = { x: f.x + dcos(a) * l, y: f.y + dsin(a) * l };
        chosenDeg = ((((dir + 180) % 360) + 360) % 360) - 180;
        const r = ((Math.round(dir) % 360) + 360) % 360;
        if (Math.abs(dir - Math.round(dir)) < 1e-9 && r % 180 === 0) p.y = f.y; // exact zeros for walls along the axes
        if (Math.abs(dir - Math.round(dir)) < 1e-9 && (r - 90) % 180 === 0) p.x = f.x;
      }
    }
  }

  // 5. a point on a wall (so a partition ends exactly on the wall it meets)
  bd = Math.max(0.12, px(9));
  let onWall: WorldPoint | null = null;
  if (on('walls')) for (const s of segs) { const c = closestOnSegment(kind === 'none' ? raw : p, s.a, s.b); if (c.d < bd && c.t > 0.001 && c.t < 0.999) { bd = c.d; onWall = c.point; } }
  if (onWall) return result(onWall, 'wall');
  if (kind !== 'none') {
    guides.push([o.from!, p]);
    return { p, kind, guides, angleDeg: chosenDeg ?? angleOf(o.from!, p), equalLength };
  }

  // 6. the extension of a wall beyond either end, and lines traced from the picture
  const onLine = (a: WorldPoint, b: WorldPoint, beyond: boolean): { q: WorldPoint; d: number } | null => {
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const L2 = vx * vx + vy * vy;
    if (L2 < 1e-12) return null;
    const t = ((raw.x - a.x) * vx + (raw.y - a.y) * vy) / L2;
    if (beyond && t > -1e-6 && t < 1 + 1e-6) return null;
    if (!beyond && (t < 0 || t > 1)) return null;
    const q = { x: a.x + t * vx, y: a.y + t * vy };
    return { q, d: dist(q, raw) };
  };
  bd = Math.max(0.08, px(7));
  let ext: { q: WorldPoint; from: WorldPoint } | null = null;
  if (on('extensions')) for (const s of segs) {
    const h = onLine(s.a, s.b, true);
    if (h && h.d < bd && dist(h.q, s.a) < 30) { bd = h.d; ext = { q: h.q, from: dist(h.q, s.a) < dist(h.q, s.b) ? s.a : s.b }; }
  }
  if (ext) { guides.push([ext.from, ext.q]); return result(ext.q, 'extension'); }
  bd = Math.max(0.08, px(7));
  let pic: { q: WorldPoint; line: [WorldPoint, WorldPoint] } | null = null;
  if (on('picture')) for (const line of o.pictureLines ?? []) { const h = onLine(line[0], line[1], false); if (h && h.d < bd) { bd = h.d; pic = { q: h.q, line }; } }
  if (pic) { guides.push(pic.line); return result(pic.q, 'picture'); }

  // 7. alignment with another corner (same x or same y), then the grid
  const tol = Math.max(0.1, px(8));
  let ax: WorldPoint | null = null;
  let ay: WorldPoint | null = null;
  let dxBest = tol;
  let dyBest = tol;
  const corners: WorldPoint[] = segs.flatMap((s) => [s.a, s.b]);
  if (o.from) corners.push(o.from);
  if (on('alignment')) for (const c of corners) {
    if (skip(c)) continue;
    if (Math.abs(c.x - raw.x) < dxBest) { dxBest = Math.abs(c.x - raw.x); ax = c; }
    if (Math.abs(c.y - raw.y) < dyBest) { dyBest = Math.abs(c.y - raw.y); ay = c; }
  }
  const gridOn = o.grid > 0 && on('grid');
  const g = (v: number) => (gridOn ? Math.round(v / o.grid) * o.grid : v);
  p = { x: ax ? ax.x : g(raw.x), y: ay ? ay.y : g(raw.y) };
  if (ax) guides.push([ax, p]);
  if (ay) guides.push([ay, p]);
  return result(p, ax || ay ? 'align' : gridOn ? 'grid' : 'none');
}
