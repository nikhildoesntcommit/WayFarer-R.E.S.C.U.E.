/**
 * SCAN-23 (B1). A RoomPlan capture (one or more rooms, merged) -> a plan, through the same import path as every other
 * scan: walls, doors, windows, furniture and rooms are made in the plan model, repaired where RoomPlan leaves small
 * gaps, checked by the live drawing checks, and the result is read back through the project file's validator.
 *
 * What it assumes, and says so in the report and in the plan's scan record:
 *  - RoomPlan measures the faces of walls it sees from inside a room. A wall with a captured room on one side only is
 *    drawn with its inner face where RoomPlan measured it (moved out by half a wall); a wall with rooms on both sides
 *    is drawn centred on RoomPlan's plane. The thickness is the app's default, not measured.
 *  - Door widths are RoomPlan's opening widths; the clear width can be smaller. RoomPlan does not say how a door opens.
 *  - One floor at a time: other floors in the capture are listed and not drawn.
 *  - Curved walls are drawn as straight chords.
 * Ids are RoomPlan's: a room captured again keeps its walls, doors and rooms by id.
 */
import { SEEDS, SIM, SPEED_ZONES } from '../../constants';
import { deriveGeometry, emptyPlan, nearestSegment, placeDoor, rebuildPlan, uid } from '../../draw/tools';
import { drawingIssues } from '../../draw/liveChecks';
import { loadPlan } from '../../model/load';
import { planFileText } from '../../model/load';
import type { Door, Plan, RoomInfo, SpeedZone, WallSegment, WindowOpening, WorldPoint, WorldPolygon } from '../../types';
import { closestOnSegment, dist, pointInPolygon, polygonArea, polygonCentroid } from '../../utils/geo';
import { parseCapture, RoomPlanFormatError, storiesOf, type RoomPlanCapture, type RPSurface } from './capture';
import { judgeDoor, type DoorVerdict } from './doors';
import { captureNet, isNetFile } from './net';
import { capturePlanes, isPlanesFile } from './planes';

export const SPACE_METHOD = 'Space capture (RoomPlan, LiDAR)';
export const CAMERA_METHOD = 'Space capture (camera, no LiDAR)';

/** A scan file of any kind, as the app's scan screen writes it -> a checked capture. */
export const readScan = (raw: unknown): RoomPlanCapture => parseCapture(isNetFile(raw) ? captureNet(raw) : isPlanesFile(raw) ? capturePlanes(raw) : raw);

/** One doorway the scan reported, and what it was taken for (doors.ts). `ask`: only a person can tell. */
export interface DoorCheck { id: string; verdict: DoorVerdict; why: string; widthM: number; isExit: boolean; at: WorldPoint }
/** wall ends closer than this are joined (RoomPlan leaves a few centimetres between walls; half-wall moves add more) */
export const JOIN_M = 0.4;

export interface ConvertReport {
  story: number;
  /** other floors in the capture, not drawn */
  otherStories: { story: number; rooms: number; walls: number }[];
  rooms: number;
  walls: number;
  doors: number;
  windows: number;
  furniture: number;
  stairs: number;
  /** wall ends joined into corners and T-junctions */
  joined: number;
  /** what could not be placed, in words */
  dropped: string[];
  /** what was assumed, in words */
  assumed: string[];
  /** the drawing checks still open after the repair (texts) */
  issues: string[];
  lowConfidence: number;
  /** every doorway in the scan: ways out, inside doors, and what was taken for a cupboard */
  doorChecks: DoorCheck[];
}

const ROOM_LABEL: Record<string, string> = {
  bedroom: 'Bedroom', bathroom: 'Bathroom', kitchen: 'Kitchen', livingRoom: 'Living room', diningRoom: 'Dining room', unidentified: '',
};
const OBJECT_LABEL: Record<string, string> = {
  storage: 'Storage cabinet', refrigerator: 'Fridge', stove: 'Stove', bed: 'Bed', sink: 'Sink', washerDryer: 'Washer-dryer',
  toilet: 'Toilet', bathtub: 'Bathtub', oven: 'Oven', dishwasher: 'Dishwasher', table: 'Table', sofa: 'Sofa', chair: 'Chair',
  fireplace: 'Fireplace', television: 'Television',
};

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const median = (xs: number[]) => { if (xs.length === 0) return NaN; const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]!; };

