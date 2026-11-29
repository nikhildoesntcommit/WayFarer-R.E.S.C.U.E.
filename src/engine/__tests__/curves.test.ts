import { describe, expect, it } from 'vitest';
import { doorCapacity } from '../doors';
import { timeToReach } from '../curves';
import { runMonteCarloSync } from '../pipeline';
import { rectWalls, vvPlan } from '../vv/build';

describe('people out over time and flow at doors (RES-01, RES-03)', () => {
  const plan = vvPlan({
    walls: { ...rectWalls(0, 0, 20, 10), part: [10, 0, 10, 10] },
    doors: [{ id: 'mid', wall: 'part', at: [10, 5], width: 1.0 }, { id: 'a', wall: 'w-right', at: [20, 3], width: 1.2 }, { id: 'b', wall: 'w-right', at: [20, 7], width: 1.2 }],
    areas: [{ id: 'back', label: 'Back', rect: [1, 1, 9, 9], people: 80, mix: { adult: 0.8, child: 0.2 } }, { id: 'front', label: 'Front', rect: [11, 1, 19, 9], people: 20 }],
  });
  const { result } = runMonteCarloSync(plan, 8, 3);
  const c = result.curves!;

  it('the curves end at the number of people who got out, and the parts add up to the whole', () => {
    const all = c.series.find((s) => s.id === 'all')!;
    const outPerTrial = result.evacuated / result.runs;
    expect(all.mean[c.bins - 1]).toBeCloseTo(outPerTrial, 6);
    for (const group of ['exit', 'kind', 'area', 'room'] as const) {
      const sum = c.series.filter((s) => s.group === group).reduce((a, s) => a + s.mean[c.bins - 1]!, 0);
      expect(sum, group).toBeCloseTo(outPerTrial, 5);
    }
    expect(c.series.filter((s) => s.group === 'area').map((s) => s.key).sort()).toEqual(['back', 'front']);
    expect(c.series.filter((s) => s.group === 'kind').map((s) => s.key).sort()).toEqual(['adult', 'child']);
    // two rooms, each holding one area: the room curves are the area curves
    expect(c.series.filter((s) => s.group === 'room').length).toBe(2);
    const backArea = c.series.find((s) => s.id === 'area:back')!;
    const backRoom = c.series.filter((s) => s.group === 'room').find((s) => Math.abs(s.meanTotal - backArea.meanTotal) < 1e-9)!;
    expect(Array.from(backRoom.p50)).toEqual(Array.from(backArea.p50));
  });

  it('the band is ordered and never decreases; the median curve crosses 95 % near the reported t95', () => {
    for (const s of c.series) {
      for (let b = 0; b < c.bins; b++) {
        expect(s.p05[b]!).toBeLessThanOrEqual(s.p50[b]! + 1e-9);
        expect(s.p50[b]!).toBeLessThanOrEqual(s.p95[b]! + 1e-9);
        if (b > 0) expect(s.mean[b]!).toBeGreaterThanOrEqual(s.mean[b - 1]!);
      }
    }
    const all = c.series.find((s) => s.id === 'all')!;
    const t = timeToReach(all.p50, 0.95 * 100, c.binS);
    expect(Math.abs(t - result.t95People!)).toBeLessThan(3 * c.binS + 5);
  });

  it('flow through the interior door never exceeds its handbook capacity by more than a token, and reaches it while a queue stands', () => {
    const mid = c.doors.find((d) => d.id === 'mid')!;
    expect(mid.capacity).toBeCloseTo(doorCapacity(1.0), 6);
    expect(mid.peak).toBeLessThanOrEqual(mid.capacity + 1.5 / c.binS);
    expect(mid.peak).toBeGreaterThan(0.8 * mid.capacity);
    const passed = Array.from(mid.flow).reduce((a, f) => a + f * c.binS, 0);
    expect(passed).toBeGreaterThanOrEqual(79); // the 80 people of the back room pass it (a few may pass twice)
  });
});

describe('reading a curve on another time grid', () => {
  it('is exact at shared bin ends and linear between them', async () => {
    const { resampleCurve } = await import('../curves');
    const c = Float32Array.from([1, 3, 6, 10]); // bins of 2 s: values at 2, 4, 6, 8 s
    expect(Array.from(resampleCurve(c, 2, 2, 4))).toEqual([1, 3, 6, 10]);
    expect(Array.from(resampleCurve(c, 2, 1, 8))).toEqual([0.5, 1, 2, 3, 4.5, 6, 8, 10]);
    expect(Array.from(resampleCurve(c, 2, 4, 3))).toEqual([3, 10, 10]);
  });
});

describe('usage and speed maps (RES-05)', () => {
  it('usage adds up to the time people spent walking; speeds stay within what people can walk', async () => {
    const { vvPlan: vp, rectWalls: rw, PLAIN: plain } = await import('../vv/build');
    const plan = vp({ walls: rw(0, 0, 30, 4), doors: [{ id: 'out', wall: 'w-right', at: [30, 2], width: 2 }], areas: [{ rect: [1, 1, 3, 3], people: 1 }] });
    const { result } = runMonteCarloSync(plan, 1, 1, undefined, plain);
    const used = Array.from(result.maps!.usageS!).reduce((a, v) => a + v, 0);
    // one person, no reaction time: the seconds spent moving are the time to get out, to within the 1 s sampling
    expect(Math.abs(used - result.p50)).toBeLessThan(1.5);
    const sp = Array.from(result.maps!.speed!).filter((v) => v > 0);
    expect(sp.length).toBeGreaterThan(5);
    for (const v of sp) expect(v).toBeLessThanOrEqual(1.8 + 1e-6);
  });
});
