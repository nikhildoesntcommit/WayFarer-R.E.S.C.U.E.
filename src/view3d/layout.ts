/**
 * The 3-D layout: what can be done to the plan from the 3-D view. Pure functions from a plan to a plan, like the 2-D
 * tools', so that undo, saving and the simulation see no difference between an edit made in 2-D and one made in 3-D.
 * Sizes typed for a room are inside the walls; the walls are drawn round them.
 */
import type { Plan, WallSegment, WorldPoint } from '../types';
import { SIM } from '../constants';
import { withoutObject } from '../editor/hit';
import { addObstacles, rectPoly } from '../draw/model';
import { spanOf, setDoorSpan } from '../draw/openings';
import { rotate, translate } from '../draw/selection';
import { placeDoor, rebuildPlan, uid } from '../draw/tools';
import { doorWallThickness } from '../draw/walls';
import { dist, pointInPolygon, polygonCentroid } from '../utils/geo';
import { furnitureHeight } from './geometry';

export interface Block { label: string; w: number; d: number; h: number }
/** Rough blocks, at typical sizes (ASSUMED; height can be changed, and the footprint in 2-D). */
export const BLOCKS: Block[] = [
  { label: 'Table', w: 1.2, d: 0.8, h: 0.75 },
  { label: 'Desk', w: 1.2, d: 0.6, h: 0.75 },
  { label: 'Chair', w: 0.5, d: 0.5, h: 0.9 },
  { label: 'Bench', w: 1.8, d: 0.4, h: 0.45 },
  { label: 'Cupboard', w: 1, d: 0.5, h: 1.9 },
  { label: 'Sofa', w: 1.9, d: 0.85, h: 0.8 },
  { label: 'Bed', w: 1, d: 2, h: 0.5 },
  { label: 'Stage', w: 4, d: 2, h: 0.6 },
  { label: 'Pillar', w: 0.4, d: 0.4, h: 2.7 },
];

/** An edit, or why it cannot be made. `pick` is what should be selected after it. */
export type Edit = { plan: Plan; pick?: { kind: 'furniture' | 'door' | 'wall'; id: string } } | { problem: string };

const wall = (a: WorldPoint, b: WorldPoint): WallSegment => ({ id: uid('wall'), a, b });
const okSize = (...v: number[]) => v.every((x) => Number.isFinite(x) && x >= 1 && x <= 200);

/** The first room of a layout: w across and d deep, inside. */
export function firstRoom(plan: Plan, w: number, d: number): Edit {
  if (!okSize(w, d)) return { problem: 'Give the room a width and a depth between 1 and 200 m.' };
  const p = rectPoly({ x: 0, y: 0 }, { x: w + SIM.wallThicknessM, y: d + SIM.wallThicknessM });
  return { plan: rebuildPlan({ ...plan, wallSegments: [...(plan.wallSegments ?? []), ...p.map((a, i) => wall(a, p[(i + 1) % 4]!))] }) };
}

/** A room as wide as a wall, on the outer side of it, d deep inside. */
export function roomOnWall(plan: Plan, wallId: string, d: number): Edit {
  if (!okSize(d)) return { problem: 'Give the room a depth between 1 and 200 m.' };
  const pieces = (plan.wallSegments ?? []).filter((s) => s.id === wallId);
  const s = pieces[0];
  if (!s || pieces.length > 1) return { problem: 'A room can be added to a straight wall only.' };
  const L = dist(s.a, s.b), n = { x: -(s.b.y - s.a.y) / L, y: (s.b.x - s.a.x) / L };
  const m = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
  const off = (p: WorldPoint, k: number) => ({ x: p.x + n.x * k, y: p.y + n.y * k });
  const inside = (k: number) => pointInPolygon(off(m, k), plan.buildingPerimeterWorld);
  const probe = doorWallThickness(plan, wallId) / 2 + 0.3;
  if (inside(probe) === inside(-probe)) return { problem: inside(probe) ? 'There is already a room on both sides of this wall. Choose an outer wall.' : 'Close the outer walls first.' };
  const out = inside(probe) ? -1 : 1, depth = d + SIM.wallThicknessM;
  // the new room must stand clear of the rest of the building
  for (const f of [0.1, 0.5, 0.9]) for (const g of [0.3, 0.6, 1]) {
    const q = off({ x: s.a.x + (s.b.x - s.a.x) * f, y: s.a.y + (s.b.y - s.a.y) * f }, out * depth * g);
    if (pointInPolygon(q, plan.buildingPerimeterWorld)) return { problem: 'Another part of the building is in the way. Make the room less deep, or choose another wall.' };
  }
  const a = off(s.a, out * depth), b = off(s.b, out * depth);
  return { plan: rebuildPlan({ ...plan, wallSegments: [...plan.wallSegments!, wall(s.a, a), wall(a, b), wall(b, s.b)] }) };
}

