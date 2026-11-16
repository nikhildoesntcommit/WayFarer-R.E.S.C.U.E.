/**
 * ENG-05. How far off is the routing solver's path length? Twenty geometries whose shortest path can be worked out
 * exactly (open floor at several angles, round a wall end, through a door, round a block, along a U-shaped corridor,
 * through two offset doors, round the inside of an L). The solver runs on the real grid of the real plan; the reference
 * is the independent visibility-graph method in geodesic.ts.
 */
import type { Plan, WorldPoint } from '../../types';
import { fastMarchingFlat, type MarchOptions } from '../fmm';
import { cellCentre, cellOfPoint, rasterize } from '../grid';
import { exactPathLength } from './geodesic';
import { outlineWalls, rectWalls, vvPlan, type Seg } from './build';

export interface RoutingCase { id: string; what: string; plan: Plan; from: [number, number]; to: [number, number] }

const hall = (extra: Record<string, Seg> = {}, doors: { id: string; wall: string; at: [number, number]; width: number }[] = []): Plan =>
  vvPlan({ walls: { ...rectWalls(0, 0, 30, 20), ...extra }, doors: [{ id: 'exit-A', wall: 'w-right', at: [30, 10], width: 1.2 }, ...doors] });

export function routingCases(): RoutingCase[] {
  const open = vvPlan({ walls: rectWalls(0, 0, 40, 30), doors: [{ id: 'exit-A', wall: 'w-right', at: [40, 15], width: 1.2 }] });
  const wallEnd = hall({ fin: [15, 0, 15, 12] });
  const door = hall({ part: [15, 0, 15, 20] }, [{ id: 'd1', wall: 'part', at: [15, 10], width: 1.2 }]);
  const block = hall({ ...rectWalls(12, 6, 18, 14, 'blk') });
  const uCorridor = vvPlan({
    walls: outlineWalls([[0, 0], [20, 0], [20, 10], [0, 10], [0, 8], [18, 8], [18, 2], [0, 2]]),
    doors: [{ id: 'exit-A', wall: 'o-3', at: [0, 9], width: 1.2 }],
  });
  const twoDoors = hall({ p1: [10, 0, 10, 20], p2: [20, 0, 20, 20] }, [{ id: 'd1', wall: 'p1', at: [10, 4], width: 1.2 }, { id: 'd2', wall: 'p2', at: [20, 16], width: 1.2 }]);
  const ell = vvPlan({
    walls: outlineWalls([[0, 0], [24, 0], [24, 8], [8, 8], [8, 20], [0, 20]]),
    doors: [{ id: 'exit-A', wall: 'o-1', at: [24, 4], width: 1.2 }],
  });
  const C = (id: string, what: string, plan: Plan, from: [number, number], to: [number, number]): RoutingCase => ({ id, what, plan, from, to });
  return [
    C('open-0', 'open floor, along the grid', open, [5, 5], [35, 5]),
    C('open-14', 'open floor, 14 degrees to the grid', open, [5, 5], [33, 12]),
    C('open-27', 'open floor, 27 degrees', open, [5, 5], [33, 19]),
    C('open-37', 'open floor, 37 degrees', open, [5, 5], [33, 26]),
    C('open-45', 'open floor, 45 degrees', open, [5, 5], [27, 27]),
    C('open-63', 'open floor, 63 degrees', open, [5, 3], [17, 27]),
    C('wall-end-far', 'round the end of a wall, far side', wallEnd, [5, 4], [25, 4]),
    C('wall-end-near', 'round the end of a wall, target close behind it', wallEnd, [5, 4], [17, 6]),
    C('wall-end-clear', 'past the end of a wall in a straight line', wallEnd, [5, 16], [25, 17]),
    C('door-straight', 'through a door in line with it', door, [4, 10], [26, 10]),
    C('door-oblique', 'through a door, start and end well to either side', door, [4, 3], [26, 17]),
    C('door-same-side', 'through a door and back down the other side', door, [12, 3], [18, 3]),
    C('block-through', 'round a 6 m by 8 m block, target straight behind it', block, [5, 10], [25, 10]),
    C('block-offset', 'round a block, target off to one side', block, [5, 10], [25, 16]),
    C('block-graze', 'past the corner of a block', block, [5, 3], [22, 15]),
    C('u-corridor', 'along a U-shaped corridor 2 m wide (two right-angle turns)', uCorridor, [1, 1], [1, 9]),
    C('u-corridor-half', 'half-way round the U', uCorridor, [3, 1], [19, 6]),
    C('two-doors', 'through two doors 12 m out of line', twoDoors, [3, 16], [27, 4]),
    C('ell-inside', 'round the inside corner of an L-shaped room', ell, [4, 17], [21, 4]),
    C('ell-shallow', 'round the corner of an L, shallow angle', ell, [6, 12], [14, 6]),
  ];
}

export interface RoutingResult { id: string; what: string; exactM: number; solverM: number; errorPct: number }

export function measureRouting(c: RoutingCase, opts: MarchOptions = {}, clearanceM = 0): RoutingResult {
  const g = rasterize(c.plan);
  const cellAt = (p: [number, number]): { idx: number; at: WorldPoint } => {
    const cell = cellOfPoint(g, p[0], p[1]);
    if (!cell) throw new Error(`routing case ${c.id}: point outside the grid`);
    const idx = cell.row * g.cols + cell.col;
    return { idx, at: cellCentre(g, idx) };
  };
  const a = cellAt(c.from);
  const b = cellAt(c.to);
  const T = fastMarchingFlat(g.walk, g.rows, g.cols, [a.idx], 1, g.metresPerCell, g.links, undefined, { diag: g.diag, ...opts });
  const exactM = exactPathLength(g.solid.edges, a.at, b.at, clearanceM);
  const solverM = T[b.idx]!;
  return { id: c.id, what: c.what, exactM, solverM, errorPct: ((solverM - exactM) / exactM) * 100 };
}

/** Wall-clock cost of one field on a 360 by 360 grid (the largest the app builds), for the speed comparison. */
export function solverCostMs(scheme: MarchOptions['scheme'], repeats = 5): number {
  const rows = 360;
  const cols = 360;
  const walk = new Uint8Array(rows * cols).fill(1);
  const t0 = performance.now();
  for (let k = 0; k < repeats; k++) fastMarchingFlat(walk, rows, cols, [180 * cols + 3], 1, 0.25, undefined, undefined, { scheme });
  return (performance.now() - t0) / repeats;
}
