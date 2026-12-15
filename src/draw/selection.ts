/**
 * EDIT-10. Operations on a selection of any mix of objects: move, copy and paste, duplicate, delete, rotate, mirror,
 * align and distribute, box-select and select-similar. Pure functions over the plan; the editor only calls them.
 *
 * Objects are addressed by the ids the editor uses: walls, doors, slow zones, people areas, hotspots, hazards and
 * assembly areas by their own ids, furniture by `obstacle-<index>`. A door belongs to its wall: it moves, turns and
 * mirrors with the wall and is copied with it, never on its own (a door off its wall would be no door).
 */
import type { Plan, WorldPoint, WorldPolygon } from '../types';
import { boundingBox, pointInPolygon } from '../utils/geo';
import { joinCollinear } from './junctions';
import { heightsWith } from './model';

export type SelKind = 'wall' | 'door' | 'obstacle' | 'zone' | 'area' | 'hotspot' | 'hazard' | 'assembly' | 'note';
type Xf = (p: WorldPoint) => WorldPoint;

interface Indexed { kind: SelKind; pts: () => WorldPoint[] }
/** Every addressable object of a plan by id. Plans are never changed in place, so the index is kept per plan object. */
const indexes = new WeakMap<Plan, Map<string, Indexed>>();
function indexOf(plan: Plan): Map<string, Indexed> {
  let m = indexes.get(plan);
  if (m) return m;
  m = new Map();
  const put = (id: string, kind: SelKind, pts: () => WorldPoint[]) => { if (!m!.has(id)) m!.set(id, { kind, pts }); };
  // the same order of precedence as before: an id used by two kinds is the first kind's
  for (const s of plan.wallSegments ?? []) put(s.id, 'wall', () => [s.a, s.b]);
  for (const d of plan.doors) put(d.id, 'door', () => [d.startWorld, d.endWorld]);
  for (const z of plan.zones ?? []) put(z.id, 'zone', () => z.polygonWorld);
  for (const c of plan.clusters) put(c.id, 'area', () => c.polygonWorld);
  for (const h of plan.hotspots ?? []) put(h.id, 'hotspot', () => [{ x: h.at.x - h.radiusM, y: h.at.y - h.radiusM }, { x: h.at.x + h.radiusM, y: h.at.y + h.radiusM }]);
  for (const h of plan.hazards) put(h.id, 'hazard', () => h.polygonWorld ?? []);
  for (const a of plan.assemblyAreas ?? []) put(a.id, 'assembly', () => a.polygonWorld);
  for (const n of plan.annotations ?? []) put(n.id, 'note', () => (n.b ? [n.a, n.b] : [n.a]));
  indexes.set(plan, m);
  return m;
}

export function kindOf(plan: Plan, id: string): SelKind | null {
  if (id.startsWith('obstacle-')) return plan.obstaclesWorld[Number(id.slice(9))] ? 'obstacle' : null;
  return indexOf(plan).get(id)?.kind ?? null;
}

/** The points that describe an object's place (for its bounding box and for box-select). */
export function pointsOf(plan: Plan, id: string): WorldPoint[] {
  if (id.startsWith('obstacle-')) return plan.obstaclesWorld[Number(id.slice(9))] ?? [];
  return indexOf(plan).get(id)?.pts() ?? [];
}

export function boxOf(plan: Plan, ids: string[]): { minX: number; minY: number; maxX: number; maxY: number } | null {
  const pts = ids.flatMap((id) => pointsOf(plan, id));
  return pts.length ? boundingBox(pts) : null;
}

/** Everything lying wholly inside the box drawn from a to b. The building layer picks building objects, the other people and hazards. */
export function idsInBox(plan: Plan, a: WorldPoint, b: WorldPoint, layer: 'draw' | 'mark'): string[] {
  const box: WorldPolygon = [{ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) }, { x: Math.max(a.x, b.x), y: Math.min(a.y, b.y) }, { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) }, { x: Math.min(a.x, b.x), y: Math.max(a.y, b.y) }];
  const inside = (id: string) => { const pts = pointsOf(plan, id); return pts.length > 0 && pts.every((p) => pointInPolygon(p, box)); };
  const ids = layer === 'draw'
    ? [...(plan.wallSegments ?? []).map((s) => s.id), ...plan.obstaclesWorld.map((_, k) => `obstacle-${k}`), ...(plan.zones ?? []).map((z) => z.id), ...(plan.annotations ?? []).map((n) => n.id)]
    : [...plan.clusters.map((c) => c.id), ...(plan.hotspots ?? []).map((h) => h.id), ...plan.hazards.filter((h) => h.polygonWorld?.length).map((h) => h.id), ...(plan.assemblyAreas ?? []).map((x) => x.id)];
  return ids.filter(inside);
}