interface Seg { id: string; a: WorldPoint; b: WorldPoint; h: number; bottom: number; room?: string; curved?: boolean; conf?: string }

export function convertCapture(cap: RoomPlanCapture, opts: { story?: number; name?: string; furniture?: boolean } = {}): { plan: Plan; report: ConvertReport } {
  const stories = storiesOf(cap);
  const story = opts.story ?? [...stories].sort((a, b) => b.walls - a.walls || a.story - b.story)[0]?.story ?? 0;
  const roomStory = new Map(cap.rooms.map((r) => [r.id, r.story]));
  const onStory = (s: { story?: number; room?: string }) => (s.story ?? (s.room ? roomStory.get(s.room) : undefined) ?? 0) === story;
  const dropped: string[] = [];
  const assumed: string[] = [];
  const camera = cap.sensor === 'camera';
  const by = camera ? 'the scan' : 'RoomPlan';
  if (cap.heightAssumed) assumed.push('No ceiling was seen: the walls are drawn at the default height.');

  // ---- frame: RoomPlan (x, y up, z) -> plan (x, -z); turned so the walls run along the axes; corner at the origin ----
  const walls3 = cap.walls.filter(onStory);
  let C = 0, S = 0;
  for (const w of walls3) { const phi = Math.atan2(-w.t[2]!, w.t[0]!); C += w.w * Math.cos(4 * phi); S += w.w * Math.sin(4 * phi); }
  const turn = -Math.atan2(S, C) / 4;
  const cs = Math.cos(turn), sn = Math.sin(turn);
  const rot = (x: number, z: number): WorldPoint => ({ x: x * cs - -z * sn, y: x * sn + -z * cs });
  const centreOf = (t: number[]) => rot(t[12]!, t[14]!);
  const axisOf = (t: number[]) => { const u = rot(t[0]!, t[2]!); const L = Math.hypot(u.x, u.y) || 1; return { x: u.x / L, y: u.y / L }; };
  const rawSegs: Seg[] = walls3.map((w) => {
    const c = centreOf(w.t), u = axisOf(w.t);
    return { id: w.id, a: { x: c.x - (u.x * w.w) / 2, y: c.y - (u.y * w.w) / 2 }, b: { x: c.x + (u.x * w.w) / 2, y: c.y + (u.y * w.w) / 2 }, h: w.h, bottom: w.t[13]! - w.h / 2, room: w.room, curved: w.curved, conf: w.confidence };
  });
  const pts = rawSegs.flatMap((s) => [s.a, s.b]);
  const minX = Math.min(...pts.map((p) => p.x)), minY = Math.min(...pts.map((p) => p.y));
  const place = (p: WorldPoint): WorldPoint => ({ x: p.x - minX, y: p.y - minY });
  const placed = rawSegs.map((s) => ({ ...s, a: place(s.a), b: place(s.b) }));
  // a partition captured from both rooms comes as two faces a few centimetres apart: one wall, centred between them
  const { segs, alias } = mergeFaces(placed);
  if (alias.size) assumed.push(`${alias.size} wall(s) seen from both sides drawn once, centred between the two faces.`);
  const at = (t: number[]) => place(centreOf(t));
  const floorY = median(segs.map((s) => s.bottom));

  // ---- rooms' floors, for which side of a wall is inside ----
  const rooms = cap.rooms.filter((r) => r.story === story);
  const floors = new Map<string, WorldPolygon>();
  for (const r of rooms) if (r.floor) floors.set(r.id, r.floor.map(([x, , z]) => place(rot(x, z))));
  const hull = convexHull(segs.flatMap((s) => [s.a, s.b]));
  const inside = (p: WorldPoint) => (floors.size > 0 ? [...floors.values()].some((f) => pointInPolygon(p, f)) : pointInPolygon(p, hull));
  if (floors.size === 0) assumed.push('RoomPlan gave no floor outlines: the inside of the walls is taken as the inside of their outline.');

  // ---- walls seen from one side only: the measured face is the inner one, so the wall moves out by half its thickness ----
  const T = SIM.wallThicknessM;
  for (const s of segs) {
    const L = dist(s.a, s.b);
    if (L < 1e-6) continue;
    const n = { x: -(s.b.y - s.a.y) / L, y: (s.b.x - s.a.x) / L };
    const m = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
    const probe = Math.min(0.35, L / 3);
    const plus = inside({ x: m.x + n.x * probe, y: m.y + n.y * probe });
    const minus = inside({ x: m.x - n.x * probe, y: m.y - n.y * probe });
    if (plus === minus) continue;
    const k = (plus ? -1 : 1) * (T / 2);
    s.a = { x: s.a.x + n.x * k, y: s.a.y + n.y * k };
    s.b = { x: s.b.x + n.x * k, y: s.b.y + n.y * k };
  }
  assumed.push(`Walls are drawn ${Math.round(T * 100)} cm thick (the app's default): the scan does not measure thickness. A wall with a scanned room on one side only has its inner face where ${by} measured it.`);

  // ---- repair: join wall ends into corners and T-junctions ----
  const joined = joinWalls(segs);
  const kept = segs.filter((s) => dist(s.a, s.b) >= 0.05);
  if (kept.length < segs.length) dropped.push(`${segs.length - kept.length} wall piece(s) shorter than 5 cm.`);
  const curved = kept.filter((s) => s.curved).length;
  if (curved) assumed.push(`${curved} curved wall(s) drawn straight, from end to end.`);

  const name = opts.name ?? (rooms.length > 1 ? `Scanned space (${rooms.length} rooms)` : 'Scanned room');
  const wallSegments: WallSegment[] = kept.map((s) => ({ id: s.id, a: { x: r3(s.a.x), y: r3(s.a.y) }, b: { x: r3(s.b.x), y: r3(s.b.y) } }));
  const H = Math.round(median(kept.map((s) => s.h)) * 100) / 100;
  let plan: Plan = deriveGeometry({ ...emptyPlan(name, 'camera'), origin: 'scan', wallSegments, masterSeed: SEEDS.master });

  // ---- doors and openings, on the wall RoomPlan put them in (else the nearest) ----
  const wallFor = (o: RPSurface): WallSegment | null => {
    const parent = o.parent ? alias.get(o.parent) ?? o.parent : undefined;
    const own = parent ? plan.wallSegments!.find((s) => s.id === parent) : undefined;
    return own ?? nearestSegment(plan, at(o.t), 0.6)?.segment ?? null;
  };
  const doors: Door[] = [];
  const checks: DoorCheck[] = [];
  let twice = 0;
  for (const [list, opening] of [[cap.doors, false], [cap.openings, true]] as const) {
    for (const o of list.filter(onStory)) {
      const judged = judgeDoor(o, opening, cap, floorY);
      const check = { id: o.id, ...judged, widthM: r3(o.w), isExit: false, at: at(o.t) };
      if (judged.verdict === 'cupboard') { checks.push(check); continue; }
      const wall = wallFor(o);
      const d = wall ? placeDoor(plan, wall.id, at(o.t), r3(o.w)) : null;
      if (!d) { dropped.push(`${opening ? 'An opening' : 'A door'} ${Math.round(o.w * 100)} cm wide that is ${wall ? 'wider than its wall' : 'on no wall'}.`); continue; }
      // the same doorway seen from both rooms of a partition: counted once
      const mid = (x: Door) => ({ x: (x.startWorld.x + x.endWorld.x) / 2, y: (x.startWorld.y + x.endWorld.y) / 2 });
      if (doors.some((x) => x.wallId === d.wallId && dist(mid(x), mid(d)) < Math.max(x.widthM, d.widthM) / 2)) { twice++; continue; }
      checks.push(check);
      doors.push({ ...d, id: o.id, ...(opening ? { doorType: 'opening' as const } : {}) });
    }
  }
  if (twice) assumed.push(`${twice} doorway(s) seen from both sides counted once.`);
  if (cap.doors.some(onStory)) assumed.push("Door widths are the measured openings; the clear width past the leaf can be smaller. How each door opens is not known: they count as plain doorways.");

  // ---- windows, with the sill above the floor ----
  const windows: WindowOpening[] = [];
  for (const o of cap.windows.filter(onStory)) {
    const wall = wallFor(o);
    const d = wall ? placeDoor(plan, wall.id, at(o.t), Math.min(r3(o.w), dist(wall.a, wall.b))) : null;
    if (!d) { dropped.push(`A window ${Math.round(o.w * 100)} cm wide on no wall.`); continue; }
    const sill = Math.round((o.t[13]! - o.h / 2 - floorY) * 100) / 100;
    windows.push({ id: o.id, wallId: d.wallId, startWorld: d.startWorld, endWorld: d.endWorld, widthM: d.widthM, ...(sill >= 0 ? { sillM: sill } : {}) });
  }

  // ---- furniture as obstacles; stairs as a slow zone ----
  const obstaclesWorld: WorldPolygon[] = [], obstacleLabels: string[] = [], obstacleIds: string[] = [], obstacleHeights: number[] = [];
  const zones: SpeedZone[] = [];
  let furniture = 0, stairs = 0;
  for (const o of cap.objects.filter(onStory)) {
    const c = at(o.t), u = axisOf(o.t), v = { x: -u.y, y: u.x };
    const hw = o.w / 2, hd = o.d / 2;
    const box = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => ({ x: r3(c.x + u.x * hw * i! + v.x * hd * j!), y: r3(c.y + u.y * hw * i! + v.y * hd * j!) }));
    if (o.category === 'stairs') {
      zones.push({ id: o.id, kind: 'stairs', label: SPEED_ZONES.stairs.label, polygonWorld: box, speedFactor: SPEED_ZONES.stairs.factor });
      stairs++;
    } else if (opts.furniture !== false) {
      obstaclesWorld.push(box);
      obstacleLabels.push(OBJECT_LABEL[o.category] ?? 'Furniture');
      obstacleIds.push(o.id);
      // a rough block: as high as it reaches above the floor
      obstacleHeights.push(Math.round(Math.min(10, Math.max(0.1, o.t[13]! + o.h / 2 - floorY)) * 100) / 100);
      furniture++;
    }
  }

  // ---- rooms, keeping RoomPlan's ids ----
  const roomInfo: RoomInfo[] = rooms.map((r, i) => {
    const f = floors.get(r.id);
    const own = kept.filter((s) => s.room === r.id);
    const atP = f && polygonArea(f) > 0.5 ? polygonCentroid(f) : own.length ? polygonCentroid(own.flatMap((s) => [s.a, s.b])) : { x: 0, y: 0 };
    const h = own.length ? median(own.map((s) => s.h)) : H;
    return { id: r.id, label: (r.label && ROOM_LABEL[r.label]) || `Room ${i + 1}`, ...(cap.heightAssumed ? {} : { heightM: Math.round(h * 100) / 100 }), at: { x: r3(atP.x), y: r3(atP.y) } };
  });

  const lowConfidence = [...kept.map((s) => s.conf), ...cap.doors.filter(onStory).map((d) => d.confidence)].filter((c) => c === 'low').length;
  const others = stories.filter((s) => s.story !== story);
  if (others.length) assumed.push(`${others.length} other floor(s) in the capture are not drawn: one floor per plan.`);
  plan = rebuildPlan({
    ...plan,
    doors,
    windows,
    obstaclesWorld, obstacleLabels, obstacleIds, obstacleHeights,
    zones,
    rooms: roomInfo,
    container: { buildingId: uid('building'), buildingName: name, levelId: `story-${story}`, levelName: story === 0 ? 'Scanned floor' : `Floor ${story} of the scan`, elevationM: 0, ...(Number.isFinite(H) && !cap.heightAssumed ? { heightM: H } : {}) },
    scanInfo: {
      method: camera ? CAMERA_METHOD : SPACE_METHOD, capturedAt: cap.capturedAt || Date.now(), sensor: camera ? 'rays' : 'depth', walls: kept.length, measuredFace: 'inner',
      ...(cap.device ? { device: cap.device } : {}),
      // the project file keeps up to 500 characters: the short version of what was assumed
      note: `Measured by device scan (${camera ? 'the camera alone, no LiDAR' : 'RoomPlan'}): ${rooms.length || 1} room(s). Wall thickness is the app's default (${Math.round(T * 100)} cm), not measured; a wall with a scanned room on one side has its inner face where it was measured. Door widths are the measured openings; how doors open is not known.${others.length ? ` ${others.length} other floor(s) of the capture not drawn.` : ''}`.slice(0, 500),
    },
  });

  // the capture is kept with the plan (in a fixed order, starting with its format): what was measured, by id (B2), and
  // what the walls can be drawn again from
  plan = { ...plan, scanEvidence: JSON.stringify(cap) };

  // a doorway with a scanned room on both sides is a door, whatever the scan could tell by itself
  for (const c of checks) {
    const d = plan.doors.find((x) => x.id === c.id);
    if (!d) continue;
    c.isExit = d.isExit;
    if (c.verdict === 'ask' && !d.isExit) { c.verdict = 'door'; c.why = 'There is a scanned room on both sides of it.'; }
  }

  // ---- through the project file's validator, as every imported plan is ----
  plan = loadPlan(JSON.parse(planFileText(plan))).plan;
  const report: ConvertReport = {
    story, otherStories: others, rooms: roomInfo.length, walls: kept.length, doors: doors.length, windows: windows.length, furniture, stairs,
    joined, dropped, assumed, issues: drawingIssues(plan).map((i) => i.text), lowConfidence, doorChecks: checks,
  };
  return { plan, report };
}

