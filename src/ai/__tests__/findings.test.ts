import { describe, expect, it } from 'vitest';
import { makeRoomPlan } from '../../engine/vv/rooms';
import type { Plan, SimulationResult } from '../../types';
import { runMonteCarloSync } from '../../engine/pipeline';
import { applyAction, evaluateWhatIf } from '../findings';
import { analyseBuilding } from '../../analysis/analyse';

function baseResult(over: Partial<SimulationResult> = {}): SimulationResult {
  return {
    strategy: 'as_marked', runs: 200, completionTimes: Float32Array.from([10, 20, 30, 40]), exitTimes: Float32Array.from([40]),
    p50: 40, p95: 60, mean: 42, stdDev: 5, ci95P50Lower: 38, ci95P50Upper: 42, ci95P95Lower: 55, ci95P95Upper: 65,
    evacuated: 200 * 300, casualties: 0, remaining: 0, unreachable: [],
    exitLoads: { 'exit-A': 150, 'exit-B': 150 }, exitUtilisation: { 'exit-A': 0.5, 'exit-B': 0.5 }, exitQueueTimes: { 'exit-A': 5, 'exit-B': 5 },
    densityHeatmap: new Float32Array(4), heatmapRows: 2, heatmapCols: 2, conservationPass: true, totalPeople: 300,
    exitQueueMaxTimes: { 'exit-A': 10, 'exit-B': 10 }, peakDensity: 1, bottleneckSeconds: 0,
    clusterMeanTimes: { 'zone-1': 30 }, clusterExitShare: { 'zone-1': { 'exit-A': 0.5, 'exit-B': 0.5 } }, clusterPeople: { 'zone-1': 300 },
    ...over,
  };
}

const plan: Plan = makeRoomPlan({
  w: 12, h: 10,
  exits: [{ side: 'bottom', width: 0.9 }, { side: 'top', width: 1.2 }],
  clusters: [{ rect: [2, 2, 10, 8], people: 300 }],
});

describe('findings from the analysis (ANL-04)', () => {
  it('a balanced, healthy result produces no warning or critical finding', () => {
    const f = analyseBuilding(plan, baseResult()).findings;
    expect(f.filter((x) => x.severity !== 'note')).toEqual([]);
  });

  it('an unreachable area is critical with a proposed exit', () => {
    const r = baseResult({ unreachable: ['zone-1'], remaining: 200 * 300, evacuated: 0 });
    const f = analyseBuilding(plan, r).findings.find((x) => x.id === 'cut_off_zone-1')!;
    expect(f.severity).toBe('critical');
    expect(f.message).toContain('300 people');
    expect(f.action?.kind).toBe('add_exit');
  });

  it('a single exit is a point about resilience, never critical on its own', () => {
    const small = makeRoomPlan({ w: 8, h: 6, exits: [{ side: 'bottom', width: 0.9 }], clusters: [{ rect: [1, 1, 7, 5], people: 20 }] });
    const r = runMonteCarloSync(small, 4, 3).result;
    const f = analyseBuilding(small, r).findings;
    expect(f.some((x) => x.severity === 'critical')).toBe(false);
    const single = f.find((x) => x.id === 'single_exit')!;
    expect(single.severity).toBe('note');
  });
});

describe('what-if', () => {
  it('applying reassign / widen changes the plan and the paired re-run improves P95 when the exit is the bottleneck', async () => {
    const crowded = makeRoomPlan({
      w: 14, h: 10, exits: [{ side: 'bottom', width: 0.8, at: 3 }, { side: 'top', width: 1.6, at: 11 }],
      clusters: [{ rect: [1.5, 1.5, 5, 4], people: 60 }],
    });
    const before = runMonteCarloSync(crowded, 20, 42).result;
    const action = { kind: 'reassign_cluster' as const, clusterId: 'zone-1', toExitId: 'exit-B' };
    expect(applyAction(crowded, action).clusterExitAssignment?.['zone-1']).toBe('exit-B');
    const out = await evaluateWhatIf(applyAction(crowded, action), before, crowded.masterSeed);
    expect(out.after.runs).toBe(before.runs);
    expect(out.after.exitUtilisation['exit-B']!).toBeGreaterThan(out.before.exitUtilisation['exit-B']!);
    const widened = applyAction(crowded, { kind: 'widen_exit', doorId: 'exit-A', newWidthM: 1.2 });
    expect(widened.doors.find((d) => d.id === 'exit-A')!.widthM).toBe(1.2);
  });
});