/** Everything of the same kind as `id` (all furniture, all walls, all people areas...). */
export function similarIds(plan: Plan, id: string): string[] {
  const k = kindOf(plan, id);
  if (!k) return [];
  switch (k) {
    case 'obstacle': return plan.obstaclesWorld.map((_, i) => `obstacle-${i}`);
    case 'wall': return (plan.wallSegments ?? []).map((s) => s.id);
    case 'door': { const exit = plan.doors.find((d) => d.id === id)!.isExit; return plan.doors.filter((d) => d.isExit === exit).map((d) => d.id); }
    case 'zone': return (plan.zones ?? []).map((z) => z.id);
    case 'area': return plan.clusters.map((c) => c.id);
    case 'hotspot': return (plan.hotspots ?? []).map((h) => h.id);
    case 'hazard': { const hk = plan.hazards.find((h) => h.id === id)!.kind; return plan.hazards.filter((h) => h.kind === hk).map((h) => h.id); }
    case 'assembly': return (plan.assemblyAreas ?? []).map((a) => a.id);
    case 'note': return (plan.annotations ?? []).map((a) => a.id);
  }
}

/** Apply a point transform to every selected object (and to the doors of selected walls). */
export function transformSelection(plan: Plan, ids: string[], f: Xf): Plan {
  const sel = new Set(ids);
  const walls = new Set((plan.wallSegments ?? []).filter((s) => sel.has(s.id)).map((s) => s.id));
  const poly = (q: WorldPolygon) => q.map(f);
  return {
    ...plan,
    wallSegments: (plan.wallSegments ?? []).map((s) => (walls.has(s.id) ? { ...s, a: f(s.a), b: f(s.b) } : s)),
    doors: plan.doors.map((d) => (walls.has(d.wallId) ? { ...d, startWorld: f(d.startWorld), endWorld: f(d.endWorld) } : d)),
    windows: plan.windows?.map((x) => (walls.has(x.wallId) ? { ...x, startWorld: f(x.startWorld), endWorld: f(x.endWorld) } : x)),
    obstaclesWorld: plan.obstaclesWorld.map((q, k) => (sel.has(`obstacle-${k}`) ? poly(q) : q)),
    zones: plan.zones?.map((z) => (sel.has(z.id) ? { ...z, polygonWorld: poly(z.polygonWorld) } : z)),
    clusters: plan.clusters.map((c) => (sel.has(c.id) ? { ...c, polygonWorld: poly(c.polygonWorld) } : c)),
    hotspots: plan.hotspots?.map((h) => (sel.has(h.id) ? { ...h, at: f(h.at) } : h)),
    hazards: plan.hazards.map((h) => (sel.has(h.id) && h.polygonWorld ? { ...h, polygonWorld: poly(h.polygonWorld) } : h)),
    assemblyAreas: plan.assemblyAreas?.map((a) => (sel.has(a.id) ? { ...a, polygonWorld: poly(a.polygonWorld) } : a)),
    annotations: plan.annotations?.map((n) => (sel.has(n.id) ? { ...n, a: f(n.a), ...(n.b ? { b: f(n.b) } : {}) } : n)),
  };
}

export const translate = (plan: Plan, ids: string[], dx: number, dy: number): Plan => transformSelection(plan, ids, (p) => ({ x: p.x + dx, y: p.y + dy }));

const centreOf = (plan: Plan, ids: string[]): WorldPoint => {
  const b = boxOf(plan, ids);
  return b ? { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 } : { x: 0, y: 0 };
};

/** Turn the selection by `deg` (anticlockwise) about the centre of its bounding box (or about `about`). Multiples of 90 are exact. */
export function rotate(plan: Plan, ids: string[], deg: number, about?: WorldPoint): Plan {
  const c = about ?? centreOf(plan, ids);
  const r = (((deg % 360) + 360) % 360);
  const exact: Record<number, [number, number]> = { 0: [1, 0], 90: [0, 1], 180: [-1, 0], 270: [0, -1] };
  const [cs, sn] = exact[r] ?? [Math.cos((r * Math.PI) / 180), Math.sin((r * Math.PI) / 180)];
  return transformSelection(plan, ids, (p) => ({ x: c.x + (p.x - c.x) * cs - (p.y - c.y) * sn, y: c.y + (p.x - c.x) * sn + (p.y - c.y) * cs }));
}