/**
 * SCAN-24. "Redraw walls from scan" for a Space capture: the walls, doors, windows, furniture, stairs and rooms drawn
 * again from the capture kept with the plan, with the current converter. Ids are RoomPlan's, so what was set on a door
 * (its kind, swing, locking, capacity), a room's name and use, and everything else marked on the plan are kept.
 */
export function redrawFromCapture(plan: Plan): { plan: Plan } | { problem: string } {
  let cap: RoomPlanCapture;
  try {
    cap = parseCapture(JSON.parse(plan.scanEvidence ?? ''));
  } catch (e) {
    return { problem: e instanceof RoomPlanFormatError ? e.message : 'The stored capture could not be read.' };
  }
  const m = /^story-(-?\d+)$/.exec(plan.container?.levelId ?? '');
  const capIds = new Set([...cap.objects].map((o) => o.id));
  const fresh = convertCapture(cap, { story: m ? Number(m[1]) : undefined, furniture: (plan.obstacleIds ?? []).some((id) => capIds.has(id)) }).plan;
  const oldDoor = new Map(plan.doors.map((d) => [d.id, d]));
  const oldRoom = new Map((plan.rooms ?? []).map((r) => [r.id, r]));
  const doors = fresh.doors.map((d) => {
    const o = oldDoor.get(d.id);
    if (!o) return d;
    const { id: _i, wallId: _w, startWorld: _s, endWorld: _e, widthM: _wd, isExit: _x, ...settings } = o;
    return { ...d, ...settings };
  });
  return {
    plan: rebuildPlan({
      ...plan,
      wallSegments: fresh.wallSegments,
      buildingPerimeterWorld: fresh.buildingPerimeterWorld,
      doors,
      windows: fresh.windows,
      obstaclesWorld: fresh.obstaclesWorld, obstacleLabels: fresh.obstacleLabels, obstacleIds: fresh.obstacleIds, obstacleHeights: fresh.obstacleHeights,
      zones: [...(plan.zones ?? []).filter((z) => !capIds.has(z.id)), ...(fresh.zones ?? [])],
      rooms: (fresh.rooms ?? []).map((r) => { const o = oldRoom.get(r.id); return o ? { ...r, label: o.label, ...(o.use ? { use: o.use } : {}) } : r; }),
      scanInfo: { ...fresh.scanInfo!, capturedAt: plan.scanInfo?.capturedAt ?? fresh.scanInfo!.capturedAt },
      updatedAt: Date.now(),
    }),
  };
}

