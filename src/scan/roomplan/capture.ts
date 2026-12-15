/**
 * SCAN-23 (B1). What the iPhone's RoomPlan capture hands to the app: the file the native plug-in writes
 * (ios/App/App/RoomPlanPlugin.swift) after a capture of one or more rooms, merged by RoomPlan's StructureBuilder.
 *
 * The plug-in writes this explicit format rather than RoomPlan's own Codable encoding, so that a change in how Apple
 * encodes its types cannot change what the app reads. Positions are RoomPlan's world frame: metres, y up, right-handed.
 * `t` is a surface's or object's 4x4 transform, column-major (16 numbers): its 4th column is the centre, its 1st column
 * the direction of the width. Every element keeps RoomPlan's identifier, so that a room captured again keeps its walls,
 * doors and rooms by id.
 *
 * Format version 1.
 */

export const ROOMPLAN_FORMAT = 'wayfarer-roomplan';
export const ROOMPLAN_VERSION = 1;

export type Confidence = 'low' | 'medium' | 'high';
type V3 = [number, number, number];

export interface RPRoom {
  id: string;
  /** the floor of the building, as RoomPlan numbers them (0 = the one the capture started on) */
  story: number;
  /** what RoomPlan took the room for (its section label, e.g. "bedroom"), if anything */
  label?: string;
  /** the floor's outline, world coordinates, if RoomPlan gave one */
  floor?: V3[];
}

export interface RPSurface {
  id: string;
  /** the room it was captured in, if known */
  room?: string;
  /** for doors, windows and openings: the wall they are in */
  parent?: string;
  story?: number;
  /** width, height and depth, metres (walls: depth 0) */
  w: number;
  h: number;
  d?: number;
  t: number[];
  confidence?: Confidence;
  /** doors only */
  isOpen?: boolean;
  /** set on curved walls: RoomPlan's arc, which is drawn as its chord */
  curved?: boolean;
  /** doors and openings: how far behind it the scan saw surfaces, m (absent: nothing was seen through it) */
  beyondM?: number;
}

/** What the person, or their walk, said about a doorway while scanning, by place (RoomPlan renames elements when it joins rooms). */
export interface RPMark {
  /** a way out; not a door at all; the phone was carried through it */
  kind: 'exit' | 'cupboard' | 'walked';
  at: V3;
}
export type DoorAnswer = 'door' | 'none';

export interface RPObject {
  id: string;
  room?: string;
  story?: number;
  /** RoomPlan's object category, e.g. "table", "sofa", "stairs" */
  category: string;
  w: number;
  h: number;
  d: number;
  t: number[];
  confidence?: Confidence;
}

export interface RoomPlanCapture {
  format: typeof ROOMPLAN_FORMAT;
  version: 1;
  /** ms since 1970 */
  capturedAt: number;
  /** e.g. "iPhone 15 Pro, iOS 18.2" */
  device?: string;
  /** set when this capture continued an earlier one (B4: the same phone, from a saved world map) */
  continues?: string;
  rooms: RPRoom[];
  walls: RPSurface[];
  doors: RPSurface[];
  windows: RPSurface[];
  openings: RPSurface[];
  objects: RPObject[];
  /** what measured it: LiDAR (RoomPlan), or the camera alone (ARKit surfaces and marked corners, see planes.ts) */
  sensor?: 'lidar' | 'camera';
  /** set when no ceiling was seen: the walls' height is the app's default */
  heightAssumed?: boolean;
  marks?: RPMark[];
  /** the answers given at the review, by door id */
  answers?: Record<string, DoorAnswer>;
}

export class RoomPlanFormatError extends Error {}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const ID = /^[A-Za-z0-9_.:-]{1,64}$/;
const MAX = 5000;

function surface(v: unknown, what: string, i: number): RPSurface {
  if (!isObj(v)) throw new RoomPlanFormatError(`${what} ${i + 1} is not an object.`);
  const { id, w, h, t } = v;
  if (typeof id !== 'string' || !ID.test(id)) throw new RoomPlanFormatError(`${what} ${i + 1} has no usable id.`);
  if (!fin(w) || !fin(h) || w < 0 || h < 0 || w > 500 || h > 100) throw new RoomPlanFormatError(`${what} ${i + 1} has no usable size.`);
  if (!Array.isArray(t) || t.length !== 16 || !t.every(fin) || t.some((x) => Math.abs(x) > 10_000)) throw new RoomPlanFormatError(`${what} ${i + 1} has no usable position.`);
  const s: RPSurface = { id: id.toLowerCase(), w, h, t: t as number[] };
  if (typeof v.room === 'string' && ID.test(v.room)) s.room = v.room.toLowerCase();
  if (typeof v.parent === 'string' && ID.test(v.parent)) s.parent = v.parent.toLowerCase();
  if (fin(v.story)) s.story = Math.round(v.story);
  if (fin(v.d) && v.d >= 0) s.d = v.d;
  if (v.confidence === 'low' || v.confidence === 'medium' || v.confidence === 'high') s.confidence = v.confidence;
  if (typeof v.isOpen === 'boolean') s.isOpen = v.isOpen;
  if (v.curved === true) s.curved = true;
  if (fin(v.beyondM) && v.beyondM >= 0) s.beyondM = v.beyondM;
  return s;
}

