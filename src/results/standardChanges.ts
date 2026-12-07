import { ANALYSIS } from '../constants';
import { exitLabels } from '../ai/rules';
import type { Finding, Plan, SimulationResult } from '../types';

/**
 * Changes worth testing on any building, whether or not a finding suggests one, so that What-if is never empty: a
 * building with no problem still has a question worth asking ("how much would a wider main exit buy?"). Each is shaped
 * like a finding so the What-if comparison treats it the same way; the id starts with `try_`.
 */
export function standardChanges(plan: Plan | null, result: SimulationResult | null, findings: Finding[]): Finding[] {
  if (!plan || !result || result.mapStats) return [];
  const labels = exitLabels(plan);
  const exits = plan.doors.filter((d) => d.isExit);
  if (exits.length === 0) return [];
  // the exit most people used
  const busiest = [...exits].sort((a, b) => (result.exitUtilisation[b.id] ?? 0) - (result.exitUtilisation[a.id] ?? 0))[0]!;
  // a finding that already widens it says more than this would
  if (findings.some((f) => f.action?.kind === 'widen_exit' && f.action.doorId === busiest.id)) return [];
  const share = result.exitUtilisation[busiest.id] ?? 0;
  const newWidthM = Math.round(busiest.widthM * ANALYSIS.widenFactor * 100) / 100;
  return [{
    id: `try_widen_${busiest.id}`,
    severity: 'note',
    category: 'exit_overload',
    message: `Widen ${labels[busiest.id] ?? 'the busiest exit'}, the exit ${Math.round(share * 100)} % of people use, from ${busiest.widthM.toFixed(2)} m to ${newWidthM.toFixed(2)} m.`,
    recommendation: 'A standard question for any building: how much would the most used way out gain from being wider?',
    evidence: {},
    action: { kind: 'widen_exit', doorId: busiest.id, newWidthM },
  }];
}
