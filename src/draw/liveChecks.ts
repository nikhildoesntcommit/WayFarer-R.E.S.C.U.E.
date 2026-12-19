/**
 * EDIT-22. Checks that run while a plan is drawn, each pointing to the place it is about and, where one is obvious,
 * offering a one-tap fix. They are advice about the drawing, separate from the validation bar (which says whether the
 * plan can be simulated) and from the findings (which are about the evacuation).
 *
 *  - gap: two free wall ends close together: an outline that was meant to close and does not;
 *  - overlap: two walls lying on top of each other along part of their length;
 *  - door-nowhere: a door with the same floor on both sides (in a wall that separates nothing);
 *  - no-door: a room with floor in it and no door in or out;
 *  - dead-end: floor more than 15 m (ASSUMED rule of thumb; the code in force has the figure) from where a second way out
 *    could be chosen, measured as the walk to a room's only door.
 */
import { buildSimContext } from '../engine/context';
import { fastMarchingFlat } from '../engine/fmm';
import type { Plan, WallSegment, WorldPoint } from '../types';
import { closestOnSegment } from '../utils/geo';
import { buildSpaceGraph } from '../analysis/spaces';
import { addWalls } from './model';
import { nearestSegment, placeDoor, rebuildPlan, uid } from './tools';

/** Remove doors and whatever refers to them. */
function dropDoorsWhere(p: Plan, ids: string[]): Plan {
  const gone = new Set(ids);
  return {
    ...p,
    doors: p.doors.filter((d) => !gone.has(d.id)),
    hazards: p.hazards.filter((h) => !(h.doorId && gone.has(h.doorId))),
    clusterExitAssignment: Object.fromEntries(Object.entries(p.clusterExitAssignment ?? {}).filter(([, e]) => !gone.has(e))),
  };
}

export type CheckKind = 'gap' | 'overlap' | 'door-nowhere' | 'no-door' | 'dead-end';

export interface DrawingIssue {
  id: string;
  kind: CheckKind;
  text: string;
  /** where to look */
  at: WorldPoint;
  /** a one-tap fix, when there is an obvious one */
  fix?: { label: string; apply: (p: Plan) => Plan };
}

export const DEAD_END_M = 15; // ASSUMED rule of thumb: many codes limit dead ends to 6 to 20 m
const GAP_M = 1.5;
const SAME = 0.02;
const same = (a: WorldPoint, b: WorldPoint) => Math.abs(a.x - b.x) <= SAME && Math.abs(a.y - b.y) <= SAME;
const mid = (a: WorldPoint, b: WorldPoint): WorldPoint => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Wall ends no other wall shares, and that do not lie on another wall (a T). */
function freeEnds(segs: WallSegment[]): WorldPoint[] {
  const ends = segs.flatMap((s) => [s.a, s.b]);
  return ends.filter((e) => ends.filter((f) => same(e, f)).length === 1 && !segs.some((s) => !same(s.a, e) && !same(s.b, e) && closestOnSegment(e, s.a, s.b).d <= SAME));
}

export function gapIssues(plan: Plan): DrawingIssue[] {
  const free = freeEnds(plan.wallSegments ?? []);
  const out: DrawingIssue[] = [];
  const used = new Set<number>();
  for (let i = 0; i < free.length; i++) {
    if (used.has(i)) continue;
    let best = -1;
    let bd = GAP_M;
    for (let j = i + 1; j < free.length; j++) {
      if (used.has(j)) continue;
      const d = Math.hypot(free[i]!.x - free[j]!.x, free[i]!.y - free[j]!.y);
      if (d > SAME && d < bd) { bd = d; best = j; }
    }
    if (best < 0) continue;
    used.add(i); used.add(best);
    const a = free[i]!;
    const b = free[best]!;
    out.push({
      id: `gap-${i}`, kind: 'gap', at: mid(a, b), text: `A gap of ${bd.toFixed(2)} m between two wall ends: the outline does not close here.`,
      fix: { label: 'Close the gap', apply: (p) => rebuildPlan(addWalls(p, [{ id: uid('wall'), a, b }])) },
    });
  }
  return out;
}

export function overlapIssues(plan: Plan): DrawingIssue[] {
  const segs = plan.wallSegments ?? [];
  const out: DrawingIssue[] = [];
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const s = segs[i]!;
    const o = segs[j]!;
    const ux = s.b.x - s.a.x;
    const uy = s.b.y - s.a.y;
    const L = Math.hypot(ux, uy);
    if (L < 1e-9) continue;
    // o lies on s's line?
    const off = (p: WorldPoint) => Math.abs(((p.x - s.a.x) * uy - (p.y - s.a.y) * ux) / L);
    if (off(o.a) > SAME || off(o.b) > SAME) continue;
    const t = (p: WorldPoint) => ((p.x - s.a.x) * ux + (p.y - s.a.y) * uy) / (L * L);
    const lo = Math.max(0, Math.min(t(o.a), t(o.b)));
    const hi = Math.min(1, Math.max(t(o.a), t(o.b)));
    if ((hi - lo) * L <= 0.05) continue;
    const c = { x: s.a.x + ux * (lo + hi) / 2, y: s.a.y + uy * (lo + hi) / 2 };
    const lenO = Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y);
    // the fix keeps the longer wall and removes the other if it lies wholly along it
    const inside = t(o.a) >= -1e-6 && t(o.a) <= 1 + 1e-6 && t(o.b) >= -1e-6 && t(o.b) <= 1 + 1e-6;
    out.push({
      id: `overlap-${s.id}-${o.id}`, kind: 'overlap', at: c, text: `Two walls lie on top of each other for ${((hi - lo) * L).toFixed(2)} m.`,
      fix: inside || lenO <= L ? { label: 'Remove the doubled wall', apply: (p) => rebuildPlan({ ...p, wallSegments: (p.wallSegments ?? []).filter((w) => w.id !== o.id), doors: p.doors.map((d) => (d.wallId === o.id ? { ...d, wallId: s.id } : d)) }) } : undefined,
    });
  }
  return out;
}

