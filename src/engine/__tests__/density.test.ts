import { describe, expect, it } from 'vitest';
import { CROWD } from '../../constants';
import { SeededRandom } from '../../utils/seeds';
import { buildSimContext, sampleAgents, simulateRun } from '../agents';
import { createDensitySampler, levelOfService, newDensityRecord } from '../density';
import { runMonteCarloSync } from '../pipeline';
import { PLAIN, rectWalls, vvPlan } from '../vv/build';

const room = (w: number, h: number, people: number, door = 1.0) =>
  vvPlan({ walls: rectWalls(0, 0, w, h), doors: [{ id: 'exit-A', wall: 'w-right', at: [w, h / 2], width: door }], areas: [{ rect: [0.5, 0.5, w * 0.7, h - 0.5], people }] });

const max = (a: ArrayLike<number>): number => { let m = 0; for (let i = 0; i < a.length; i++) if (a[i]! > m) m = a[i]!; return m; };
const sum = (a: ArrayLike<number>): number => { let s = 0; for (let i = 0; i < a.length; i++) if (Number.isFinite(a[i]!)) s += a[i]!; return s; };

describe('Voronoi density (ENG-08)', () => {
  it('a uniform crowd reads its true density everywhere, including beside the walls (within 3 %)', () => {
    // 14 by 14 people 0.7 m apart fill a room whose wall faces are 9.8 m apart: every person owns exactly 0.49 m²
    const ctx = buildSimContext(room(10, 10, 196));
    const N = 196;
    const x = new Float64Array(N);
    const y = new Float64Array(N);
    const still = new Float32Array(N);
    for (let k = 0; k < N; k++) { x[k] = 0.1 + 0.35 + (k % 14) * 0.7; y[k] = 0.1 + 0.35 + Math.floor(k / 14) * 0.7; }
    const s = createDensitySampler(ctx.grid, N);
    const rec = newDensityRecord(ctx.grid.rows * ctx.grid.cols, N);
    s.sample(new Uint8Array(N).fill(1), x, y, still, still, 1, rec);
    const expected = 1 / 0.49;
    for (let k = 0; k < N; k++) {
      // the two people in front of the open exit door also own the floor of the doorway: they are the only exception
      const atDoor = x[k]! > 9 && Math.abs(y[k]! - 5) < 0.8;
      if (!atDoor) expect(Math.abs(1 / s.area[k]! - expected) / expected, `person ${k} at ${x[k]}, ${y[k]}`).toBeLessThan(0.03);
    }
    // and the map: every floor cell away from the door reads the same density
    const g = ctx.grid;
    for (let i = 0; i < rec.peak.length; i++) {
      if (!g.walk[i]) continue;
      const cx = g.originX + ((i % g.cols) + 0.5) * g.metresPerCell;
      const cy = g.originY + (Math.floor(i / g.cols) + 0.5) * g.metresPerCell;
      if (cx < 0.15 || cx > 9.0 || cy < 0.15 || cy > 9.85) continue;
      expect(Math.abs(rec.peak[i]! - expected) / expected, `cell at ${cx}, ${cy}`).toBeLessThan(0.03);
    }
  });

  it('somebody alone owns the cut-off circle; beside a wall they own the part of it on their side', () => {
    const ctx = buildSimContext(room(10, 10, 1));
    const s = createDensitySampler(ctx.grid, 2);
    const rec = newDensityRecord(ctx.grid.rows * ctx.grid.cols, 2);
    const still = new Float32Array(2);
    // one person in the middle, one 0.3 m from the left wall face (x = 0.1), far apart
    s.sample(new Uint8Array([1, 1]), new Float64Array([5, 0.4]), new Float64Array([5, 2.5]), still, still, 1, rec);
    const circle = Math.PI * CROWD.cutoffM * CROWD.cutoffM;
    expect(Math.abs(s.area[0]! - circle) / circle).toBeLessThan(0.005);
    const d = 0.3;
    const segment = Math.acos(d) - d * Math.sqrt(1 - d * d); // part of a unit circle beyond a line 0.3 from its centre
    expect(Math.abs(s.area[1]! - (circle - segment)) / (circle - segment)).toBeLessThan(0.03);
  });

  it('levels of service run from A (free) to F', () => {
    expect(levelOfService(0.1)).toBe(0);
    expect(levelOfService(0.5)).toBe(2);
    expect(levelOfService(2.0)).toBe(4);
    expect(levelOfService(3.0)).toBe(5);
    for (let k = 1; k < CROWD.losUpper.length; k++) expect(CROWD.losUpper[k]!).toBeGreaterThan(CROWD.losUpper[k - 1]!);
  });

  it('in a queue the density is that of a packed crowd, never that of overlapping bodies', () => {
    const ctx = buildSimContext(room(12, 12, 300));
    const r = simulateRun(ctx, sampleAgents(ctx, new SeededRandom(3), PLAIN), PLAIN);
    // 0.2 m body radius: people standing shoulder to shoulder in a square pattern are 6.25 per m², hexagonally packed 7.2
    expect(r.density.peakDensity).toBeGreaterThan(4);
    expect(r.density.peakDensity).toBeLessThan(9);
    // most of the waiting is spent at level of service F, as it is in a real queue at a door
    const los = r.density.losPersonS;
    expect(los[5]!).toBeGreaterThan(0.6 * sum(los));
  });
});