/** Mirror the selection across the vertical ('x' flips left and right) or horizontal ('y') line through its centre. */
export function mirror(plan: Plan, ids: string[], axis: 'x' | 'y', about?: WorldPoint): Plan {
  const c = about ?? centreOf(plan, ids);
  return transformSelection(plan, ids, (p) => (axis === 'x' ? { x: 2 * c.x - p.x, y: p.y } : { x: p.x, y: 2 * c.y - p.y }));
}

export type AlignEdge = 'left' | 'centre' | 'right' | 'bottom' | 'middle' | 'top';

/** Line every selected object up on the chosen edge (or centre line) of the selection's bounding box. */
export function align(plan: Plan, ids: string[], edge: AlignEdge): Plan {
  const all = boxOf(plan, ids);
  if (!all) return plan;
  let out = plan;
  for (const id of ids) {
    if (kindOf(plan, id) === 'door') continue;
    const b = boxOf(plan, [id])!;
    const dx = edge === 'left' ? all.minX - b.minX : edge === 'right' ? all.maxX - b.maxX : edge === 'centre' ? (all.minX + all.maxX) / 2 - (b.minX + b.maxX) / 2 : 0;
    const dy = edge === 'bottom' ? all.minY - b.minY : edge === 'top' ? all.maxY - b.maxY : edge === 'middle' ? (all.minY + all.maxY) / 2 - (b.minY + b.maxY) / 2 : 0;
    out = translate(out, [id], dx, dy);
  }
  return out;
}

/** Space the selected objects evenly between the first and the last, across ('x') or up ('y'), by their centres. */
export function distribute(plan: Plan, ids: string[], axis: 'x' | 'y'): Plan {
  const items = ids.filter((id) => kindOf(plan, id) !== 'door').map((id) => { const b = boxOf(plan, [id])!; return { id, c: axis === 'x' ? (b.minX + b.maxX) / 2 : (b.minY + b.maxY) / 2 }; });
  if (items.length < 3) return plan;
  items.sort((a, b) => a.c - b.c);
  const first = items[0]!.c;
  const step = (items[items.length - 1]!.c - first) / (items.length - 1);
  let out = plan;
  items.forEach((it, k) => { const d = first + k * step - it.c; out = translate(out, [it.id], axis === 'x' ? d : 0, axis === 'y' ? d : 0); });
  return out;
}

/** What Copy keeps: the selected objects (and the doors of selected walls), detached from the plan. */
export interface Fragment {
  walls: NonNullable<Plan['wallSegments']>;
  doors: Plan['doors'];
  obstacles: { poly: WorldPolygon; label: string; heightM?: number | null }[];
  zones: NonNullable<Plan['zones']>;
  areas: Plan['clusters'];
  hotspots: NonNullable<Plan['hotspots']>;
  hazards: Plan['hazards'];
  assembly: NonNullable<Plan['assemblyAreas']>;
}

export function copySelection(plan: Plan, ids: string[]): Fragment {
  const sel = new Set(ids);
  const walls = (plan.wallSegments ?? []).filter((s) => sel.has(s.id));
  const wallIds = new Set(walls.map((s) => s.id));
  return {
    walls, doors: plan.doors.filter((d) => wallIds.has(d.wallId)),
    obstacles: plan.obstaclesWorld.map((poly, k) => ({ poly, label: plan.obstacleLabels?.[k] ?? '', heightM: plan.obstacleHeights?.[k] ?? null })).filter((_, k) => sel.has(`obstacle-${k}`)),
    zones: (plan.zones ?? []).filter((z) => sel.has(z.id)), areas: plan.clusters.filter((c) => sel.has(c.id)),
    hotspots: (plan.hotspots ?? []).filter((h) => sel.has(h.id)),
    // a blocked exit refers to a door: copied only as part of a plan, never on its own
    hazards: plan.hazards.filter((h) => sel.has(h.id) && h.kind !== 'blocked_exit'),
    assembly: (plan.assemblyAreas ?? []).filter((a) => sel.has(a.id)),
  };
}

export const fragmentIsEmpty = (f: Fragment): boolean => !(f.walls.length || f.obstacles.length || f.zones.length || f.areas.length || f.hotspots.length || f.hazards.length || f.assembly.length);