/** Room-level checks, from the same rooms and openings the analysis uses. */
export function roomIssues(plan: Plan): DrawingIssue[] {
  if (plan.buildingPerimeterWorld.length < 3 || (plan.wallSegments ?? []).length < 3) return [];
  let ctx;
  try { ctx = buildSimContext(plan); } catch { return []; }
  const g = buildSpaceGraph(ctx);
  const out: DrawingIssue[] = [];
  for (const o of g.openings) {
    if (!o.isExit && o.a === o.b) {
      out.push({ id: `nowhere-${o.doorId}`, kind: 'door-nowhere', at: o.mid, text: 'This door has the same floor on both sides: it leads nowhere.', fix: { label: 'Remove the door', apply: (p) => rebuildPlan(dropDoorsWhere(p, [o.doorId])) } });
    }
  }
  const grid = ctx.grid;
  // a strip one cell thick is the inside of a wall that does not line up with the grid, not a room
  const solid = new Set<number>();
  for (let r = 1; r < grid.rows - 1; r++) for (let c = 1; c < grid.cols - 1; c++) {
    const i = r * grid.cols + c, k = g.spaceOf[i]!;
    if (k >= 0 && g.spaceOf[i - 1] === k && g.spaceOf[i + 1] === k && g.spaceOf[i - grid.cols] === k && g.spaceOf[i + grid.cols] === k) solid.add(k);
  }
  for (const s of g.spaces) {
    if (s.areaM2 < 2 || !solid.has(s.index)) continue; // a sliver beside a door frame
    const name = /^Space \d+$/.test(s.label) ? 'A room' : s.label;
    const doors = g.openings.filter((o) => o.a === s.index || o.b === s.index);
    if (doors.length === 0) {
      out.push({
        id: `nodoor-${s.index}`, kind: 'no-door', at: s.centroid, text: `${name} (${s.areaM2.toFixed(0)} m²) has no door: nobody can get in or out.`,
        fix: {
          label: 'Add a door',
          apply: (p) => {
            const near = nearestSegment(p, s.centroid, 50);
            const d = near ? placeDoor(p, near.segment.id, near.point, 0.9) : null;
            return d ? rebuildPlan({ ...p, doors: [...p.doors, d] }) : p;
          },
        },
      });
    } else if (doors.length === 1 && !doors[0]!.isExit) {
      // one way out of this room: how far is its far corner from that door?
      const o = doors[0]!;
      const cells: number[] = [];
      const ox = Math.floor((o.mid.x - grid.originX) / grid.metresPerCell);
      const oy = Math.floor((o.mid.y - grid.originY) / grid.metresPerCell);
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const r = oy + dy; const c = ox + dx;
        if (r >= 0 && c >= 0 && r < grid.rows && c < grid.cols && grid.walk[r * grid.cols + c]) cells.push(r * grid.cols + c);
      }
      if (!cells.length) continue;
      const T = fastMarchingFlat(grid.walk, grid.rows, grid.cols, cells, 1, grid.metresPerCell, grid.links, undefined, { diag: grid.diag });
      let far = 0;
      let farAt = s.centroid;
      const spaceOf = g.spaceOf;
      for (let i = 0; i < T.length; i++) if (spaceOf[i] === s.index && Number.isFinite(T[i]!) && T[i]! > far) { far = T[i]!; farAt = { x: grid.originX + ((i % grid.cols) + 0.5) * grid.metresPerCell, y: grid.originY + (Math.floor(i / grid.cols) + 0.5) * grid.metresPerCell }; }
      if (far > DEAD_END_M) out.push({ id: `deadend-${s.index}`, kind: 'dead-end', at: farAt, text: `${name}: one way out, ${far.toFixed(0)} m from its far end (more than ${DEAD_END_M} m, a common code limit on dead ends; your code has the figure).` });
    }
  }
  return out;
}

export function drawingIssues(plan: Plan): DrawingIssue[] {
  return [...gapIssues(plan), ...overlapIssues(plan), ...roomIssues(plan)];
}

/**
 * ENG-17: the fix of the issue with this id, applied to the plan as it is now. The checks run in a worker and send
 * their issues as data; the fix is found again here, on the page, when it is tapped. A plan that no longer has the
 * issue is returned unchanged.
 */
export function applyIssueFix(plan: Plan, id: string): Plan {
  const find = id.startsWith('gap-') ? gapIssues : id.startsWith('overlap-') ? overlapIssues : roomIssues;
  const issue = find(plan).find((i) => i.id === id);
  return issue?.fix ? issue.fix.apply(plan) : plan;
}
