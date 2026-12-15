/**
 * The whole-room scan on a phone without LiDAR. The app makes a net of the room from the camera alone (a depth model,
 * scaled by ARKit's tracking and fused: ios/App/App/DepthFusion.swift) and writes what it saw as "looks": from HERE, these
 * points of the finished net ("wayfarer-net"). This file makes a capture of them, so that everything after is the same:
 *
 *  - Walls: the same fitting as the AR room scan in a browser (scan/room/reconstruct.ts), one room at a time, then
 *    steadied on the flat walls ARKit found (planes.ts).
 *  - Doorways: gaps in a wall with open space behind. From the camera alone a gap may also be a tall window or a spot
 *    not scanned, so it is only a question (doors.ts), unless the person marked it or the phone was carried through it.
 *  - Furniture: rough blocks, as high as what was seen there.
 */
import type { WorldPoint } from '../../types';
import { pointInPolygon } from '../../utils/geo';
import { EV, Ingest } from '../room/evidence';
import { reconstructRoom } from '../room/reconstruct';
import { RoomPlanFormatError, type RoomPlanCapture, type RPObject, type RPSurface } from './capture';
import { capturePlanes, PLANES_FORMAT } from './planes';

export const NET_FORMAT = 'wayfarer-net';
const DOOR_H = 2.05;
/** a doorway walked through but never seen open is drawn this wide (ASSUMED: a common door leaf) */
const WALKED_W = 0.9;

type Look = { at: number[]; hits: number[] };
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export const isNetFile = (raw: unknown): boolean => isObj(raw) && raw.format === NET_FORMAT;

/** the strongest level among heights (2 cm bins, two either side), or null when it has under `min` of them */
function level(hs: number[], min: number): number | null {
  const n = new Map<number, number>();
  for (const h of hs) { const b = Math.round(h / 0.02); n.set(b, (n.get(b) ?? 0) + 1); }
  let best: number | null = null, most = 0;
  for (const b of n.keys()) { let s = 0; for (let d = -2; d <= 2; d++) s += n.get(b + d) ?? 0; if (s > most) { most = s; best = b; } }
  return best !== null && most >= min ? best * 0.02 : null;
}

export function captureNet(raw: unknown): RoomPlanCapture {
  if (!isObj(raw) || raw.format !== NET_FORMAT) throw new RoomPlanFormatError('This is not a scan from WayFarer.');
  if (raw.version !== 1) throw new RoomPlanFormatError(`This scan is format ${String(raw.version)}; this version of the app reads format 1.`);
  // centimetres in the file, metres from here on
  const rooms = (Array.isArray(raw.rooms) ? raw.rooms.slice(0, 60) : []).map((r) => (isObj(r) && Array.isArray(r.looks) ? r.looks.slice(0, 2000) : [])
    .filter((l): l is Look => isObj(l) && Array.isArray(l.at) && l.at.length === 3 && l.at.every(fin) && Array.isArray(l.hits) && l.hits.length % 3 === 0 && l.hits.every(fin))
    .map((l) => ({ at: l.at.map((v) => v / 100), hits: l.hits.map((v) => v / 100) })));
  let floorY = fin(raw.floorY) ? raw.floorY : null;
  const problems: string[] = [];
  const corners: [number, number, number][][] = [];
  const openings: RPSurface[] = [];
  const objects: RPObject[] = [];
  const walks: { x: number; z: number }[][] = [];
  const heights: number[] = [];

  rooms.forEach((looks) => {
    if (!looks.length) return;
    const k = corners.length + 1;
    const ingest = new Ingest(Infinity);
    if (floorY !== null) ingest.floorY = floorY;
    for (const l of looks) {
      ingest.pose(l.at[0]!, l.at[2]!);
      for (let i = 0; i < l.hits.length; i += 3) ingest.point(l.at[0]!, l.at[1]!, l.at[2]!, l.hits[i]!, l.hits[i + 1]!, l.hits[i + 2]!);
    }
    ingest.settleFloor();
    floorY ??= ingest.floorY;
    walks.push(looks.map((l) => ({ x: l.at[0]!, z: l.at[2]! })));
    const r = reconstructRoom(ingest.evidence, { walkedShare: 0.15, squareWithinDeg: 15, cutFurniture: true });
    if (!r.ok) { problems.push(r.problem ?? 'The walls could not be worked out.'); return; }
    const y0 = floorY!;
    corners.push(withoutSpikes(r.polygon).map((p) => [p.x, y0, -p.y]));
    const points: [WorldPoint, number][] = looks.flatMap((l) => Array.from({ length: l.hits.length / 3 }, (_, i): [WorldPoint, number] => [{ x: l.hits[3 * i]!, y: -l.hits[3 * i + 2]! }, l.hits[3 * i + 1]! - y0]));
    for (const [, h] of points) if (h > 2 && h < 6) heights.push(h);
    r.openings.forEach((o, i) => openings.push(surface(`net-${k}-gap-${i + 1}`, { x: o.a.x, z: -o.a.y }, { x: o.b.x, z: -o.b.y }, y0)));
    r.obstacles.forEach((box, i) => {
      const [a, b, , d] = box as [WorldPoint, WorldPoint, WorldPoint, WorldPoint];
      const inside = points.filter(([p, h]) => h > EV.floorBandM && h < 2.2 && pointInPolygon(p, box)).map(([, h]) => h).sort((p, q) => p - q);
      const h = Math.max(0.3, inside[Math.floor(inside.length * 0.95)] ?? 0.75);
      const w = Math.hypot(b.x - a.x, b.y - a.y), dep = Math.hypot(d.x - a.x, d.y - a.y);
      const u = { x: (b.x - a.x) / w, z: -(b.y - a.y) / w }, c = { x: (b.x + d.x) / 2, z: -(b.y + d.y) / 2 };
      objects.push({ id: `net-${k}-block-${i + 1}`, category: 'object', w, h, d: dep, t: [u.x, 0, u.z, 0, 0, 1, 0, 0, -u.z, 0, u.x, 0, c.x, y0 + h / 2, c.z, 1], confidence: 'medium', story: 0 });
    });
  });
  if (!corners.length) throw new RoomPlanFormatError(problems[0] ?? 'The scan saw too little of the room. Walk round it once more, with the phone on the walls.');

  const top = level(heights, Math.max(40, heights.length * 0.15));
  const planes = Array.isArray(raw.planes) ? raw.planes : [];
  const hasCeiling = planes.some((p) => isObj(p) && p.kind === 'ceiling');
  const cap = capturePlanes({
    format: PLANES_FORMAT, version: 1, capturedAt: raw.capturedAt, device: raw.device, floorY, rooms: corners, doors: raw.doors,
    planes: top !== null && !hasCeiling ? [...planes, { id: 'net-ceiling', kind: 'ceiling', vertical: false, w: 2, h: 2, t: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, floorY! + top, 0, 1] }] : planes,
  });

  // doorways: what the person marked stays; a gap at the same place adds nothing
  const near = (s: RPSurface, x: number, z: number, d: number) => Math.hypot(s.t[12]! - x, s.t[14]! - z) < d;
  cap.openings = openings.filter((o) => !cap.doors.some((d) => near(d, o.t[12]!, o.t[14]!, Math.max(0.6, d.w / 2))));
  // carried through a wall: there is a doorway, seen open or not
  for (const at of crossings(walks.flat(), cap.walls)) {
    if (![...cap.doors, ...cap.openings].some((d) => near(d, at.x, at.z, Math.max(0.6, d.w / 2)))) {
      const w = WALKED_W / 2;
      cap.openings.push(surface(`net-walked-${cap.openings.length + 1}`, { x: at.x - at.u.x * w, z: at.z - at.u.z * w }, { x: at.x + at.u.x * w, z: at.z + at.u.z * w }, floorY!));
    }
    (cap.marks ??= []).push({ kind: 'walked', at: [at.x, floorY!, at.z] });
  }
  // furniture: the blocks of the net, and from ARKit's planes only what it missed
  const inBlock = (o: RPObject) => objects.some((b) => Math.abs(o.t[12]! - b.t[12]!) < (b.w + b.d) / 2.5 && Math.abs(o.t[14]! - b.t[14]!) < (b.w + b.d) / 2.5);
  cap.objects = [...objects, ...cap.objects.filter((o) => !inBlock(o))];
  return cap;
}