/**
 * Walls within 5 degrees of parallel, under 30 cm apart and overlapping along most of the shorter one are two faces of
 * one wall: they become one wall (the longer one's id) midway between them, as long as both together. `alias` maps
 * each id dropped to the id kept, so doors and windows in either face find their wall.
 */
export function mergeFaces<S extends { id: string; a: WorldPoint; b: WorldPoint; room?: string }>(segs: S[]): { segs: S[]; alias: Map<string, string> } {
  const alias = new Map<string, string>();
  const out = segs.map((s) => ({ ...s }));
  const gone = new Set<number>();
  const order = out.map((_, i) => i).sort((i, j) => dist(out[j]!.a, out[j]!.b) - dist(out[i]!.a, out[i]!.b) || (out[i]!.id < out[j]!.id ? -1 : 1));
  for (const i of order) {
    if (gone.has(i)) continue;
    const A = out[i]!;
    const L = dist(A.a, A.b);
    if (L < 0.2) continue;
    const u = { x: (A.b.x - A.a.x) / L, y: (A.b.y - A.a.y) / L }, n = { x: -u.y, y: u.x };
    for (const j of order) {
      if (j === i || gone.has(j)) continue;
      const B = out[j]!;
      const M = dist(B.a, B.b);
      if (M < 0.2) continue;
      const cos = Math.abs(((B.b.x - B.a.x) * u.x + (B.b.y - B.a.y) * u.y) / M);
      if (cos < Math.cos((5 * Math.PI) / 180)) continue;
      const off = (p: WorldPoint) => (p.x - A.a.x) * n.x + (p.y - A.a.y) * n.y;
      const along = (p: WorldPoint) => (p.x - A.a.x) * u.x + (p.y - A.a.y) * u.y;
      const gap = (off(B.a) + off(B.b)) / 2;
      if (Math.abs(gap) > 0.3) continue;
      const b0 = Math.min(along(B.a), along(B.b)), b1 = Math.max(along(B.a), along(B.b));
      const overlap = Math.min(L, b1) - Math.max(0, b0);
      if (overlap < 0.6 * Math.min(L, M)) continue;
      const lo = Math.min(0, b0), hi = Math.max(L, b1), sh = gap / 2;
      const P = (t: number): WorldPoint => ({ x: A.a.x + u.x * t + n.x * sh, y: A.a.y + u.y * t + n.y * sh });
      A.a = P(lo); A.b = P(hi);
      if (A.room !== B.room) delete A.room;
      gone.add(j);
      alias.set(B.id, A.id);
    }
  }
  for (const [k, v] of alias) { let t = v; while (alias.has(t)) t = alias.get(t)!; alias.set(k, t); }
  return { segs: out.filter((_, i) => !gone.has(i)), alias };
}

