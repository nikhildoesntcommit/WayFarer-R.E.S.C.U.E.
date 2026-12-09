/**
 * RES-17 (A5). What the 3-D view draws over the building from a result: routes, exits and the smoke. Read from the
 * plan and the result only; nothing is simulated again, and nothing is written back.
 *
 * - Routes: from each people area, the way down the routing field to the exit most of its people used in the result
 *   (the field the simulation's people follow at the start, before any jam; a guide to the way, not anyone's path).
 * - Smoke: the cells the modelled smoke front has reached by a given time (V3 fire model). The model follows how far the
 *   smoke spreads over the floor plan, not how deep the layer is, so the view draws it as a sheet under the ceiling.
 */
import { buildSimContext } from '../engine/context';
import type { Grid } from '../engine/grid';
import { peopleSources } from '../utils/sources';
import { polygonCentroid } from '../utils/geo';
import type { Plan, SimulationResult, WorldPoint } from '../types';

type GridFrame = Pick<Grid, 'rows' | 'cols' | 'metresPerCell' | 'originX' | 'originY' | 'walk'>;

const centre = (g: GridFrame, i: number): WorldPoint => ({ x: g.originX + ((i % g.cols) + 0.5) * g.metresPerCell, y: g.originY + (Math.floor(i / g.cols) + 0.5) * g.metresPerCell });

/** The walkable cell nearest a point (a ring search out to `maxCells`), or -1. */
export function nearestWalkable(g: GridFrame, p: WorldPoint, maxCells = 20): number {
  const c0 = Math.floor((p.x - g.originX) / g.metresPerCell), r0 = Math.floor((p.y - g.originY) / g.metresPerCell);
  for (let d = 0; d <= maxCells; d++) {
    let best = -1, bestD = Infinity;
    for (let r = r0 - d; r <= r0 + d; r++) for (let c = c0 - d; c <= c0 + d; c++) {
      if (Math.max(Math.abs(r - r0), Math.abs(c - c0)) !== d || r < 0 || c < 0 || r >= g.rows || c >= g.cols) continue;
      const i = r * g.cols + c;
      if (!g.walk[i]) continue;
      const q = centre(g, i), dd = Math.hypot(q.x - p.x, q.y - p.y);
      if (dd < bestD) { bestD = dd; best = i; }
    }
    if (best >= 0) return best;
  }
  return -1;
}

/**
 * Steepest descent on a travel-time field from a cell to where the field is lowest (the exit), over the eight
 * neighbours: the cell centres passed, thinned to every `every`-th. Stops where no neighbour is lower.
 */
export function descend(T: Float32Array, g: GridFrame, start: number, every = 2): WorldPoint[] {
  const out: WorldPoint[] = [];
  let i = start;
  const seen = new Set<number>();
  for (let step = 0; step < g.rows * g.cols && Number.isFinite(T[i]!); step++) {
    if (step % every === 0) out.push(centre(g, i));
    seen.add(i);
    const r = Math.floor(i / g.cols), c = i % g.cols;
    let next = -1, best = T[i]!;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      if (!dr && !dc) continue;
      const rr = r + dr, cc = c + dc;
      if (rr < 0 || cc < 0 || rr >= g.rows || cc >= g.cols) continue;
      const j = rr * g.cols + cc;
      if (!g.walk[j] || seen.has(j)) continue;
      if (T[j]! < best - 1e-9) { best = T[j]!; next = j; }
    }
    if (next < 0) break;
    i = next;
  }
  if (out.length && seen.size) { const last = centre(g, i); const l = out[out.length - 1]!; if (l.x !== last.x || l.y !== last.y) out.push(last); }
  return out;
}

export interface Route { from: string; exitId: string; points: WorldPoint[] }

/** For each people area, the way to the exit most of its people used (by the result), down that exit's routing field. */
export function areaRoutes(plan: Plan, result: SimulationResult): Route[] {
  let ctx;
  try { ctx = buildSimContext(plan); } catch { return []; }
  const epoch = ctx.hazards.epochs[0]!;
  const out: Route[] = [];
  for (const cl of peopleSources(plan)) {
    if (cl.people <= 0) continue;
    const share = result.clusterExitShare?.[cl.id];
    let exitId = '';
    let top = -1;
    if (share) for (const [id, v] of Object.entries(share)) if (v > top) { top = v; exitId = id; }
    const k = ctx.exitIds.indexOf(exitId);
    if (k < 0) continue;
    const at = cl.hotspot ? cl.hotspot.at : polygonCentroid(cl.polygonWorld);
    const start = nearestWalkable(ctx.grid, at);
    if (start < 0) continue;
    const points = descend(epoch.T[k]!, ctx.grid, start);
    if (points.length >= 2) out.push({ from: cl.id, exitId, points });
  }
  return out;
}

export interface SmokeSheet { frame: GridFrame; reached: Uint8Array; cells: number }

/** Per plan: the grid and the earliest time any fire's smoke reaches each cell (Infinity = never), computed once. */
const firstSmoke = new WeakMap<Plan, { frame: GridFrame; at: Float32Array } | null>();
function smokeTimes(plan: Plan): { frame: GridFrame; at: Float32Array } | null {
  if (firstSmoke.has(plan)) return firstSmoke.get(plan)!;
  let out: { frame: GridFrame; at: Float32Array } | null = null;
  if (plan.hazards.some((h) => h.kind === 'fire_origin')) {
    try {
      const ctx = buildSimContext(plan);
      const at = new Float32Array(ctx.grid.rows * ctx.grid.cols).fill(Infinity);
      for (const f of ctx.hazards.fires) for (let i = 0; i < at.length; i++) at[i] = Math.min(at[i]!, f.smokeAt[i]!);
      out = { frame: ctx.grid, at };
    } catch { out = null; }
  }
  firstSmoke.set(plan, out);
  return out;
}

/** The cells the modelled smoke has reached `tS` seconds after the alarm, or null when the plan has no fire. */
export function smokeAt(plan: Plan, tS: number): SmokeSheet | null {
  const st = smokeTimes(plan);
  if (!st) return null;
  const reached = new Uint8Array(st.at.length);
  let cells = 0;
  for (let i = 0; i < reached.length; i++) if (st.at[i]! <= tS) { reached[i] = 1; cells++; }
  return { frame: st.frame, reached, cells };
}