/** Put a copied fragment into the plan, shifted by (dx, dy), with new ids. Returns the plan and the ids of the new objects. */
export function pasteFragment(plan: Plan, f: Fragment, dx: number, dy: number, newId: (prefix: string) => string): { plan: Plan; ids: string[] } {
  const m: Xf = (p) => ({ x: p.x + dx, y: p.y + dy });
  const poly = (q: WorldPolygon) => q.map(m);
  const wallMap = new Map(f.walls.map((s) => [s.id, newId('wall')]));
  const walls = f.walls.map((s) => ({ ...s, id: wallMap.get(s.id)!, a: m(s.a), b: m(s.b) }));
  const doors = f.doors.map((d) => ({ ...d, id: newId('door'), wallId: wallMap.get(d.wallId)!, startWorld: m(d.startWorld), endWorld: m(d.endWorld) }));
  const n = plan.obstaclesWorld.length;
  const zones = f.zones.map((z) => ({ ...z, id: newId('slow'), polygonWorld: poly(z.polygonWorld) }));
  const areas = f.areas.map((c) => ({ ...c, id: newId('cluster'), label: `${c.label} (copy)`, polygonWorld: poly(c.polygonWorld) }));
  const hotspots = f.hotspots.map((h) => ({ ...h, id: newId('hotspot'), at: m(h.at) }));
  const hazards = f.hazards.map((h) => ({ ...h, id: newId('haz'), polygonWorld: h.polygonWorld ? poly(h.polygonWorld) : undefined }));
  const assembly = f.assembly.map((a) => ({ ...a, id: newId('assembly'), polygonWorld: poly(a.polygonWorld) }));
  const labels = Array.from({ length: n }, (_, k) => plan.obstacleLabels?.[k] ?? '');
  const obIds = Array.from({ length: n }, (_, k) => plan.obstacleIds?.[k] ?? `obstacle-${k + 1}`);
  const next: Plan = {
    ...plan,
    wallSegments: [...(plan.wallSegments ?? []), ...walls], doors: [...plan.doors, ...doors],
    obstaclesWorld: [...plan.obstaclesWorld, ...f.obstacles.map((o) => poly(o.poly))],
    obstacleLabels: [...labels, ...f.obstacles.map((o) => o.label)], obstacleIds: [...obIds, ...f.obstacles.map(() => newId('obstacle'))],
    ...heightsWith(plan, f.obstacles.map((o) => o.heightM ?? null)),
    zones: [...(plan.zones ?? []), ...zones], clusters: [...plan.clusters, ...areas], hotspots: [...(plan.hotspots ?? []), ...hotspots],
    hazards: [...plan.hazards, ...hazards], assemblyAreas: [...(plan.assemblyAreas ?? []), ...assembly],
  };
  const ids = [...walls.map((s) => s.id), ...f.obstacles.map((_, k) => `obstacle-${n + k}`), ...zones.map((z) => z.id), ...areas.map((c) => c.id), ...hotspots.map((h) => h.id), ...hazards.map((h) => h.id), ...assembly.map((a) => a.id)];
  return { plan: next, ids };
}

/** Remove every selected object (and the doors of selected walls, and whatever refers to removed doors). */
export function removeSelection(plan: Plan, ids: string[]): Plan {
  const sel = new Set(ids);
  const walls = new Set((plan.wallSegments ?? []).filter((s) => sel.has(s.id)).map((s) => s.id));
  const doorsGone = new Set(plan.doors.filter((d) => sel.has(d.id) || walls.has(d.wallId)).map((d) => d.id));
  const keepOb = plan.obstaclesWorld.map((_, k) => !sel.has(`obstacle-${k}`));
  const pick = <T,>(a: T[] | undefined): T[] | undefined => (a ? a.filter((_, k) => keepOb[k]) : a);
  const freed = (plan.wallSegments ?? []).filter((s) => walls.has(s.id)).flatMap((s) => [s.a, s.b]);
  return joinCollinear({
    ...plan,
    wallSegments: (plan.wallSegments ?? []).filter((s) => !walls.has(s.id)),
    doors: plan.doors.filter((d) => !doorsGone.has(d.id)),
    obstaclesWorld: plan.obstaclesWorld.filter((_, k) => keepOb[k]), obstacleLabels: pick(plan.obstacleLabels), obstacleIds: pick(plan.obstacleIds), ...(plan.obstacleHeights ? { obstacleHeights: pick(plan.obstacleHeights) } : {}),
    zones: plan.zones?.filter((z) => !sel.has(z.id)),
    clusters: plan.clusters.filter((c) => !sel.has(c.id)),
    hotspots: plan.hotspots?.filter((h) => !sel.has(h.id)),
    hazards: plan.hazards.filter((h) => !sel.has(h.id) && !(h.doorId && doorsGone.has(h.doorId))),
    assemblyAreas: plan.assemblyAreas?.filter((a) => !sel.has(a.id)),
    annotations: plan.annotations?.filter((n) => !sel.has(n.id)),
    clusterExitAssignment: Object.fromEntries(Object.entries(plan.clusterExitAssignment ?? {}).filter(([c, e]) => !sel.has(c) && !doorsGone.has(e))),
  }, freed);
}