/**
 * Join wall ends: pairs of close ends meet where their walls cross (or halfway, for walls in line); a free end close to
 * another wall is carried onto it (onto its end, when the line passes just beyond it). Returns the number of ends moved.
 */
export function joinWalls(segs: { a: WorldPoint; b: WorldPoint }[]): number {
  type End = { s: number; k: 'a' | 'b' };
  const ends: End[] = segs.flatMap((_, s) => [{ s, k: 'a' as const }, { s, k: 'b' as const }]);
  const P = (e: End) => segs[e.s]![e.k];
  const pairs: { i: End; j: End; d: number }[] = [];
  for (let x = 0; x < ends.length; x++) for (let y = x + 1; y < ends.length; y++) {
    const i = ends[x]!, j = ends[y]!;
    if (i.s === j.s) continue;
    const d = dist(P(i), P(j));
    if (d <= JOIN_M) pairs.push({ i, j, d });
  }
  pairs.sort((p, q) => p.d - q.d);
  const used = new Set<string>();
  const key = (e: End) => `${e.s}${e.k}`;
  let moved = 0;
  for (const { i, j } of pairs) {
    if (used.has(key(i)) || used.has(key(j))) continue;
    const si = segs[i.s]!, sj = segs[j.s]!;
    const X = crossing(si.a, si.b, sj.a, sj.b);
    const target = X && dist(X, P(i)) <= JOIN_M * 1.5 && dist(X, P(j)) <= JOIN_M * 1.5 ? X : { x: (P(i).x + P(j).x) / 2, y: (P(i).y + P(j).y) / 2 };
    si[i.k] = { ...target };
    sj[j.k] = { ...target };
    used.add(key(i)); used.add(key(j));
    moved += 2;
  }
  // T-junctions: an end still free, close to another wall, is carried to where its own line meets that wall
  for (const e of ends) {
    if (used.has(key(e))) continue;
    const s = segs[e.s]!;
    let best: { p: WorldPoint; d: number } | null = null;
    segs.forEach((o, k) => {
      if (k === e.s) return;
      const X = crossing(s.a, s.b, o.a, o.b);
      if (!X) return;
      // where the line meets the other wall; just past that wall's end (a corner already joined), its end
      const on = closestOnSegment(X, o.a, o.b);
      if (on.d > 0.12) return;
      const p = on.d <= 0.01 ? X : on.point;
      const d = dist(p, P(e));
      if (d <= JOIN_M && (!best || d < best.d)) best = { p, d };
    });
    if (best) { s[e.k] = { ...(best as { p: WorldPoint }).p }; used.add(key(e)); moved++; }
  }
  // ends left within 3 cm of each other (three walls meeting) become one point
  const WELD = 0.03;
  const done = new Set<string>();
  for (const e of ends) {
    if (done.has(key(e))) continue;
    const group = ends.filter((f) => !done.has(key(f)) && dist(P(f), P(e)) <= WELD);
    if (group.length < 2) continue;
    const m = { x: group.reduce((t, f) => t + P(f).x, 0) / group.length, y: group.reduce((t, f) => t + P(f).y, 0) / group.length };
    for (const f of group) { segs[f.s]![f.k] = { ...m }; done.add(key(f)); }
  }
  return moved;
}

