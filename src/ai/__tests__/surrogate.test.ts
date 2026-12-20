import { describe, expect, it } from 'vitest';
import { makeRoomPlan } from '../../engine/__tests__/helpers';
import { runMonteCarloSync } from '../../engine/pipeline';
import { estimatePlan, estimatorInfo, predictFromFeatures } from '../surrogate';
import { planFeatures } from '../surrogateFeatures';

const room = (people: number, exitWidth: number) =>
  makeRoomPlan({ w: 24, h: 14, exits: [{ side: 'bottom', width: exitWidth }, { side: 'top', width: exitWidth }], clusters: [{ rect: [3, 3, 21, 11], people }] });

describe('estimator model (trained on simulator output)', () => {
  it('features are physical and deterministic', () => {
    const a = planFeatures(room(200, 1.5))!;
    expect(a).toEqual(planFeatures(room(200, 1.5)));
    expect(a[0]).toBeCloseTo(Math.log(200), 6); // ln people
    expect(a[5]).toBe(2); // exits
    expect(a[3]).toBeCloseTo(2 * (1.5 - 0.3) * 1.3, 1); // door capacity, SFPE
  });
  it('a plan with nobody marked or no exit gives no estimate', () => {
    expect(estimatePlan(makeRoomPlan({ w: 10, h: 10, exits: [], clusters: [{ rect: [2, 2, 8, 8], people: 10 }] }))).toBeNull();
  });
  it('agrees with the full simulation within its stated band for rooms in its range', () => {
    let inside = 0;
    const cases: [number, number][] = [[30, 1.0], [80, 1.2], [150, 1.0], [300, 1.8], [500, 2.4]];
    for (const [n, w] of cases) {
      const plan = room(n, w);
      const sim = runMonteCarloSync(plan, n > 200 ? 12 : 40, 5).result.p95;
      const est = estimatePlan(plan)!;
      expect(est.outOfRange).toEqual([]);
      if (sim >= est.p95Low * 0.9 && sim <= est.p95High * 1.1) inside++;
    }
    expect(inside).toBeGreaterThanOrEqual(4);
  });
  it('more people or narrower exits never make the estimate faster (monotone where physics is)', () => {
    expect(estimatePlan(room(900, 1.2))!.p95).toBeGreaterThan(estimatePlan(room(100, 1.2))!.p95);
    expect(estimatePlan(room(500, 0.9))!.p95).toBeGreaterThan(estimatePlan(room(500, 3.0))!.p95);
  });
  it('flags a room far outside its training range instead of guessing', () => {
    const f = planFeatures(room(200, 1.5))!.slice();
    f[0] = Math.log(200000);
    expect(predictFromFeatures(f).outOfRange).toContain('people');
  });
  it('reports honest held-out accuracy', () => {
    expect(estimatorInfo.heldOut).toBeGreaterThan(100);
    expect(estimatorInfo.p95WithinTwentyPercent).toBeGreaterThan(0.7);
  });
});
