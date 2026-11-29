/**
 * EDIT-15. Rooms as objects. A room is the floor its walls enclose (found by `roomAt`); what the user says about it (its
 * name, use and height) is a record pinned to a point inside it. If deleting a wall merges two named rooms, the room
 * keeps the name of the record that is earlier in the list (the one named first); the other record is kept, so its
 * name comes back if the wall is put back.
 */
import type { Plan, RoomInfo, WorldPoint, WorldPolygon } from '../types';
import { pointInPolygon } from '../utils/geo';
import { OCCUPANCY_PRESETS, roomAt } from './model';
import { uid } from './tools';

export interface NamedRoom { info: RoomInfo; polygon: WorldPolygon; areaM2: number; perimeterM: number }

const cache = new WeakMap<Plan, NamedRoom[]>();

const perimeter = (q: WorldPolygon): number => q.reduce((s, p, i) => s + Math.hypot(q[(i + 1) % q.length]!.x - p.x, q[(i + 1) % q.length]!.y - p.y), 0);

/** Every room that has a record, once each (the first record of a room wins). */
export function namedRooms(plan: Plan): NamedRoom[] {
  const hit = cache.get(plan);
  if (hit) return hit;
  const out: NamedRoom[] = [];
  for (const info of plan.rooms ?? []) {
    if (out.some((r) => pointInPolygon(info.at, r.polygon))) continue; // that room already has its name
    const room = roomAt(plan, info.at);
    if (!room) continue;
    out.push({ info, polygon: room.polygon, areaM2: room.areaM2, perimeterM: perimeter(room.polygon) });
  }
  cache.set(plan, out);
  return out;
}

/** The room at a point: its outline, floor area and perimeter, and its record if it has one. */
export function roomInfoAt(plan: Plan, p: WorldPoint): { info: RoomInfo | null; polygon: WorldPolygon; areaM2: number; perimeterM: number } | null {
  const named = namedRooms(plan).find((r) => pointInPolygon(p, r.polygon));
  if (named) return named;
  const room = roomAt(plan, p);
  return room ? { info: null, polygon: room.polygon, areaM2: room.areaM2, perimeterM: perimeter(room.polygon) } : null;
}

/** Name the room at a point, or change what is known about it. */
export function setRoomInfo(plan: Plan, p: WorldPoint, patch: Partial<Omit<RoomInfo, 'id' | 'at'>>): Plan {
  const r = roomInfoAt(plan, p);
  if (!r) return plan;
  if (r.info) return { ...plan, rooms: (plan.rooms ?? []).map((x) => (x.id === r.info!.id ? { ...x, ...patch } : x)) };
  const n = (plan.rooms ?? []).length + 1;
  return { ...plan, rooms: [...(plan.rooms ?? []), { id: uid('room'), label: `Room ${n}`, ...patch, at: { ...p } }] };
}

/** Forget what is known about the room at a point (its walls stay). */
export function clearRoomInfo(plan: Plan, p: WorldPoint): Plan {
  const r = roomInfoAt(plan, p);
  return r?.info ? { ...plan, rooms: (plan.rooms ?? []).filter((x) => x.id !== r.info!.id) } : plan;
}

/** How many people a room's use suggests (a rule of thumb, never a code figure), or null without a use. */
export function suggestedPeople(use: string | undefined, areaM2: number): number | null {
  const preset = OCCUPANCY_PRESETS.find((o) => o.id === use);
  return preset && areaM2 > 0 ? Math.max(1, Math.round(areaM2 / preset.m2PerPerson)) : null;
}

