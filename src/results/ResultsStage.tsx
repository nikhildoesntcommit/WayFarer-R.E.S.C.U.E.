import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ContourMap } from './ContourMap';
import { Insights } from './Insights';
import { clock, measuresOf } from './measures';
import { MeasuresPanel } from './MeasuresPanel';
import { ResultHero, type HeroFact } from './ResultHero';
import { SaveReport, useReportFiles } from './SaveReport';
import { standardChanges } from './standardChanges';
import { useAnalysis } from './useAnalysis';
import { WhatIfPanel } from './WhatIfPanel';
import { Workspace } from './Workspace';
import { notesFor, regionNotes } from '../insights/notes';
import { useInsights } from '../insights/useInsights';
import { MapResultPanel } from '../map/MapResultPanel';
import { scanQualityRows } from '../scan/scanInfo';
import { useApp } from '../store';
import { planHash } from '../uq/manifest';

/** The results and the report are one page: the answer, the AI's advice, the plan, the measurements, and the file to keep. */
export function ResultsStage({ whatIfOpen = false }: { whatIfOpen?: boolean }) {
  const nav = useNavigate();
  const { plan, result, findings, hydrated, scenario } = useApp();
  const analysis = useAnalysis(plan, result);
  const [whatIf, setWhatIf] = useState(whatIfOpen);

  // a plan that was restored from storage has no result: results are cheap to regenerate from the seed
  useEffect(() => {
    if (!hydrated) return;
    if (!result) nav(plan ? '/simulate' : scenario ? '/map-simulate' : '/', { replace: true });
  }, [hydrated, result, plan, scenario, nav]);

  const isMap = !!result?.mapStats;
  const measures = useMemo(() => (plan && result && !result.mapStats && analysis ? measuresOf(plan, result, analysis) : null), [plan, result, analysis]);
  const notes = useMemo(() => (!result ? [] : measures && plan ? notesFor(plan, result, measures) : regionNotes(result, scenario)), [measures, plan, result, scenario]);
  const key = result ? `${!isMap && plan ? planHash(plan) : `${scenario?.disasterKind}:${scenario?.masterSeed}`}:${result.runs}:${result.p50}:${result.p95}` : '';
  const ai = useInsights(key, notes);
  const files = useReportFiles({ measures, passages: ai.passages, analysis });

  if (!result) return <div className="page"><p className="muted">Loading…</p></div>;
  // the findings' own changes, then the standard ones (so What-if always has something to test on a building)
  const actionable = isMap ? [] : [...findings.filter((f) => f.action && f.action.kind !== 'reassign_shelter'), ...standardChanges(plan, result, findings)];

  const n = (v: number) => Math.round(v).toLocaleString('en-IN');
  const total = result.totalPeople ?? 0;
  const left = result.remaining + result.casualties, runs = Math.max(1, result.runs);
  const facts: HeroFact[] = [];
  const cap = isMap && result.remaining >= runs; // still people inside when the clock stops at 72 hours
  if (isMap) {
    const ms = result.mapStats!;
    facts.push({ text: `${n(result.evacuated / runs)} of the ${n(ms.mustLeave ?? total + ms.unreachablePopulation)} people who have to leave reach safety.` });
    if (ms.unreachablePopulation >= 1) facts.push({ text: `${n(ms.unreachablePopulation)} people have no open road out.`, tone: 'bad' });
    if (result.casualties >= runs) facts.push({ text: `${n(result.casualties / runs)} people are caught before they reach safety.`, tone: 'bad' });
    if (result.remaining >= runs) facts.push({ text: `${n(result.remaining / runs)} people are still on their way after 72 hours, when the simulation stops.`, tone: 'bad' });
  } else {
    facts.push(left === 0 ? { text: total === 1 ? 'The person gets out.' : `All ${n(total)} people get out.`, tone: 'good' }
      : left >= runs ? { text: `${n(left / runs)} of ${n(total)} people do not get out.`, tone: 'bad' }
        : { text: `In a few runs somebody does not get out: ${left} ${left === 1 ? 'person' : 'people'} in ${runs} runs.`, tone: 'bad' });
    if (measures?.targetS) facts.push(measures.worstS > measures.targetS ? { text: `Target ${clock(measures.targetS)}: the worst case is ${clock(measures.worstS - measures.targetS)} over.`, tone: 'bad', id: 'target' } : { text: `Target ${clock(measures.targetS)}: met.`, tone: 'good', id: 'target' });
    if (measures?.assemblyS !== undefined) facts.push({ text: `Everyone is at the assembly point after ${clock(measures.assemblyS)}.` });
  }
  if (!result.conservationPass) facts.push({ text: 'The head count does not add up. Do not use this result.', tone: 'bad' });
  const time = (s: number) => (isMap ? (Number.isFinite(s) ? `${(s / 3600).toFixed(1)} h` : '—') : clock(s));

  return (
    <div className="screen">
      <header className="topbar">
        <button className="btn small" onClick={() => nav(isMap ? '/map' : '/mark')}>Back</button>
        <h2>Results</h2>
        {isMap ? null : <button className="btn small" onClick={() => setWhatIf(true)} disabled={!plan || actionable.length === 0} data-testid="open-whatif">What-if</button>}
        <button className="btn small primary" onClick={() => void files.pdf()} disabled={files.state.kind === 'working'} data-testid="pdf-top">{files.state.kind === 'working' ? 'Saving…' : 'Save PDF'}</button>
      </header>
      <div className="results">
        <p className="results-name">{files.title}</p>
        <ResultHero
          lead={isMap ? (cap ? 'Not everybody is out within' : 'The last of those who get out are usually clear after') : total === 1 ? 'The person is usually out after' : 'The last person is usually out after'}
          usual={cap ? '72 h' : time(result.p50)} worst={cap ? 'the same' : time(result.p95)} facts={facts} result={result}
        />
        <div className="results-main">
          <Insights notes={notes} {...ai} />
          {isMap ? <MapResultPanel result={result} /> : plan ? <div className="panel results-map"><ContourMap plan={plan} result={result} /></div> : null}
        </div>
        {measures ? <MeasuresPanel m={measures} result={result} /> : null}
        {!isMap && plan ? <Workspace plan={plan} result={result} analysis={analysis} /> : null}
        {plan?.scanInfo && !isMap ? (
          <details className="panel" data-testid="report-scan">
            <summary>How the room was captured</summary>
            <table className="data"><tbody>
              {scanQualityRows(plan.scanInfo).map((r) => <tr key={r.label}><th scope="row">{r.label}</th><td>{r.warn ? <strong>{r.value}</strong> : r.value}</td></tr>)}
            </tbody></table>
          </details>
        ) : null}
        <SaveReport files={files} />
      </div>
      {whatIf && plan ? (
        <WhatIfPanel plan={plan} result={result} actionable={actionable} onClose={() => { setWhatIf(false); if (whatIfOpen) nav('/results', { replace: true }); }} />
      ) : null}
    </div>
  );
}