function surface(id: string, a: { x: number; z: number }, b: { x: number; z: number }, y0: number): RPSurface {
  const w = Math.hypot(b.x - a.x, b.z - a.z), u = { x: (b.x - a.x) / w, z: (b.z - a.z) / w };
  return { id, w, h: DOOR_H, d: 0, t: [u.x, 0, u.z, 0, 0, 1, 0, 0, -u.z, 0, u.x, 0, (a.x + b.x) / 2, y0 + DOOR_H / 2, (a.z + b.z) / 2, 1], confidence: 'medium', story: 0 };
}

/** The outline without needles: two walls meeting at under 30 degrees are a gap in the net, not a corner of a room. */
export function withoutSpikes(ring: WorldPoint[]): WorldPoint[] {
  const p = [...ring];
  for (let i = 0; i < p.length && p.length > 4; i++) {
    const a = p[(i + p.length - 1) % p.length]!, b = p[i]!, c = p[(i + 1) % p.length]!;
    const ux = a.x - b.x, uy = a.y - b.y, vx = c.x - b.x, vy = c.y - b.y;
    if ((ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1) > Math.cos(Math.PI / 6)) { p.splice(i, 1); i = -1; }
  }
  return p;
}

/** Where the walk went through a wall and on for at least half a metre (less is a wall drawn a little out of place). */
function crossings(walk: { x: number; z: number }[], walls: RPSurface[]): { x: number; z: number; u: { x: number; z: number } }[] {
  const out: { x: number; z: number; u: { x: number; z: number } }[] = [];
  for (const w of walls) {
    const u = { x: w.t[0]!, z: w.t[2]! }, n = { x: -u.z, z: u.x };
    const rel = walk.map((p) => ({ s: (p.x - w.t[12]!) * u.x + (p.z - w.t[14]!) * u.z, d: (p.x - w.t[12]!) * n.x + (p.z - w.t[14]!) * n.z }));
    for (let i = 1; i < rel.length; i++) {
      const p = rel[i - 1]!, q = rel[i]!;
      if (p.d * q.d >= 0 || Math.abs(p.d - q.d) > 2.5) continue;
      const s = p.s + ((q.s - p.s) * p.d) / (p.d - q.d);
      if (Math.abs(s) > w.w / 2) continue;
      const far = (from: number, step: number) => { let m = 0; for (let j = from; j >= 0 && j < rel.length && rel[j]!.d * rel[from]!.d > 0; j += step) m = Math.max(m, Math.abs(rel[j]!.d)); return m; };
      if (far(i, 1) < 0.5 || far(i - 1, -1) < 0.5) continue;
      out.push({ x: w.t[12]! + u.x * s, z: w.t[14]! + u.z * s, u });
    }
  }
  return out;
}
