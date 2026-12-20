import { useMemo } from 'react';
import { estimatePlan } from '../ai/surrogate';
import { situationSummary } from '../ai/summary';
import type { Finding, MapScenario, Plan, SimulationResult } from '../types';

const secs = (s: number) => (s >= 120 ? `${(s / 60).toFixed(1)} min` : `${Math.round(s)} s`);

/** "What happened": the situation summary and the trained estimator's cross-check. */
export function SummaryCard({ result, findings, plan, scenario }: { result: SimulationResult; findings: Finding[]; plan: Plan | null; scenario: MapScenario | null }) {
  const summary = useMemo(() => situationSummary(result, findings, plan, scenario), [result, findings, plan, scenario]);
  const est = useMemo(() => (plan && !result.mapStats ? estimatePlan(plan) : null), [plan, result]);
  const agree = est ? result.p95 >= est.p95Low && result.p95 <= est.p95High : null;
  return (
    <section className="panel summary" aria-label="Summary" data-testid="summary">
      <h2 style={{ marginTop: 0 }}>What happened</h2>
      <p><strong>{summary.headline}</strong></p>
      {summary.points.map((t, i) => <p key={i} style={{ margin: '6px 0' }}>{t}</p>)}
      {est ? (
        <p className="muted" style={{ fontSize: '0.88rem' }} data-testid="estimate-check">
          {est.outOfRange.length > 0
            ? 'The quick estimate does not cover a plan like this one.'
            : <>The quick estimate said {secs(est.p95Low)} to {secs(est.p95High)} for the slowest runs; the simulation gives {secs(result.p95)}.{agree ? '' : ' They differ, so look for something unusual in the layout, such as a blocked way out.'}</>}
        </p>
      ) : null}
    </section>
  );
}
