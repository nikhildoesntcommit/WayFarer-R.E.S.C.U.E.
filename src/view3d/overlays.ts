/**
 * RES-17 (A5). What the 3-D view draws over the building from a result: routes, exits and the smoke. Read from the
 * plan and the result only; nothing is simulated again, and nothing is written back.
 *
 * - Routes: from each people area, the way down the routing field to the exit most of its people used in the result
 *   (the field the simulation's people follow at the start, before any jam; a guide to the way, not anyone's path).
 * - Smoke: the underside of each room's smoke layer at a given time, at the height the fire model gives it.
 */
import { FIRE } from '../constants';
import { buildSimContext } from '../engine/context';
import { flameRadius, heatNow } from '../engine/fire';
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

/** The underside of the smoke in one room at one moment. */
export interface SmokeSheet { space: number; heightM: number; reached: Uint8Array }
export interface Smoke { frame: GridFrame; sheets: SmokeSheet[]; cells: number; fires: { x: number; y: number; flameM: number }[] }

/** The smoke and flames `tS` seconds after the start, or null when the plan has no fire. */
export function smokeAt(plan: Plan, tS: number): Smoke | null {
  if (!plan.hazards.some((h) => h.kind === 'fire_origin')) return null;
  let ctx;
  try { ctx = buildSimContext(plan); } catch { return null; }
  const sheets = new Map<number, SmokeSheet>();
  let cells = 0;
  for (const f of ctx.hazards.fires) {
    const k = Math.min(FIRE.maxSmokeTimeS, Math.floor(tS - f.activeAt));
    if (k < 0) continue;
    for (let i = 0; i < f.ceilingAt.length; i++) {
      if (f.ceilingAt[i]! > tS) continue;
      const s = f.spaceOf[i]!;
      let sheet = sheets.get(s);
      if (!sheet) { sheet = { space: s, heightM: Infinity, reached: new Uint8Array(f.ceilingAt.length) }; sheets.set(s, sheet); }
      sheet.heightM = Math.min(sheet.heightM, f.layers[s]!.heightM[k]!);
      if (!sheet.reached[i]) { sheet.reached[i] = 1; cells++; }
    }
  }
  const fires = ctx.hazards.fires.filter((f) => tS >= f.activeAt).map((f) => ({ x: f.x, y: f.y, flameM: Math.max(0.15, flameRadius(heatNow(f, tS))) }));
  return { frame: ctx.grid, sheets: [...sheets.values()], cells, fires };
}
