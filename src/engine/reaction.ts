import { PRE_MOVEMENT, RESPONSE_PRESETS, type ResponsePreset } from '../constants';
import type { Grid } from './grid';
import { spacesOf } from './spaces';

/** Median time (s) a room of this floor area takes to start leaving, before each person's own delay. */
export function roomReactionS(response: ResponsePreset | undefined, areaM2: number): number {
  const { factor } = RESPONSE_PRESETS[response ?? 'typical'] ?? RESPONSE_PRESETS.typical;
  return factor * (PRE_MOVEMENT.roomBaseS + PRE_MOVEMENT.roomPerMetreS * Math.sqrt(Math.max(0, areaM2)));
}

const cache = new WeakMap<Grid, Float64Array>();

/** Walkable floor (m²) of every space of a grid, worked out once per grid. */
export function spaceAreas(grid: Grid): Float64Array {
  let areas = cache.get(grid);
  if (!areas) {
    const { spaceOf, count } = spacesOf(grid);
    areas = new Float64Array(count);
    for (const s of spaceOf) if (s >= 0) areas[s] = areas[s]! + grid.metresPerCell * grid.metresPerCell;
    cache.set(grid, areas);
  }
  return areas;
}

/** How much sooner than the rest of their room somebody sets off who is this far (m) from a danger: they see it first. */
export const hazardLeadS = (distanceM: number): number => PRE_MOVEMENT.hazardLeadS * Math.max(0, 1 - distanceM / PRE_MOVEMENT.hazardReachM);
