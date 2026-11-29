/**
 * EDIT-21. The plan as words and lists: what the outline editor shows, and the edits it makes by numbers instead of by
 * pointing. Everything a screen-reader or keyboard user needs to build a plan and run it, with no canvas.
 */
import { labelSpaces } from '../engine/spaces';
import { rasterize } from '../engine/grid';
import { SIM } from '../constants';
import type { Door, Plan, WallSegment, WorldPoint, WorldPolygon } from '../types';
import { splitAtJunctions } from './junctions';
import { addWalls, rectangleWalls, roomAt } from './model';
import { roomInfoAt } from './rooms';
import { placeDoor, rebuildPlan, uid } from './tools';

const f1 = (v: number) => v.toFixed(1);
const len = (w: WallSegment) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);

export interface OutlineRoom { key: string; name: string; at: WorldPoint; polygon: WorldPolygon; areaM2: number; doors: number }

const roomsCache = new WeakMap<Plan, OutlineRoom[]>();

/** Every room of the building (closed floor between walls, doors shut), named where it has a name. */
export function outlineRooms(plan: Plan): OutlineRoom[] {
  const hit = roomsCache.get(plan);
  if (hit) return hit;
  const out: OutlineRoom[] = [];
  if (plan.buildingPerimeterWorld.length >= 3) {
    try {
      const g = rasterize({ ...plan, doors: [], metresPerCell: Math.max(plan.metresPerCell, SIM.defaultMetresPerCell) });
      const { spaceOf, count } = labelSpaces(g);
      // a cell near the middle of each room: the walkable cell closest to the mean of its cells
      const sx = new Float64Array(count);
      const sy = new Float64Array(count);
      const n = new Float64Array(count);
      for (let i = 0; i < spaceOf.length; i++) { const s = spaceOf[i]!; if (s < 0) continue; sx[s]! += i % g.cols; sy[s]! += Math.floor(i / g.cols); n[s]! += 1; }
      for (let s = 0; s < count; s++) {
        if (n[s]! * g.metresPerCell * g.metresPerCell < 1) continue; // slivers
        const mx = sx[s]! / n[s]!;
        const my = sy[s]! / n[s]!;
        let best = -1;
        let bd = Infinity;
        for (let i = 0; i < spaceOf.length; i++) if (spaceOf[i] === s) { const d = (i % g.cols - mx) ** 2 + (Math.floor(i / g.cols) - my) ** 2; if (d < bd) { bd = d; best = i; } }
        const at = { x: g.originX + ((best % g.cols) + 0.5) * g.metresPerCell, y: g.originY + (Math.floor(best / g.cols) + 0.5) * g.metresPerCell };
        const r = roomAt(plan, at);
        if (!r) continue;
        const info = roomInfoAt(plan, at)?.info;
        const doors = plan.doors.filter((d) => r.polygon.some((p, k) => { const q = r.polygon[(k + 1) % r.polygon.length]!; const m = { x: (d.startWorld.x + d.endWorld.x) / 2, y: (d.startWorld.y + d.endWorld.y) / 2 }; return segDist(m, p, q) < 0.6; })).length;
        out.push({ key: `room-${out.length + 1}`, name: info?.label || `Room ${out.length + 1}`, at, polygon: r.polygon, areaM2: r.areaM2, doors });
      }
    } catch { /* not a closed building yet */ }
  }
  roomsCache.set(plan, out);
  return out;
}

function segDist(p: WorldPoint, a: WorldPoint, b: WorldPoint): number {
  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const L2 = ux * ux + uy * uy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * ux + (p.y - a.y) * uy) / L2));
  return Math.hypot(a.x + ux * t - p.x, a.y + uy * t - p.y);
}

/** Which side of the building a wall is on, as a compass word (north is up the plan unless the plan says otherwise). */
export function sideOf(plan: Plan, w: WallSegment): string {
  const pts = plan.buildingPerimeterWorld.length ? plan.buildingPerimeterWorld : (plan.wallSegments ?? []).flatMap((s) => [s.a, s.b]);
  if (!pts.length) return '';
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  const mx = (w.a.x + w.b.x) / 2 - cx;
  const my = (w.a.y + w.b.y) / 2 - cy;
  const rot = ((plan.northDeg ?? 0) * Math.PI) / 180;
  const ang = (Math.atan2(my, mx) - rot) * (180 / Math.PI);
  const a = ((ang % 360) + 360) % 360;
  const names = ['east', 'north-east', 'north', 'north-west', 'west', 'south-west', 'south', 'south-east'];
  return names[Math.round(a / 45) % 8]!;
}

/** "Wall 3, east side, 8.0 m, from (10.0, 0.0) to (10.0, 8.0)" */
export function wallText(plan: Plan, w: WallSegment, index: number): string {
  const side = sideOf(plan, w);
  return `Wall ${index + 1}${side ? `, ${side} side` : ''}, ${f1(len(w))} m, from (${f1(w.a.x)}, ${f1(w.a.y)}) to (${f1(w.b.x)}, ${f1(w.b.y)})`;
}

export function doorText(plan: Plan, d: Door, index: number): string {
  const wi = (plan.wallSegments ?? []).findIndex((w) => w.id === d.wallId);
  const w = (plan.wallSegments ?? [])[wi];
  const along = w ? Math.hypot((d.startWorld.x + d.endWorld.x) / 2 - w.a.x, (d.startWorld.y + d.endWorld.y) / 2 - w.a.y) : 0;
  return `${d.isExit ? 'Exit' : 'Door'} ${index + 1}, ${d.widthM.toFixed(2)} m wide${w ? `, in wall ${wi + 1}, ${f1(along)} m from its start` : ''}${d.isExit ? ', leads outside' : ''}`;
}

/** A rectangular room by its lower-left corner and size, joined to the walls already there. */
export function addRoomByNumbers(plan: Plan, x: number, y: number, widthM: number, depthM: number): Plan | string {
  if (!(widthM >= 0.5 && depthM >= 0.5)) return 'A room needs a width and depth of at least 0.5 m.';
  if (widthM > 1000 || depthM > 1000) return 'A room can be at most 1000 m on a side.';
  const a = { x, y };
  const b = { x: x + widthM, y: y + depthM };
  return rebuildPlan(splitAtJunctions(addWalls(plan, rectangleWalls(a, b, () => uid('wall'))), () => uid('wall')));
}

/** A door in a wall, its middle this far from the wall's start. */
export function addDoorByNumbers(plan: Plan, wallId: string, fromStartM: number, widthM: number): Plan | string {
  const w = (plan.wallSegments ?? []).find((s) => s.id === wallId);
  if (!w) return 'Choose a wall.';
  const L = len(w);
  if (!(widthM >= 0.5)) return 'A door needs to be at least 0.5 m wide.';
  if (widthM > L) return `The wall is only ${f1(L)} m long.`;
  const c = Math.min(L - widthM / 2, Math.max(widthM / 2, fromStartM));
  const at = { x: w.a.x + ((w.b.x - w.a.x) * c) / L, y: w.a.y + ((w.b.y - w.a.y) * c) / L };
  const d = placeDoor(plan, w.id, at, widthM);
  if (!d) return 'A door does not fit there.';
  return rebuildPlan({ ...plan, doors: [...plan.doors, d] });
}
