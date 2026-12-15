/**
 * The scan on a phone without LiDAR. Apple's RoomPlan does not run there, so the app's own scan screen writes what it has
 * ("wayfarer-planes", ios/App/App/SpaceCaptureExport.swift): the flat surfaces ARKit found with the camera, the floor
 * corners the person put the crosshair on, and the two feet of each doorway. This file makes walls, doors and furniture
 * blocks of them, as a capture like RoomPlan's, so that everything after it is the same.
 *
 *  - Walls: from the marked corners. Where ARKit also found the wall, the wall takes ARKit's plane (fitted through many
 *    points, so steadier than two taps) and its corners move to where such planes cross, by at most `MAX_SHIFT_M`.
 *    With no corners marked, from the upright surfaces alone, carried on to where they meet.
 *  - Doors: the marked doorways; a way out marked there is certain. A door ARKit recognised by itself is only a question.
 *  - Furniture: rough blocks. A table top or seat becomes a box from the floor up to it; an upright surface standing
 *    clear of a wall and parallel to it becomes a cupboard from there back to the wall.
 */
import type { Confidence, RoomPlanCapture, RPMark, RPObject, RPSurface } from './capture';
import { RoomPlanFormatError, ROOMPLAN_FORMAT } from './capture';

export const PLANES_FORMAT = 'wayfarer-planes';
const MAX_SHIFT_M = 0.3;
const DOOR_H = 2.05;
const DEFAULT_H = 2.7;

