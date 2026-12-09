import { describe, expect, it } from 'vitest';
import golden from '../../engine/golden.json';
import { fingerprint, GOLDEN_CASES } from '../../engine/selftest';
import { runMonteCarloSync } from '../../engine/pipeline';
import { buildModel } from '../geometry';
import { areaRoutes, smokeAt } from '../overlays';
import { inspect } from '../inspect';

/**
 * RES-17 (A9). The 3-D view is a view only. For every golden case: everything the 3-D view computes from a plan and
 * its result (the model, routes, smoke, every inspect panel) is computed first, and then the simulation still gives
 * the recorded bit-identical result, the same plan object simulated again gives the same bits, and the plan is unchanged.
 */
describe('the 3-D view never changes a result (RES-17, A9)', () => {
  for (const c of GOLDEN_CASES) {
    it(`${c.id}: golden result unchanged after drawing it in 3-D`, () => {
      const plan = c.plan();
      const before = JSON.stringify(plan);
      const r1 = runMonteCarloSync(plan, c.trials, c.seed).result;
      const model = buildModel(plan);
      areaRoutes(plan, r1);
      smokeAt(plan, r1.p95);
      for (const p of model.parts) inspect(plan, model, p.kind, p.id, p.level);
      for (const o of model.openings) inspect(plan, model, o.kind, o.id, o.level);
      expect(JSON.stringify(plan)).toBe(before);
      const r2 = runMonteCarloSync(plan, c.trials, c.seed).result;
      expect(Array.from(r2.completionTimes)).toEqual(Array.from(r1.completionTimes));
      expect(Array.from(r2.densityHeatmap)).toEqual(Array.from(r1.densityHeatmap));
      const want = (golden as { id: string; hash: string }[]).find((g) => g.id === c.id)!;
      expect(fingerprint(c).hash).toBe(want.hash);
    });
  }
});
