import { describe, expect, it } from 'vitest';
import { CSM } from '../../constants';
import { fastMarchingFlat } from '../fmm';
import { rasterize } from '../grid';
import { exactPathLength } from '../vv/geodesic';
import { measureRouting, routingCases } from '../vv/routing';
import { rectWalls, vvPlan } from '../vv/build';

/**
 * ENG-05 and the release gate "routing path length: error under 1.5 % on 20 analytic cases".
 * The reference is the shortest path for a walker whose centre keeps the model's own wall clearance
 * (CSM.wallBodyRadiusM) from every solid edge; the comparison with a point walker is reported in VALIDATION.md as well.
 */
describe('routing path length against exact shortest paths (ENG-05)', () => {
  const cases = routingCases();

  it('there are 20 cases', () => {
    expect(cases.length).toBe(20);
    expect(new Set(cases.map((c) => c.id)).size).toBe(20);
  });

  it('every case is within 1.5 % of the exact length', () => {
    for (const c of cases) {
      const r = measureRouting(c, {}, CSM.wallBodyRadiusM);
      expect(Number.isFinite(r.exactM) && Number.isFinite(r.solverM), `${c.id} has a path`).toBe(true);
      expect(Math.abs(r.errorPct), `${c.id}: solver ${r.solverM.toFixed(2)} m, exact ${r.exactM.toFixed(2)} m`).toBeLessThan(1.5);
    }
  });

  it('the version 4 solver did not meet that on most cases with a bend (so the test can tell the difference)', () => {
    const over = cases.filter((c) => Math.abs(measureRouting(c, { scheme: 'first', diag: undefined }, CSM.wallBodyRadiusM).errorPct) >= 1.5);
    expect(over.length).toBeGreaterThanOrEqual(8);
  });
});

describe('the exact reference itself', () => {
  it('is the straight line when nothing is in the way, and the hand-calculated length round a wall end', () => {
    const plan = vvPlan({ walls: { ...rectWalls(0, 0, 30, 20), fin: [15, 0, 15, 12] }, doors: [{ id: 'exit-A', wall: 'w-right', at: [30, 10], width: 1.2 }] });
    const g = rasterize(plan);
    expect(exactPathLength(g.solid.edges, { x: 5, y: 16 }, { x: 25, y: 17 })).toBeCloseTo(Math.hypot(20, 1), 6);
    // round the end of the 0.2 m thick wall, whose end face is at y = 12: via its two end corners (14.9, 12) and (15.1, 12)
    const hand = Math.hypot(14.9 - 5, 12 - 4) + 0.2 + Math.hypot(25 - 15.1, 12 - 4);
    expect(exactPathLength(g.solid.edges, { x: 5, y: 4 }, { x: 25, y: 4 })).toBeCloseTo(hand, 2);
    // with a clearance the path is longer, by less than the clearance times a few
    const withBody = exactPathLength(g.solid.edges, { x: 5, y: 4 }, { x: 25, y: 4 }, 0.15);
    expect(withBody).toBeGreaterThan(hand);
    expect(withBody).toBeLessThan(hand + 0.6);
  });

  it('a diagonal step is never taken through a wall', () => {
    // a wall one cell thick with a single diagonal "gap" between two wall ends that touch at a corner
    const rows = 6, cols = 6;
    const walk = new Uint8Array(rows * cols).fill(1);
    for (let i = 0; i < 6; i++) walk[i * cols + (5 - i)] = 0;
    const diag = new Uint8Array(rows * cols); // geometry says every diagonal is open: the cells still block it
    const T = fastMarchingFlat(walk, rows, cols, [0], 1, 1, undefined, undefined, { diag });
    expect(T[5 * cols + 5]).toBe(Infinity);
  });
});