/** A door in a wall, at the place tapped. Whether it is a way out follows from the wall it is in. */
export function doorAt(plan: Plan, wallId: string, at: WorldPoint, widthM = 1): Edit {
  const d = placeDoor(plan, wallId, at, widthM);
  if (!d) return { problem: 'This wall is shorter than the door.' };
  const own = spanOf(plan, d);
  const clash = [...plan.doors, ...(plan.windows ?? [])].some((o) => {
    if (o.wallId !== wallId) return false;
    const x = spanOf(plan, o);
    return !!own && !!x && own.offsetM < x.offsetM + x.widthM && x.offsetM < own.offsetM + own.widthM;
  });
  if (clash) return { problem: 'There is already a door or window there.' };
  return { plan: rebuildPlan({ ...plan, doors: [...plan.doors, d] }), pick: { kind: 'door', id: d.id } };
}

/** Slide a door along its wall so that its middle is nearest to `to`, or change its width about its middle. */
export function moveDoor(plan: Plan, id: string, to: WorldPoint | null, widthM?: number): Edit {
  const d = plan.doors.find((x) => x.id === id);
  if (!d) return { problem: 'That door is no longer on the plan.' };
  const w = Math.round((widthM ?? d.widthM) * 100) / 100;
  if (w < 0.5) return { problem: 'A door cannot be narrower than 0.5 m.' };
  const at = to ?? { x: (d.startWorld.x + d.endWorld.x) / 2, y: (d.startWorld.y + d.endWorld.y) / 2 };
  const p = placeDoor(plan, d.wallId, at, w), s = p && spanOf(plan, p);
  if (!s) return { problem: 'The wall is not long enough for that.' };
  return { plan: rebuildPlan(setDoorSpan(plan, id, s.offsetM, w)), pick: { kind: 'door', id } };
}

/** The place in the plan's lists of the furniture the 3-D view calls `id`; -1 if it is gone. */
export function furnitureIndex(plan: Plan, id: string): number {
  const k = plan.obstacleIds?.indexOf(id) ?? -1;
  return k >= 0 ? k : Number(/^obstacle-(\d+)$/.exec(id)?.[1] ?? -1);
}

/** A block at a point, or in the middle of the building if the point is outside it. */
export function addBlock(plan: Plan, b: Block, at: WorldPoint): Edit {
  if (plan.buildingPerimeterWorld.length < 3) return { problem: 'Add a room first.' };
  const c = pointInPolygon(at, plan.buildingPerimeterWorld) ? at : polygonCentroid(plan.buildingPerimeterWorld);
  const id = uid('obstacle');
  const poly = rectPoly({ x: c.x - b.w / 2, y: c.y - b.d / 2 }, { x: c.x + b.w / 2, y: c.y + b.d / 2 });
  return { plan: rebuildPlan(addObstacles(plan, [poly], b.label, () => id, b.h)), pick: { kind: 'furniture', id } };
}

export function moveFurniture(plan: Plan, id: string, dx: number, dy: number): Edit {
  const k = furnitureIndex(plan, id);
  if (!plan.obstaclesWorld[k]) return { problem: 'That furniture is no longer on the plan.' };
  return { plan: rebuildPlan(translate(plan, [`obstacle-${k}`], dx, dy)) };
}

export function turnFurniture(plan: Plan, id: string, deg: number): Edit {
  const k = furnitureIndex(plan, id);
  if (!plan.obstaclesWorld[k]) return { problem: 'That furniture is no longer on the plan.' };
  return { plan: rebuildPlan(rotate(plan, [`obstacle-${k}`], deg)) };
}

export function copyFurniture(plan: Plan, id: string): Edit {
  const k = furnitureIndex(plan, id), poly = plan.obstaclesWorld[k];
  if (!poly) return { problem: 'That furniture is no longer on the plan.' };
  const w = Math.max(...poly.map((p) => p.x)) - Math.min(...poly.map((p) => p.x)), copy = uid('obstacle');
  const next = addObstacles(plan, [poly.map((p) => ({ x: p.x + w + 0.3, y: p.y }))], plan.obstacleLabels?.[k] ?? '', () => copy, plan.obstacleHeights?.[k]);
  return { plan: rebuildPlan(next), pick: { kind: 'furniture', id: copy } };
}

export function raiseFurniture(plan: Plan, id: string, by: number): Edit {
  const k = furnitureIndex(plan, id);
  if (!plan.obstaclesWorld[k]) return { problem: 'That furniture is no longer on the plan.' };
  const now = plan.obstacleHeights?.[k] ?? furnitureHeight(plan.obstacleLabels?.[k], plan.container?.heightM ?? 2.7);
  const h = Math.round(Math.min(10, Math.max(0.1, now + by)) * 100) / 100;
  return { plan: { ...plan, obstacleHeights: plan.obstaclesWorld.map((_, i) => (i === k ? h : plan.obstacleHeights?.[i] ?? null)) } };
}

export function removePicked(plan: Plan, kind: string, id: string): Edit {
  const k = kind === 'furniture' ? furnitureIndex(plan, id) : -1;
  if (kind === 'furniture' && !plan.obstaclesWorld[k]) return { problem: 'That furniture is no longer on the plan.' };
  return { plan: rebuildPlan(withoutObject(plan, kind === 'furniture' ? `obstacle-${k}` : id)) };
}
