import { describe, expect, it } from 'vitest';
import { analyseBuilding } from '../../analysis/analyse';
import { runMonteCarloSync } from '../../engine/pipeline';
import { loadPlan } from '../../model/load';
import { planFileText, parsePlanFile } from '../../model/load';
import { validatePlan } from '../../marking/validation';
import { TEMPLATES } from '../catalogue';
import { drawingIssues } from '../../draw/liveChecks';

describe('templates (MODEL-10)', () => {
  it('there are eleven, with distinct ids and names', () => {
    expect(TEMPLATES.length).toBe(11);
    expect(new Set(TEMPLATES.map((t) => t.id)).size).toBe(11);
    expect(new Set(TEMPLATES.map((t) => t.name)).size).toBe(11);
  });

  it('none of them opens with a drawing check raised (the inside of a wall is not a room without a door)', () => {
    for (const t of TEMPLATES) expect(drawingIssues(t.build()), t.name).toEqual([]);
  });

  for (const t of TEMPLATES) {
    it(`${t.name}: valid, readable from a file, every area can reach an exit, simulates with everyone accounted for`, () => {
      const plan = t.build();
      expect(() => loadPlan(structuredClone(plan))).not.toThrow();
      expect(parsePlanFile(planFileText(plan)).plan.name).toBe(t.name);
      const errors = validatePlan(plan).checks.filter((c) => !c.ok);
      expect(errors.map((c) => c.label), t.id).toEqual([]);
      const t0 = performance.now();
      const { result, ctx, trace } = runMonteCarloSync(plan, 3, plan.masterSeed);
      const ms = performance.now() - t0;
      expect(result.unreachable, t.id).toEqual([]);
      expect(result.conservationPass, t.id).toBe(true);
      expect(Number.isFinite(result.p95), t.id).toBe(true);
      expect((result.trapped ?? 0) + (result.notFinished ?? 0), t.id).toBe(0);
      const a = analyseBuilding(plan, result, { ctx, trace });
      expect(a.indicators.length).toBe(6);
      console.log(`TEMPLATE ${t.id}: ${result.totalPeople} people, p95 ${result.p95.toFixed(0)} s, 3 trials in ${(ms / 1000).toFixed(1)} s`);
    }, 120_000);
  }
});