function list<T>(raw: Record<string, unknown>, key: string, what: string, f: (v: unknown, what: string, i: number) => T): T[] {
  const v = raw[key];
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new RoomPlanFormatError(`"${key}" is not a list.`);
  if (v.length > MAX) throw new RoomPlanFormatError(`More than ${MAX} ${key}: this is not a capture of rooms.`);
  return v.map((x, i) => f(x, what, i));
}

/** A RoomPlan capture file's content -> a checked capture. Throws RoomPlanFormatError with the reason if it is not one. */
export function parseCapture(raw: unknown): RoomPlanCapture {
  if (!isObj(raw) || raw.format !== ROOMPLAN_FORMAT) throw new RoomPlanFormatError('This is not a RoomPlan capture from WayFarer.');
  if (raw.version !== ROOMPLAN_VERSION) throw new RoomPlanFormatError(`This capture is format ${String(raw.version)}; this version of the app reads format ${ROOMPLAN_VERSION}.`);
  const rooms = list(raw, 'rooms', 'Room', (v, _w, i) => {
    if (!isObj(v) || typeof v.id !== 'string' || !ID.test(v.id)) throw new RoomPlanFormatError(`Room ${i + 1} has no usable id.`);
    const r: RPRoom = { id: v.id.toLowerCase(), story: fin(v.story) ? Math.round(v.story) : 0 };
    if (typeof v.label === 'string' && v.label.length <= 60) r.label = v.label;
    if (Array.isArray(v.floor) && v.floor.length >= 3 && v.floor.length <= 2000 && v.floor.every((p) => Array.isArray(p) && p.length === 3 && p.every(fin))) r.floor = v.floor as V3[];
    return r;
  });
  const objects = list(raw, 'objects', 'Object', (v, what, i) => {
    const s = surface(v, what, i);
    const o = v as Record<string, unknown>;
    return { ...s, category: typeof o.category === 'string' ? o.category.slice(0, 40) : 'object', d: s.d ?? 0 } as RPObject;
  });
  const cap: RoomPlanCapture = {
    format: ROOMPLAN_FORMAT,
    version: 1,
    capturedAt: fin(raw.capturedAt) ? raw.capturedAt : 0,
    rooms,
    walls: list(raw, 'walls', 'Wall', surface),
    doors: list(raw, 'doors', 'Door', surface),
    windows: list(raw, 'windows', 'Window', surface),
    openings: list(raw, 'openings', 'Opening', surface),
    objects,
  };
  if (typeof raw.device === 'string') cap.device = raw.device.slice(0, 120);
  if (typeof raw.continues === 'string' && raw.continues.length <= 64) cap.continues = raw.continues;
  if (raw.sensor === 'lidar' || raw.sensor === 'camera') cap.sensor = raw.sensor;
  if (raw.heightAssumed === true) cap.heightAssumed = true;
  const marks = list(raw, 'marks', 'Mark', (v) => v).filter((v): v is RPMark & Record<string, unknown> => isObj(v) && (v.kind === 'exit' || v.kind === 'cupboard' || v.kind === 'walked') && Array.isArray(v.at) && v.at.length === 3 && v.at.every(fin));
  if (marks.length) cap.marks = marks.map((m) => ({ kind: m.kind, at: m.at }));
  if (isObj(raw.answers)) {
    const a = Object.entries(raw.answers).filter((e): e is [string, DoorAnswer] => ID.test(e[0]) && (e[1] === 'door' || e[1] === 'none'));
    if (a.length) cap.answers = Object.fromEntries(a);
  }
  if (cap.walls.length === 0) throw new RoomPlanFormatError('The capture has no walls: scan again, sweeping the phone across every wall.');
  return cap;
}

/** The capture's floors (stories), with how many rooms and walls each has, lowest first. */
export function storiesOf(cap: RoomPlanCapture): { story: number; rooms: number; walls: number }[] {
  const s = new Map<number, { rooms: number; walls: number }>();
  const at = (k: number) => { let v = s.get(k); if (!v) { v = { rooms: 0, walls: 0 }; s.set(k, v); } return v; };
  for (const r of cap.rooms) at(r.story).rooms++;
  for (const w of cap.walls) at(w.story ?? 0).walls++;
  return [...s].map(([story, v]) => ({ story, ...v })).sort((a, b) => a.story - b.story);
}
