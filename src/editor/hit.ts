/** Picking things on the plan, and removing them: shared by the Select, Erase and placement tools. Pure functions. */
import { deleteWall, removeObstacle } from '../draw/model';
import { rebuildPlan } from '../draw/tools';
import { joinCollinear } from '../draw/junctions';
import { clearRoomInfo } from '../draw/rooms';
import { isRoomId, roomPoint } from './rooms';
import type { Plan, WorldPoint } from '../types';
import { closestOnSegment, dist, pointInPolygon } from '../utils/geo';

export type Hit = { type: 'door' | 'window' | 'note' | 'wall' | 'zone' | 'hazard' | 'hotspot' | 'obstacle' | 'slow'; id: string } | null;

/** Remove doors and everything that refers to them (exit assignments, blocked-exit hazards). */
export function dropDoorRefs(p: Plan, doorIds: string[]): Plan {
  const ids = new Set(doorIds);
  const assign = Object.fromEntries(Object.entries(p.clusterExitAssignment ?? {}).filter(([, e]) => !ids.has(e)));
  return { ...p, doors: p.doors.filter((d) => !ids.has(d.id)), hazards: p.hazards.filter((h) => !(h.doorId && ids.has(h.doorId))), clusterExitAssignment: assign };
}

/**
 * The thing under the pointer. Doors, fires and hotspots win over walls when close; areas, furniture and zones are hit
 * when the point is inside them. `building` includes walls, furniture and slow zones; `people` includes areas and hotspots.
 */
export function hitTest(plan: Plan, w: WorldPoint, tol: number, building: boolean, people = true): Hit {
  let best: { d: number; hit: Hit } = { d: Infinity, hit: null };
  const consider = (d: number, hit: Hit) => { if (d < best.d) best = { d, hit }; };
  for (const d of plan.doors) {
    const dd = closestOnSegment(w, d.startWorld, d.endWorld).d;
    if (dd <= tol) consider(dd * 0.5, { type: 'door', id: d.id });
  }
  if (building) for (const n of plan.annotations ?? []) {
    const dd = n.b ? closestOnSegment(w, n.a, n.b).d : dist(n.a, w) * (n.kind === 'title' ? 0.5 : 1);
    if (dd <= Math.max(tol, n.kind === 'text' ? 0.6 : 0)) consider(dd * 0.55, { type: 'note', id: n.id });
  }
  if (building) for (const win of plan.windows ?? []) {
    const dd = closestOnSegment(w, win.startWorld, win.endWorld).d;
    if (dd <= tol) consider(dd * 0.6, { type: 'window', id: win.id });
  }
  for (const h of plan.hazards) {
    if (h.kind === 'fire_origin' && h.polygonWorld?.[0]) {
      const dd = dist(h.polygonWorld[0], w);
      if (dd <= tol * 1.6) consider(dd * 0.5, { type: 'hazard', id: h.id });
    }
  }
  if (people) {
    for (const hs of plan.hotspots ?? []) {
      const dd = dist(hs.at, w);
      if (dd <= Math.max(tol * 1.6, hs.radiusM * 0.5)) consider(dd * 0.4, { type: 'hotspot', id: hs.id });
    }
  }
  if (building) {
    for (const s of plan.wallSegments ?? []) {
      const dd = closestOnSegment(w, s.a, s.b).d;
      if (dd <= tol) consider(dd, { type: 'wall', id: s.id });
    }
  }
  if (best.hit) return best.hit;
  if (building) {
    for (let k = plan.obstaclesWorld.length - 1; k >= 0; k--) if (pointInPolygon(w, plan.obstaclesWorld[k]!)) return { type: 'obstacle', id: `obstacle-${k}` };
    for (const z of plan.zones ?? []) if (pointInPolygon(w, z.polygonWorld)) return { type: 'slow', id: z.id };
  }
  for (const h of plan.hazards) if (h.kind === 'no_go_zone' && h.polygonWorld && pointInPolygon(w, h.polygonWorld)) return { type: 'hazard', id: h.id };
  if (people) for (const c of plan.clusters) if (pointInPolygon(w, c.polygonWorld)) return { type: 'zone', id: c.id };
  return null;
}

/** The plan without the object that has this id (a wall, door, furniture, slow zone, hazard, area or hotspot). */
export function withoutObject(p: Plan, id: string): Plan {
  if (id.startsWith('obstacle-')) return removeObstacle(p, Number(id.slice(9)));
  if (isRoomId(id)) return clearRoomInfo(p, roomPoint(id));
  if ((p.annotations ?? []).some((x) => x.id === id)) return { ...p, annotations: (p.annotations ?? []).filter((x) => x.id !== id) };
  if ((p.windows ?? []).some((x) => x.id === id)) return { ...p, windows: (p.windows ?? []).filter((x) => x.id !== id) };
  const w = (p.wallSegments ?? []).find((s) => s.id === id);
  // a wall that went: the two walls it divided, if they are in a straight line, become one again (EDIT-11)
  if (w) return rebuildPlan(joinCollinear(deleteWall(p, id), [w.a, w.b]));
  if (p.doors.some((d) => d.id === id)) return rebuildPlan(dropDoorRefs(p, [id]));
  if ((p.zones ?? []).some((z) => z.id === id)) return { ...p, zones: (p.zones ?? []).filter((z) => z.id !== id) };
  if (p.hazards.some((h) => h.id === id)) return { ...p, hazards: p.hazards.filter((h) => h.id !== id) };
  if ((p.assemblyAreas ?? []).some((a) => a.id === id)) return { ...p, assemblyAreas: (p.assemblyAreas ?? []).filter((a) => a.id !== id) };
  return {
    ...p,
    clusters: p.clusters.filter((c) => c.id !== id),
    hotspots: (p.hotspots ?? []).filter((x) => x.id !== id),
    clusterExitAssignment: Object.fromEntries(Object.entries(p.clusterExitAssignment ?? {}).filter(([k]) => k !== id)),
  };
}

/** What the object with this id is, in words, for the names of commands ("Delete wall"). */
export function objectName(p: Plan | null, id: string): string {
  if (!p) return 'item';
  if (id.startsWith('obstacle-')) return 'furniture';
  if (isRoomId(id)) return 'room name';
  if ((p.annotations ?? []).some((x) => x.id === id)) return 'note';
  if ((p.windows ?? []).some((x) => x.id === id)) return 'window';
  if ((p.wallSegments ?? []).some((s) => s.id === id)) return 'wall';
  const door = p.doors.find((d) => d.id === id);
  if (door) return door.isExit ? 'exit' : 'door';
  if ((p.zones ?? []).some((z) => z.id === id)) return 'slow floor';
  const h = p.hazards.find((x) => x.id === id);
  if (h) return h.kind === 'fire_origin' ? 'fire' : h.kind === 'blocked_exit' ? 'block' : 'hazard zone';
  if ((p.assemblyAreas ?? []).some((a) => a.id === id)) return 'assembly area';
  if ((p.hotspots ?? []).some((x) => x.id === id)) return 'hotspot';
  return 'people area';
}

