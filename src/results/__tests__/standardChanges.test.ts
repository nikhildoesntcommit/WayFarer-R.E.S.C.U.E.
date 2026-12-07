import { describe, expect, it } from 'vitest';
import { TEMPLATES } from '../../templates/catalogue';
import { runMonteCarloSync } from '../../engine/pipeline';
import { standardChanges } from '../standardChanges';
import type { Finding } from '../../types';

describe('standard what-if changes', () => {
  const plan = TEMPLATES.find((t) => t.id === 'cinema')!.build();
  const { result } = runMonteCarloSync(plan, 10, plan.masterSeed, undefined, { noDensity: true });

  it('offers to widen the most used exit, so What-if is never empty on a building', () => {
    const got = standardChanges(plan, result, []);
    expect(got).toHaveLength(1);
    const a = got[0]!.action!;
    expect(a.kind).toBe('widen_exit');
    if (a.kind !== 'widen_exit') return;
    const door = plan.doors.find((d) => d.id === a.doorId)!;
    expect(door.isExit).toBe(true);
    for (const d of plan.doors.filter((x) => x.isExit)) expect(result.exitUtilisation[a.doorId] ?? 0).toBeGreaterThanOrEqual(result.exitUtilisation[d.id] ?? 0);
    expect(a.newWidthM).toBeCloseTo(door.widthM * 1.5, 2);
    expect(got[0]!.id.startsWith('try_')).toBe(true);
  });

  it('is left out when a finding already widens that exit', () => {
    const a = standardChanges(plan, result, [])[0]!.action!;
    const f: Finding = { id: 'bottleneck_x', severity: 'warning', category: 'bottleneck', message: '', evidence: {}, recommendation: '', action: a };
    expect(standardChanges(plan, result, [f])).toHaveLength(0);
  });

  it('offers nothing without a plan, a result, or an exit', () => {
    expect(standardChanges(null, result, [])).toHaveLength(0);
    expect(standardChanges(plan, null, [])).toHaveLength(0);
    expect(standardChanges({ ...plan, doors: plan.doors.map((d) => ({ ...d, isExit: false })) }, result, [])).toHaveLength(0);
  });
});
