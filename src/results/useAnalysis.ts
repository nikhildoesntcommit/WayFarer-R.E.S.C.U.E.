import { useMemo } from 'react';
import { analyseBuilding, type BuildingAnalysis } from '../analysis/analyse';
import { useApp } from '../store';
import type { Plan, SimulationResult } from '../types';

/** The analysis behind the result on screen: the one made when the run finished, or made now for a result that came another way. */
export function useAnalysis(plan: Plan | null, result: SimulationResult | null): BuildingAnalysis | null {
  const stored = useApp((s) => s.analysis);
  return useMemo(() => {
    if (stored) return stored;
    if (!plan || !result || result.mapStats) return null;
    try { return analyseBuilding(plan, result); } catch { return null; }
  }, [stored, plan, result]);
}