describe('where each person\'s time went (ANL-01)', () => {
  it('reacting, walking freely and being delayed add up to the evacuation time of every person, in every trial', () => {
    const plan = vvPlan({
      walls: rectWalls(0, 0, 14, 10),
      doors: [{ id: 'exit-A', wall: 'w-right', at: [14, 5], width: 1.0 }, { id: 'exit-B', wall: 'w-top', at: [3, 10], width: 0.9 }],
      areas: [{ rect: [0.5, 0.5, 10, 9.5], people: 150 }],
    });
    const ctx = buildSimContext(plan);
    for (const seed of [1, 2, 3]) {
      const r = simulateRun(ctx, sampleAgents(ctx, new SeededRandom(seed)), {});
      const parts: number[] = [];
      for (let i = 0; i < r.timeline.react.length; i++) {
        const t = r.timeline.react[i]! + r.timeline.free[i]! + r.timeline.delayed[i]!;
        if (Number.isFinite(t)) {
          parts.push(t);
          expect(r.timeline.react[i]!).toBeGreaterThanOrEqual(0);
          expect(r.timeline.free[i]!).toBeGreaterThanOrEqual(0);
          expect(r.timeline.delayed[i]!).toBeGreaterThanOrEqual(-1e-3);
        }
      }
      const times = r.evacuationTimes.slice().sort((a, b) => a - b);
      parts.sort((a, b) => a - b);
      expect(parts.length).toBe(times.length);
      for (let k = 0; k < times.length; k++) expect(Math.abs(parts[k]! - times[k]!)).toBeLessThan(2e-3);
    }
  });

  it('somebody alone is hardly delayed; a crowd at one door mostly is; and the delay map accounts for it', () => {
    const alone = buildSimContext(room(40, 4, 1, 3.6));
    const a = simulateRun(alone, sampleAgents(alone, new SeededRandom(1), PLAIN), PLAIN);
    expect(a.timeline.delayed[0]!).toBeLessThan(1.5);
    expect(a.timeline.free[0]!).toBeGreaterThan(5);

    const ctx = buildSimContext(room(12, 12, 300));
    const r = simulateRun(ctx, sampleAgents(ctx, new SeededRandom(3), PLAIN), PLAIN);
    const delayed = sum(r.timeline.delayed);
    expect(delayed / 300).toBeGreaterThan(60);
    expect(sum(r.timeline.free) / 300).toBeLessThan(12); // nobody starts more than about 14 m from the door
    // the map of where time was lost is measured step by step; the per-person figure is exact. They agree within 15 %
    expect(Math.abs(sum(r.delayCell) - delayed) / delayed).toBeLessThan(0.15);
    // the time is lost in front of the door: the worst cell is within 3 m of it
    let worst = 0;
    for (let i = 0; i < r.delayCell.length; i++) if (r.delayCell[i]! > r.delayCell[worst]!) worst = i;
    const g = ctx.grid;
    const wx = g.originX + ((worst % g.cols) + 0.5) * g.metresPerCell;
    const wy = g.originY + (Math.floor(worst / g.cols) + 0.5) * g.metresPerCell;
    expect(Math.hypot(wx - 12, wy - 6)).toBeLessThan(3);
  });

  it('the aggregated result carries the split, and it sums to the mean evacuation time', () => {
    const { result } = runMonteCarloSync(room(12, 12, 80), 6, 42);
    const s = result.timeSplit!;
    let mean = 0;
    for (let i = 0; i < result.completionTimes.length; i++) mean += result.completionTimes[i]!;
    mean /= result.completionTimes.length;
    expect(Math.abs(s.react + s.free + s.delayed - mean)).toBeLessThan(0.05);
    expect(s.react).toBeGreaterThan(5);
    expect(result.maps!.delayS.length).toBe(result.heatmapRows * result.heatmapCols);
    expect(max(result.maps!.meanDensity)).toBeGreaterThan(1);
    expect(sum(result.losPersonSeconds!)).toBeGreaterThan(0);
  });
});

describe('crowd-danger indicators (ENG-09)', () => {
  it('a crowd jammed at a door is flagged; people walking freely along a corridor are not', () => {
    const jam = buildSimContext(room(12, 12, 300));
    const j = simulateRun(jam, sampleAgents(jam, new SeededRandom(3), PLAIN), PLAIN).density;
    expect(max(j.crushS)).toBeGreaterThan(30); // somewhere stays above the crush density for half a minute or more
    expect(max(j.pressureS)).toBeGreaterThan(30); // and the stop-and-go there shows as crowd pressure
    expect(max(j.pressurePeak)).toBeGreaterThan(10 * CROWD.pressureWarning);

    const free = buildSimContext(room(40, 4, 30, 3.6));
    const f = simulateRun(free, sampleAgents(free, new SeededRandom(3), PLAIN), PLAIN).density;
    expect(max(f.crushS)).toBe(0);
    expect(max(f.pressureS)).toBeLessThan(5); // at most a moment as people set off together
    expect(max(f.shearS)).toBe(0);
  });

  it('nobody stands closer to a wall face than their body allows, however hard the crowd pushes (ENG-07)', () => {
    const ctx = buildSimContext(room(12, 12, 300));
    const r = simulateRun(ctx, sampleAgents(ctx, new SeededRandom(3), PLAIN), { ...PLAIN, trace: true });
    let closest = Infinity;
    for (const fr of r.trace!) {
      if (fr.t < 5) continue; // people may start anywhere on the floor; within a few steps they have stepped clear
      for (let i = 0; i < 300; i++) {
        if (fr.status[i] !== 1 && fr.status[i] !== 2) continue;
        const px = fr.pos[2 * i]!;
        const py = fr.pos[2 * i + 1]!;
        // distance to the four inner wall faces (x = 0.1, 11.9; y = 0.1, 11.9), ignoring the doorway itself
        const inDoor = px > 11.5 && Math.abs(py - 6) < 0.5;
        if (!inDoor) closest = Math.min(closest, px - 0.1, 11.9 - px, py - 0.1, 11.9 - py);
      }
    }
    expect(closest).toBeGreaterThan(0.12);
  });
});
