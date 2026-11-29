import { describe, expect, it } from 'vitest';
import { WEIDMANN } from '../../constants';
import { buildSimContext } from '../../engine/context';
import { fieldAt } from '../../engine/fields';
import { cellOfPoint } from '../../engine/grid';
import { rectWalls, vvPlan } from '../../engine/vv/build';
import { toNearestExit, walkingRoute } from '../measure';

// two rooms joined by a door at the middle of a partition; the only exit is on the far right
const plan = vvPlan({
  walls: { ...rectWalls(0, 0, 20, 8), part: [10, 0, 10, 8] },
  doors: [{ id: 'mid', wall: 'part', at: [10, 4], width: 1 }, { id: 'out', wall: 'w-right', at: [20, 4], width: 1.2 }],
  areas: [{ rect: [1, 1, 8, 7], people: 10 }],
});

describe('measurements (EDIT-23)', () => {
  it('the walking route goes through the door, not through the wall', () => {
    const r = walkingRoute(plan, { x: 8, y: 7 }, { x: 12, y: 7 })!;
    // round the upper jamb of the door (y = 4.5), keeping a body's clearance of about 0.25 m from it: corner at y = 4.25
    const viaJamb = 2 * Math.hypot(2, 2.75);
    expect(Math.abs(r - viaJamb) / viaJamb).toBeLessThan(0.03);
    expect(r).toBeGreaterThan(4.5); // far more than the 4 m straight through the wall
    // in the open the route is the straight line
    const open = walkingRoute(plan, { x: 2, y: 2 }, { x: 6, y: 5 })!;
    expect(Math.abs(open - 5) / 5).toBeLessThan(0.02);
    expect(walkingRoute(plan, { x: 2, y: 2 }, { x: 10, y: 7 })).toBeNull(); // inside a wall
  });

  it('the walk to the nearest exit is the engine’s own routing field at that point', () => {
    const p = { x: 3, y: 2 };
    const r = toNearestExit(plan, p)!;
    const ctx = buildSimContext(plan);
    const c = cellOfPoint(ctx.grid, p.x, p.y)!;
    const field = Math.min(...ctx.hazards.epochs[0]!.T.map((f) => fieldAt(f, ctx.grid, c.row * ctx.grid.cols + c.col)));
    expect(r.seconds).toBe(field);
    expect(r.metres).toBeCloseTo(field * WEIDMANN.v0, 9);
    expect(r.exit).toBe('Exit A');
    // at least the straight walk to the inner door's lower jamb and from there to the exit's
    expect(r.metres).toBeGreaterThan(Math.hypot(7, 1.5) + Math.hypot(10, 0));
  });
});
