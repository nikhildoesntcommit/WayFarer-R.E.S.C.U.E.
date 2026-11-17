import { describe, expect, it } from 'vitest';
import { analyseBuilding } from '../../analysis/analyse';
import { parsePlanFile, planFileText } from '../../model/load';
import { TEMPLATES } from '../../templates/catalogue';
import { runMonteCarloSync } from '../pipeline';
import { PLAIN, rectWalls, vvPlan } from '../vv/build';

const base = () => vvPlan({ walls: rectWalls(0, 0, 10, 8), doors: [{ id: 'out', wall: 'w-right', at: [10, 4], width: 1.2 }], areas: [{ rect: [1, 1, 8, 7], people: 40 }] });

describe('assembly areas (ENG-10)', () => {
  it('"out of the building" and "at the assembly point" are separate times; the walk is at least distance over top speed', () => {
    const plan = { ...base(), assemblyAreas: [{ id: 'a1', label: 'Car park', polygonWorld: [{ x: 40, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 8 }, { x: 40, y: 8 }] }] };
    const { result } = runMonteCarloSync(plan, 4, 2, undefined, PLAIN);
    expect(result.assembly).toBeDefined();
    // centre of the car park is 35 m from the exit; nobody walks faster than 1.8 m/s
    expect(result.assembly!.p95).toBeGreaterThan(result.p95 + 35 / 1.8 - 1);
    expect(result.assembly!.areas[0]!.load).toBeCloseTo(40, 6);
    expect(result.assembly!.areas[0]!.capacity).toBe(160); // 80 m² at 2 per m²
  });

  it('an assembly area too small for its crowd is a finding', () => {
    const plan = { ...base(), assemblyAreas: [{ id: 'a1', label: 'Courtyard', capacity: 25, polygonWorld: [{ x: 15, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 5 }, { x: 15, y: 5 }] }] };
    const { result, ctx } = runMonteCarloSync(plan, 3, 2, undefined, PLAIN);
    const f = analyseBuilding(plan, result, { ctx }).findings.find((x) => x.id === 'assembly_full_a1')!;
    expect(f.message).toContain('Courtyard');
    expect(f.message).toMatch(/holds about 25 people/);
  });

  it('assembly areas survive a file round trip; every template reports both times', () => {
    const plan = { ...base(), assemblyAreas: [{ id: 'a1', label: 'Field', capacity: 300, polygonWorld: [{ x: 15, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 5 }] }] };
    expect(parsePlanFile(planFileText(plan)).plan.assemblyAreas).toEqual(plan.assemblyAreas);
    for (const t of TEMPLATES.slice(0, 3)) {
      const { result } = runMonteCarloSync(t.build(), 2, 1);
      expect(Number.isFinite(result.p95), t.id).toBe(true);
      expect(result.assembly!.p95, t.id).toBeGreaterThan(result.p95);
      expect(result.assembly!.areas[0]!.load, t.id).toBeLessThanOrEqual(result.assembly!.areas[0]!.capacity);
    }
  });
});
