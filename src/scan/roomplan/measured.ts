/**
 * SCAN-24 (B2). What on a plan is still as the device measured it. A plan made by Space capture keeps the capture as
 * its scan evidence; converting it again gives every wall, door, window and room as measured, by RoomPlan's ids. A wall
 * still where it was measured (both ends within a centimetre), an opening still as wide and where it was, a room still
 * at its measured height, is labelled "measured by device scan"; anything changed since, or added, is not.
 */
import type { Plan, WorldPoint } from '../../types';
import { ROOMPLAN_FORMAT, parseCapture } from './capture';
import { convertCapture } from './convert';

export const MEASURED_LABEL = 'measured by device scan';
const TOL = 0.01;

interface Facts {
  walls: Map<string, [WorldPoint, WorldPoint]>;
  openings: Map<string, { a: WorldPoint; b: WorldPoint; sillM?: number }>;
  rooms: Map<string, number>;
  levelHeightM?: number;
}

let last: { evidence: string; story: string; facts: Facts | null } | null = null;

/** True when the plan's scan evidence is a Space capture. */
export function hasCaptureEvidence(plan: Plan): boolean {
  return !!plan.scanEvidence?.startsWith(`{"format":"${ROOMPLAN_FORMAT}"`);
}

function facts(plan: Plan): Facts | null {
  if (!hasCaptureEvidence(plan)) return null;
  const evidence = plan.scanEvidence!;
  const story = plan.container?.levelId ?? '';
  if (last && last.evidence === evidence && last.story === story) return last.facts;
  let f: Facts | null = null;
  try {
    const m = /^story-(-?\d+)$/.exec(story);
    const { plan: p } = convertCapture(parseCapture(JSON.parse(evidence)), { story: m ? Number(m[1]) : undefined });
    f = {
      walls: new Map((p.wallSegments ?? []).map((s) => [s.id, [s.a, s.b]])),
      openings: new Map([...p.doors.map((d) => [d.id, { a: d.startWorld, b: d.endWorld }] as const), ...(p.windows ?? []).map((w) => [w.id, { a: w.startWorld, b: w.endWorld, sillM: w.sillM }] as const)]),
      rooms: new Map((p.rooms ?? []).filter((r) => r.heightM !== undefined).map((r) => [r.id, r.heightM!])),
      levelHeightM: p.container?.heightM,
    };
  } catch {
    f = null;
  }
  last = { evidence, story, facts: f };
  return f;
}

const near = (p: WorldPoint, q: WorldPoint) => Math.abs(p.x - q.x) <= TOL && Math.abs(p.y - q.y) <= TOL;
const sameSpan = (a: WorldPoint, b: WorldPoint, m: [WorldPoint, WorldPoint]) => (near(a, m[0]) && near(b, m[1])) || (near(a, m[1]) && near(b, m[0]));

/** Is this wall where the device measured it? */
export function wallMeasured(plan: Plan, id: string): boolean {
  const f = facts(plan);
  const s = plan.wallSegments?.find((w) => w.id === id);
  const m = f?.walls.get(id);
  return !!(s && m && sameSpan(s.a, s.b, m));
}

/** Is this door or window as wide, and where, the device measured it? (`sill` also: the window's sill unchanged) */
export function openingMeasured(plan: Plan, id: string): { span: boolean; sill: boolean } {
  const f = facts(plan);
  const m = f?.openings.get(id);
  const o = plan.doors.find((d) => d.id === id) ?? plan.windows?.find((w) => w.id === id);
  if (!m || !o) return { span: false, sill: false };
  const span = sameSpan(o.startWorld, o.endWorld, [m.a, m.b]);
  const sill = 'sillM' in o && m.sillM !== undefined && o.sillM !== undefined && Math.abs(o.sillM - m.sillM) <= TOL;
  return { span, sill };
}

/** Is this room's height (or, without a room, the level's) the measured one? */
export function heightMeasured(plan: Plan, roomId?: string): boolean {
  const f = facts(plan);
  if (!f) return false;
  if (roomId) {
    const m = f.rooms.get(roomId);
    const r = plan.rooms?.find((x) => x.id === roomId);
    return m !== undefined && r?.heightM !== undefined && Math.abs(r.heightM - m) <= TOL / 2;
  }
  return f.levelHeightM !== undefined && plan.container?.heightM !== undefined && Math.abs(plan.container.heightM - f.levelHeightM) <= TOL / 2;
}
