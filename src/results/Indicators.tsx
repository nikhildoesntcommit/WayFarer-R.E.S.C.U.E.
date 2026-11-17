import { useMemo } from 'react';
import { analyseBuilding, type BuildingAnalysis, type Indicator, type IndicatorState } from '../analysis/analyse';
import { useApp } from '../store';
import type { Plan, SimulationResult } from '../types';

/**
 * ANL-08. No single word sums a building up. Each indicator answers one question and says what its answer rests on.
 * State is never shown by colour alone: every tile carries its state in words and a shape.
 */
const STATE_TEXT: Record<IndicatorState, string> = { ok: 'Good', attention: 'Look at this', serious: 'Serious', 'not-assessed': 'Not assessed' };
const STATE_MARK: Record<IndicatorState, string> = { ok: '●', attention: '▲', serious: '■', 'not-assessed': '○' };

/** The analysis behind the result on screen: the one made when the run finished, or made now for a result that came another way. */
export function useAnalysis(plan: Plan | null, result: SimulationResult | null): BuildingAnalysis | null {
  const stored = useApp((s) => s.analysis);
  return useMemo(() => {
    if (stored) return stored;
    if (!plan || !result || result.mapStats) return null;
    try { return analyseBuilding(plan, result); } catch { return null; }
  }, [stored, plan, result]);
}

export function IndicatorTiles({ indicators }: { indicators: Indicator[] }) {
  return (
    <ul className="indicators" data-testid="indicators" aria-label="Indicators">
      {indicators.map((i) => (
        <li key={i.id} className={`indicator ${i.state}`} data-testid={`indicator-${i.id}`} data-state={i.state}>
          <span className="label">{i.title}</span>
          <strong className="indicator-headline">{i.headline}</strong>
          <span className="indicator-state"><span aria-hidden="true">{STATE_MARK[i.state]}</span> {STATE_TEXT[i.state]}</span>
          <details>
            <summary>What this rests on</summary>
            <p>{i.basis}</p>
          </details>
        </li>
      ))}
    </ul>
  );
}
