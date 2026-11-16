/**
 * Small plan builder for verification cases: any set of wall centre-lines, doors, people areas and hazards, optionally
 * rotated about the origin (several published tests ask for the geometry at 0 and 45 degrees to the grid).
 */
import { SIM } from '../../constants';
import { deriveGeometry, emptyPlan, placeDoor } from '../../draw/tools';
import type { GroupMix, Hazard, Plan, WorldPoint, WorldPolygon } from '../../types';
import { dcos, dsin, D_PI } from '../../utils/dmath';
import type { SimOptions } from '../simTypes';

/** No reaction delay, no companion groups, central parameter values: what an analytical case needs. */
export const PLAIN: SimOptions = { noPreMovement: true, noGroups: true, noParamUncertainty: true };

export type Seg = [number, number, number, number];

export interface VvPlanSpec {
  /** wall id -> centre-line (ax, ay, bx, by) */
  walls: Record<string, Seg>;
  doors?: { id: string; wall: string; at: [number, number]; width: number }[];
  areas?: { id?: string; label?: string; rect?: [number, number, number, number]; poly?: WorldPolygon; people: number; mix?: Partial<GroupMix>; exit?: string }[];
  hazards?: Hazard[];
  rotateDeg?: number;
  metresPerCell?: number;
  response?: Plan['response'];
}

export function rotator(deg = 0): (x: number, y: number) => WorldPoint {
  if (!deg) return (x, y) => ({ x, y });
  const c = dcos((deg * D_PI) / 180);
  const s = dsin((deg * D_PI) / 180);
  return (x, y) => ({ x: x * c - y * s, y: x * s + y * c });
}

/** The four walls of a rectangle, named w-bottom, w-right, w-top, w-left (with an optional prefix). */
export function rectWalls(x0: number, y0: number, x1: number, y1: number, prefix = 'w'): Record<string, Seg> {
  return {
    [`${prefix}-bottom`]: [x0, y0, x1, y0],
    [`${prefix}-right`]: [x1, y0, x1, y1],
    [`${prefix}-top`]: [x1, y1, x0, y1],
    [`${prefix}-left`]: [x0, y1, x0, y0],
  };
}

/** A closed outline given as corner points: one wall per side, named `${prefix}-0`, `${prefix}-1`, ... */
export function outlineWalls(points: [number, number][], prefix = 'o'): Record<string, Seg> {
  const out: Record<string, Seg> = {};
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length]!;
    out[`${prefix}-${i}`] = [p[0], p[1], q[0], q[1]];
  });
  return out;
}

export function vvPlan(spec: VvPlanSpec): Plan {
  const R = rotator(spec.rotateDeg);
  let plan = emptyPlan('verification case', 'draw');
  plan.wallSegments = Object.entries(spec.walls).map(([id, s]) => ({ id, a: R(s[0], s[1]), b: R(s[2], s[3]) }));
  plan.clusters = (spec.areas ?? []).map((a, i) => {
    const poly: [number, number][] = a.poly ? a.poly.map((p) => [p.x, p.y]) : [[a.rect![0], a.rect![1]], [a.rect![2], a.rect![1]], [a.rect![2], a.rect![3]], [a.rect![0], a.rect![3]]];
    return {
      id: a.id ?? `area-${i + 1}`, label: a.label ?? `Area ${i + 1}`, polygonWorld: poly.map((p) => R(p[0], p[1])), people: a.people,
      groupMix: { adult: 1, child: 0, elderly: 0, wheelchair: 0, ...a.mix },
    };
  });
  plan = deriveGeometry(plan);
  for (const d of spec.doors ?? []) {
    const door = placeDoor(plan, d.wall, R(d.at[0], d.at[1]), d.width);
    if (!door) throw new Error(`verification case: door ${d.id} does not fit on wall ${d.wall}`);
    door.id = d.id;
    plan.doors.push(door);
  }
  plan = deriveGeometry(plan); // doors in the outer wall become final exits by geometry
  if (spec.metresPerCell) plan.metresPerCell = spec.metresPerCell;
  plan.hazards = spec.hazards ?? [];
  if (spec.response) plan.response = spec.response;
  const assign: Record<string, string> = {};
  (spec.areas ?? []).forEach((a, i) => { if (a.exit) assign[a.id ?? `area-${i + 1}`] = a.exit; });
  plan.clusterExitAssignment = assign;
  return plan;
}

/** Half the drawn wall thickness: a corridor meant to be w metres clear has its wall centre-lines w/2 + this from its axis. */
export const HALF_WALL = SIM.wallThicknessM / 2;