interface P { x: number; z: number }
interface Plane { id: string; kind: string; vertical: boolean; w: number; h: number; t: number[] }
/** an upright surface seen from above */
interface Strip { plane: Plane; a: P; b: P; used?: boolean }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const pt = (v: unknown): P | null => (Array.isArray(v) && v.length === 3 && v.every(fin) ? { x: v[0] as number, z: v[2] as number } : null);
const sub = (a: P, b: P): P => ({ x: a.x - b.x, z: a.z - b.z });
const dot = (a: P, b: P) => a.x * b.x + a.z * b.z;
const len = (a: P) => Math.hypot(a.x, a.z);
const unit = (a: P): P => { const l = len(a) || 1; return { x: a.x / l, z: a.z / l }; };
const normal = (u: P): P => ({ x: -u.z, z: u.x });
const at = (p: P, u: P, k: number): P => ({ x: p.x + u.x * k, z: p.z + u.z * k });
const mid = (a: P, b: P): P => ({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
const COS8 = Math.cos((8 * Math.PI) / 180);

/** where the line through p along u crosses the line through q along v; null when nearly parallel */
function cross(p: P, u: P, q: P, v: P): P | null {
  const den = u.x * v.z - u.z * v.x;
  if (Math.abs(den) < 0.3) return null;
  const d = sub(q, p);
  return at(p, u, (d.x * v.z - d.z * v.x) / den);
}

/** an upright surface standing from a to b */
function upright(id: string, a: P, b: P, y0: number, h: number, confidence: Confidence, extra: Partial<RPSurface> = {}): RPSurface {
  const u = unit(sub(b, a)), n = normal(u), c = mid(a, b);
  return { id, w: len(sub(b, a)), h, d: 0, t: [u.x, 0, u.z, 0, 0, 1, 0, 0, n.x, 0, n.z, 0, c.x, y0 + h / 2, c.z, 1], confidence, story: 0, ...extra };
}

export const isPlanesFile = (raw: unknown): boolean => isObj(raw) && raw.format === PLANES_FORMAT;

export function capturePlanes(raw: unknown): RoomPlanCapture {
  if (!isObj(raw) || raw.format !== PLANES_FORMAT) throw new RoomPlanFormatError('This is not a scan from WayFarer.');
  if (raw.version !== 1) throw new RoomPlanFormatError(`This scan is format ${String(raw.version)}; this version of the app reads format 1.`);
  if (!fin(raw.floorY)) throw new RoomPlanFormatError('The scan did not find the floor: point the phone at it first, and scan again.');
  const floorY = raw.floorY;
  const arr = (v: unknown) => (Array.isArray(v) ? v.slice(0, 5000) : []);
  const planes = arr(raw.planes).filter((p): p is Plane & Record<string, unknown> => isObj(p) && typeof p.id === 'string' && typeof p.kind === 'string' && typeof p.vertical === 'boolean'
    && fin(p.w) && fin(p.h) && Array.isArray(p.t) && p.t.length === 16 && p.t.every(fin)).map((p): Plane => ({ ...p, id: p.id.toLowerCase() }));
  const rooms = arr(raw.rooms).map((r) => arr(r).map(pt).filter((p): p is P => !!p)).filter((r) => r.length >= 3);

  const ceiling = planes.filter((p) => !p.vertical && p.t[13]! - floorY > 1.9 && (p.kind === 'ceiling' || p.kind === 'none')).sort((a, b) => b.w * b.h - a.w * a.h)[0];
  const H = ceiling ? ceiling.t[13]! - floorY : DEFAULT_H;

  const strips: Strip[] = planes.filter((p) => p.vertical && p.w >= 0.4 && p.h >= 0.4).map((plane) => {
    const c = { x: plane.t[12]!, z: plane.t[14]! }, u = unit({ x: plane.t[0]!, z: plane.t[2]! });
    return { plane, a: at(c, u, -plane.w / 2), b: at(c, u, plane.w / 2) };
  });
  const wallish = strips.filter((s) => s.plane.kind === 'wall' || (s.plane.kind === 'none' && s.plane.h >= 1 && s.plane.w >= 0.8));

  const walls: RPSurface[] = [];
  if (rooms.length) rooms.forEach((r, k) => {
    const c = fitRoom(r, wallish);
    c.forEach((p, i) => walls.push(upright(`room-${k + 1}-wall-${i + 1}`, p, c[(i + 1) % c.length]!, floorY, H, 'high', { room: `room-${k + 1}` })));
    rooms[k] = c;
  });
  else walls.push(...wallsFrom(wallish).map((s, i) => upright(`wall-${i + 1}`, s.a, s.b, floorY, H, 'medium')));
  if (walls.length < 3) throw new RoomPlanFormatError('Fewer than three walls were found: scan again, and mark each corner of the room on the floor.');

  // ---- doorways ----
  const doors: RPSurface[] = [];
  const marks: RPMark[] = [];
  arr(raw.doors).forEach((d, i) => {
    if (!isObj(d)) return;
    const a = pt(d.a), b = pt(d.b);
    if (!a || !b || len(sub(a, b)) < 0.3) return;
    const m = mid(a, b);
    doors.push(upright(typeof d.id === 'string' ? d.id.toLowerCase() : `door-${i + 1}`, a, b, floorY, DOOR_H, 'high'));
    if (d.exit === true) marks.push({ kind: 'exit', at: [m.x, floorY, m.z] });
  });
  for (const s of strips.filter((x) => x.plane.kind === 'door')) {
    const m = mid(s.a, s.b);
    if (doors.some((d) => Math.hypot(d.t[12]! - m.x, d.t[14]! - m.z) < 1)) continue;
    doors.push(upright(s.plane.id, s.a, s.b, s.plane.t[13]! - s.plane.h / 2, s.plane.h, 'low'));
    // ARKit may have seen only part of the leaf: its foot and head are not evidence against it
    const own = doors[doors.length - 1]!;
    own.h = DOOR_H; own.t[13] = floorY + DOOR_H / 2;
  }
  const windows = strips.filter((s) => s.plane.kind === 'window').map((s) => upright(s.plane.id, s.a, s.b, s.plane.t[13]! - s.plane.h / 2, s.plane.h, 'low'));

  return {
    format: ROOMPLAN_FORMAT, version: 1, capturedAt: fin(raw.capturedAt) ? raw.capturedAt : 0,
    ...(typeof raw.device === 'string' ? { device: raw.device.slice(0, 120) } : {}),
    sensor: 'camera',
    ...(ceiling ? {} : { heightAssumed: true }),
    rooms: rooms.map((r, k) => ({ id: `room-${k + 1}`, story: 0, floor: r.map((p) => [p.x, floorY, p.z] as [number, number, number]) })),
    walls, doors, windows, openings: [], objects: blocks(planes, strips, walls, floorY),
    ...(marks.length ? { marks } : {}),
  };
}

/** The marked corners, with each wall moved onto the surface ARKit found along it, and the corners to where they cross. */
function fitRoom(corners: P[], strips: Strip[]): P[] {
  const n = corners.length;
  const lines = corners.map((a, i) => {
    const b = corners[(i + 1) % n]!;
    const L = len(sub(b, a)), u = unit(sub(b, a)), nn = normal(u);
    let best: { p: P; u: P; score: number } | null = null;
    for (const s of strips) {
      const v = unit(sub(s.b, s.a));
      if (Math.abs(dot(u, v)) < COS8) continue;
      const off = dot(sub(mid(s.a, s.b), a), nn);
      const t0 = dot(sub(s.a, a), u), t1 = dot(sub(s.b, a), u);
      const overlap = Math.min(L, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1));
      if (Math.abs(off) > 0.2 || overlap < Math.min(0.6, L / 2)) continue;
      const score = overlap - 2 * Math.abs(off);
      if (!best || score > best.score) best = { p: mid(s.a, s.b), u: v, score };
    }
    return best ?? { p: a, u };
  });
  return corners.map((c, i) => {
    const p = lines[(i + n - 1) % n]!, q = lines[i]!;
    const x = cross(p.p, p.u, q.p, q.u);
    return x && len(sub(x, c)) <= MAX_SHIFT_M ? x : c;
  });
}

/** Walls from upright surfaces alone: pieces of one wall joined, then each end carried on to the nearest wall it meets. */
function wallsFrom(strips: Strip[]): { a: P; b: P }[] {
  const out: { a: P; b: P }[] = [];
  for (const s of [...strips].sort((p, q) => q.plane.w - p.plane.w)) {
    const same = out.find((o) => {
      const u = unit(sub(o.b, o.a)), L = len(sub(o.b, o.a));
      if (Math.abs(dot(u, unit(sub(s.b, s.a)))) < COS8 || Math.abs(dot(sub(mid(s.a, s.b), o.a), normal(u))) > 0.2) return false;
      const t = [dot(sub(s.a, o.a), u), dot(sub(s.b, o.a), u)];
      return Math.max(...t) > -1.5 && Math.min(...t) < L + 1.5;
    });
    if (!same) { out.push({ a: s.a, b: s.b }); continue; }
    const u = unit(sub(same.b, same.a)), o = same.a;
    const t = [0, len(sub(same.b, same.a)), dot(sub(s.a, o), u), dot(sub(s.b, o), u)];
    same.a = at(o, u, Math.min(...t));
    same.b = at(o, u, Math.max(...t));
  }
  const before = out.map((s) => ({ ...s }));
  out.forEach((s, i) => {
    const u = unit(sub(before[i]!.b, before[i]!.a));
    for (const k of ['a', 'b'] as const) {
      const end = before[i]![k];
      let best: P | null = null;
      before.forEach((o, j) => {
        if (j === i) return;
        const v = unit(sub(o.b, o.a)), x = cross(end, u, o.a, v);
        if (!x) return;
        const along = dot(sub(x, o.a), v), past = Math.max(0, -along, along - len(sub(o.b, o.a)));
        if (len(sub(x, end)) <= 1.5 && past <= 1.5 && (!best || len(sub(x, end)) < len(sub(best, end)))) best = x;
      });
      if (best) s[k] = best;
    }
  });
  return out;
}

/** Furniture as rough blocks (see the top of the file). */
function blocks(planes: Plane[], strips: Strip[], walls: RPSurface[], floorY: number): RPObject[] {
  const out: RPObject[] = [];
  const within = (c: P) => out.some((o) => Math.abs((c.x - o.t[12]!) * o.t[0]! + (c.z - o.t[14]!) * o.t[2]!) < o.w / 2 && Math.abs((c.x - o.t[12]!) * o.t[8]! + (c.z - o.t[14]!) * o.t[10]!) < o.d / 2);
  for (const s of strips) {
    if (s.plane.kind === 'door' || s.plane.kind === 'window' || s.plane.w > 4) continue;
    const u = unit(sub(s.b, s.a)), m = mid(s.a, s.b);
    for (const w of walls) {
      const v = { x: w.t[0]!, z: w.t[2]! }, c = { x: w.t[12]!, z: w.t[14]! };
      if (Math.abs(dot(u, v)) < COS8 || Math.abs(dot(sub(m, c), v)) > w.w / 2) continue;
      const off = dot(sub(m, c), normal(v));
      if (Math.abs(off) < 0.25 || Math.abs(off) > 0.9) continue;
      const centre = at(m, normal(v), -off / 2), h = Math.min(w.h, Math.max(0.5, s.plane.t[13]! + s.plane.h / 2 - floorY));
      if (!within(centre)) out.push({ id: s.plane.id, category: 'storage', w: s.plane.w, h, d: Math.abs(off), t: [v.x, 0, v.z, 0, 0, 1, 0, 0, -v.z, 0, v.x, 0, centre.x, floorY + h / 2, centre.z, 1], confidence: 'medium', story: 0 });
      break;
    }
  }
  for (const p of planes.filter((q) => !q.vertical && q.kind !== 'floor' && q.kind !== 'ceiling').sort((a, b) => b.w * b.h - a.w * a.h)) {
    const h = p.t[13]! - floorY;
    if (h < 0.25 || h > 1.4 || p.w < 0.25 || p.h < 0.25 || p.w * p.h < 0.1 || within({ x: p.t[12]!, z: p.t[14]! })) continue;
    const t = [...p.t];
    t[13] = floorY + h / 2;
    out.push({ id: p.id, category: p.kind === 'table' ? 'table' : p.kind === 'seat' ? 'chair' : 'object', w: p.w, h, d: p.h, t, confidence: 'medium', story: 0 });
  }
  return out;
}
