/**
 * The margin against fire: available safe egress time less required safe egress time (ASET - RSET), room by room.
 * Available: until smoke is down to head height in the room, or its layer is hot enough to burn the people below it (engine/fire.ts).
 * Required: until the last person who started in that room is out of the building, at the 95th percentile over trials.
 */
import type { SimContext } from '../engine/simTypes';
import type { SimulationResult } from '../types';

export interface RoomMargin { space: number; availableS: number; requiredS: number; marginS: number }

/** The rooms people start in and smoke reaches, tightest margin first; null when the plan has no fire. */
export function fireMargins(ctx: Pick<SimContext, 'hazards'>, result: SimulationResult): RoomMargin[] | null {
  const fires = ctx.hazards.fires;
  if (fires.length === 0) return null;
  const out: RoomMargin[] = [];
  for (const r of result.byRoom ?? []) {
    let availableS = Infinity;
    for (const f of fires) availableS = Math.min(availableS, f.untenableAt[r.space] ?? Infinity);
    if (availableS === Infinity || !Number.isFinite(r.lastP95)) continue;
    out.push({ space: r.space, availableS, requiredS: r.lastP95, marginS: availableS - r.lastP95 });
  }
  return out.sort((a, b) => a.marginS - b.marginS);
}
