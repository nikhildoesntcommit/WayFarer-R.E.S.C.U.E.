/**
 * EDIT-23. What the Measure tool reads from the plan: the walking route between two points and the walk to the nearest
 * exit, both from the engine's own grid and solver, so a measurement says what the simulation will use.
 */
import { WEIDMANN } from '../constants';
import { exitNames } from '../analysis/analyse';
import { buildSimContext } from '../engine/context';
import { fieldAt } from '../engine/fields';
import { fastMarchingFlat } from '../engine/fmm';
import { cellOfPoint } from '../engine/grid';
import type { SimContext } from '../engine/simTypes';
import type { Plan, WorldPoint } from '../types';

const contexts = new WeakMap<Plan, SimContext | null>();
function contextOf(plan: Plan): SimContext | null {
  if (!contexts.has(plan)) { let c: SimContext | null = null; try { c = buildSimContext(plan); } catch { c = null; } contexts.set(plan, c); }
  return contexts.get(plan)!;
}

const cellIdx = (ctx: SimContext, p: WorldPoint): number => {
  const c = cellOfPoint(ctx.grid, p.x, p.y);
  return c && ctx.grid.walk[c.row * ctx.grid.cols + c.col] ? c.row * ctx.grid.cols + c.col : -1;
};

/** Length (m) of the shortest walking route from a to b round walls and furniture; null when either is not on open floor or b cannot be reached. */
export function walkingRoute(plan: Plan, a: WorldPoint, b: WorldPoint): number | null {
  const ctx = contextOf(plan);
  if (!ctx) return null;
  const ia = cellIdx(ctx, a);
  const ib = cellIdx(ctx, b);
  if (ia < 0 || ib < 0) return null;
  const g = ctx.grid;
  const D = fastMarchingFlat(g.walk, g.rows, g.cols, [ib], 1, g.metresPerCell, g.links, undefined, { diag: g.diag, scheme: 'multi2' });
  const v = fieldAt(D, g, ia);
  return Number.isFinite(v) ? v : null;
}

/** The engine's routing field at a point: free walking time to the nearest open exit, its distance at walking speed, and which exit. */
export function toNearestExit(plan: Plan, p: WorldPoint): { seconds: number; metres: number; exit: string } | null {
  const ctx = contextOf(plan);
  if (!ctx) return null;
  const i = cellIdx(ctx, p);
  if (i < 0) return null;
  const T = ctx.hazards.epochs[0]!.T;
  let best = Infinity;
  let e = -1;
  T.forEach((f, k) => { const v = fieldAt(f, ctx.grid, i); if (v < best) { best = v; e = k; } });
  if (e < 0 || !Number.isFinite(best)) return null;
  return { seconds: best, metres: best * WEIDMANN.v0, exit: exitNames(plan)[ctx.exitIds[e]!] ?? 'an exit' };
}