/** Where the lines through a-b and c-d cross; null when they are within about 20 degrees of parallel. */
function crossing(a: WorldPoint, b: WorldPoint, c: WorldPoint, d: WorldPoint): WorldPoint | null {
  const r = { x: b.x - a.x, y: b.y - a.y }, q = { x: d.x - c.x, y: d.y - c.y };
  const den = r.x * q.y - r.y * q.x;
  const lr = Math.hypot(r.x, r.y), lq = Math.hypot(q.x, q.y);
  if (lr < 1e-9 || lq < 1e-9 || Math.abs(den) / (lr * lq) < 0.34) return null;
  const t = ((c.x - a.x) * q.y - (c.y - a.y) * q.x) / den;
  return { x: a.x + r.x * t, y: a.y + r.y * t };
}

function convexHull(points: WorldPoint[]): WorldPolygon {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cr = (o: WorldPoint, a: WorldPoint, b: WorldPoint) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: WorldPoint[] = [], up: WorldPoint[] = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2]!, lo[lo.length - 1]!, q) <= 0) lo.pop(); lo.push(q); }
  for (const q of [...p].reverse()) { while (up.length >= 2 && cr(up[up.length - 2]!, up[up.length - 1]!, q) <= 0) up.pop(); up.push(q); }
  return [...lo.slice(0, -1), ...up.slice(0, -1)];
}
