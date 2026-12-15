/**
 * Is it a door, or a cupboard? RoomPlan takes cupboard fronts for doors now and then, and a cupboard taken for a way out is
 * the worst mistake an evacuation plan can hold. So a "door" RoomPlan reports counts only on evidence:
 *  - certain: the person said so, or the phone was carried through it;
 *  - not a door: a cupboard, fridge or the like stands in it; it starts above the floor; it is too low or too narrow to
 *    walk through; it stands open and the scan saw its back less than 0.8 m behind;
 *  - a door: open, and the scan saw 1.2 m or more behind it; or a full opening; or a room was scanned on both sides of it
 *    (convert.ts finds that out from the plan);
 *  - otherwise nobody can tell a shut door from a shut cupboard, so the review asks.
 * Thresholds are ASSUMED (no standard says what a cupboard is): 1.7 m is below any door leaf, 0.55 m narrower than one.
 */
import type { RoomPlanCapture, RPSurface } from './capture';

export const DOOR_RULES = { minHeightM: 1.7, minWidthM: 0.55, maxSillM: 0.3, throughM: 1.2, shallowM: 0.8, markM: 0.8, cupboardGapM: 0.35 };

export type DoorVerdict = 'door' | 'ask' | 'cupboard';
export interface DoorJudgement { verdict: DoorVerdict; why: string }

/** Furniture whose front can pass for a door. */
const CUPBOARDS: Record<string, string> = { storage: 'A cupboard', refrigerator: 'A fridge', oven: 'An oven', stove: 'A stove', dishwasher: 'A dishwasher', washerDryer: 'A washing machine', fireplace: 'A fireplace' };

export function judgeDoor(o: RPSurface, opening: boolean, cap: RoomPlanCapture, floorY: number): DoorJudgement {
  const answer = cap.answers?.[o.id];
  if (answer === 'door') return { verdict: 'door', why: 'You said it is a way through.' };
  if (answer === 'none') return { verdict: 'cupboard', why: 'You said it is not a way through.' };

  const R = DOOR_RULES;
  const [cx, cy, cz] = [o.t[12]!, o.t[13]!, o.t[14]!];
  // the nearest mark of each kind decides; the doorway's height does not matter
  const marked = (kinds: string[]) => (cap.marks ?? []).filter((m) => kinds.includes(m.kind)).map((m) => ({ kind: m.kind, d: Math.hypot(m.at[0] - cx, m.at[2] - cz) }))
    .filter((m) => m.d <= Math.max(R.markM, o.w / 2)).sort((a, b) => a.d - b.d)[0]?.kind;
  const said = marked(['exit', 'cupboard']);
  if (said === 'exit') return { verdict: 'door', why: 'Marked as a way out during the scan.' };
  if (said === 'cupboard') return { verdict: 'cupboard', why: 'Marked as not a door during the scan.' };
  if (marked(['walked'])) return { verdict: 'door', why: 'The phone was carried through it.' };

  const front = cupboardIn(o, cap);
  if (front) return { verdict: 'cupboard', why: `${front} stands in it.` };
  const sill = cy - o.h / 2 - floorY;
  if (sill > R.maxSillM) return { verdict: 'cupboard', why: `It starts ${sill.toFixed(1)} m above the floor.` };
  if (o.h < R.minHeightM) return { verdict: 'cupboard', why: `It is only ${o.h.toFixed(1)} m high.` };
  if (o.w < R.minWidthM) return { verdict: 'cupboard', why: `It is only ${Math.round(o.w * 100)} cm wide.` };
  if (o.beyondM !== undefined && o.beyondM >= R.throughM) return { verdict: 'door', why: `The scan saw ${o.beyondM.toFixed(1)} m through it.` };
  if (o.beyondM !== undefined && o.beyondM < R.shallowM && o.isOpen) return { verdict: 'cupboard', why: `It is open, and only ${Math.round(o.beyondM * 100)} cm deep.` };
  // a gap in a net made with the camera alone may be a tall window, or a spot not scanned
  if (opening && cap.sensor === 'camera') return { verdict: 'ask', why: 'The net has a gap here: a doorway, a tall window, or a spot that was not scanned.' };
  if (opening) return { verdict: 'door', why: 'An open way through the wall.' };
  return { verdict: 'ask', why: 'It was shut: a scan cannot tell a shut door from a shut cupboard.' };
}

/** The cupboard-like object standing across at least half of the doorway, close to its plane, if any. */
function cupboardIn(o: RPSurface, cap: RoomPlanCapture): string | null {
  const L = Math.hypot(o.t[0]!, o.t[2]!) || 1;
  const u = { x: o.t[0]! / L, z: o.t[2]! / L }, n = { x: -u.z, z: u.x };
  for (const f of cap.objects) {
    const name = CUPBOARDS[f.category];
    if (!name || f.h < 0.6) continue;
    const dx = f.t[12]! - o.t[12]!, dz = f.t[14]! - o.t[14]!;
    if (Math.abs(f.t[13]! - o.t[13]!) > (f.h + o.h) / 2) continue; // another floor
    // the object's half sizes along the doorway and across it
    const half = (d: { x: number; z: number }) => (Math.abs(f.t[0]! * d.x + f.t[2]! * d.z) * f.w + Math.abs(f.t[8]! * d.x + f.t[10]! * d.z) * f.d) / 2;
    const along = dx * u.x + dz * u.z, across = Math.abs(dx * n.x + dz * n.z);
    const hu = half(u);
    const overlap = Math.min(o.w / 2, along + hu) - Math.max(-o.w / 2, along - hu);
    if (overlap >= o.w / 2 && across - half(n) <= DOOR_RULES.cupboardGapM) return name;
  }
  return null;
}
