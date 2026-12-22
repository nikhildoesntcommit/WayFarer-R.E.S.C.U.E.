import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ContourMap } from './ContourMap';
import { DoorsAtWork, InNumbers, LeftInside, SmokeRace, TimeGoes, WhatChangesIt } from './facts';
import { Insights } from './Insights';
import { clock, measuresOf } from './measures';
import { RegionMap, RegionNumbers, Roads, Shelters, useRegion, WhatBecomes } from './RegionFacts';
import { emptyingOf, regionEmptying, ResultHero, type HeroFact } from './ResultHero';
import { SaveReport, useReportFiles } from './SaveReport';
import { useAnalysis } from './useAnalysis';
import { changesFor, type Change } from './experiments';
import { useExperiments } from './useExperiments';
import { WhatIfPanel } from './WhatIfPanel';
import { Workspace } from './Workspace';
import { applyAction, describeAction } from '../ai/findings';
import { APP } from '../constants';
import { notesFor, regionNotes } from '../insights/notes';
import { useInsights } from '../insights/useInsights';
import { scanQualityRows } from '../scan/scanInfo';
import { useApp } from '../store';
import { roundPeople } from '../utils/people';
import { planHash } from '../uq/manifest';

const n = (v: number): string => Math.round(v).toLocaleString('en-IN');
const hours = (s: number): string => (Number.isFinite(s) ? `${(s / 3600).toFixed(1)} h` : '—');

/**
 * Everything after a run, top to bottom: the answer, what was measured, what would change it, what the AI makes of it,
 * the detail for whoever wants it, and the files to keep.
 */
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
  const region = useRegion(isMap);
  const measures = useMemo(() => (plan && result && !result.mapStats && analysis ? measuresOf(plan, result, analysis) : null), [plan, result, analysis]);
  const key = result ? `${APP.modelVersion}:${!isMap && plan ? planHash(plan) : JSON.stringify({ ...scenario, id: 0, createdAt: 0 })}:${result.runs}:${result.p50}:${result.p95}` : '';
  const changes = useExperiments(key, plan, result, measures);
  const { tried, done } = changes;
  const notes = useMemo(() => (!result || !done ? [] : measures && plan ? notesFor(plan, result, measures, tried) : isMap ? regionNotes(result, scenario, tried) : []), [measures, plan, result, scenario, isMap, tried, done]);
  const ai = useInsights(key, notes, done);
  const files = useReportFiles({ measures, passages: ai.passages, analysis, tried });

  if (!result) return <div className="page"><p className="muted">Loading…</p></div>;
  // what the page has tried, and whatever else the analysis suggests (a new exit, say)
  const own: Change[] = !plan ? [] : findings.flatMap((f) => (f.action && f.action.kind !== 'widen_exit' ? [{ id: f.id, label: describeAction(f.action, plan), plan: applyAction(plan, f.action) }] : []));
  const testable = plan && measures ? [...changesFor(plan, measures), ...own].filter((c, i, all) => all.findIndex((x) => x.label === c.label) === i) : [];
  const total = result.totalPeople ?? 0;
  const runs = Math.max(1, result.runs);
  const warningS = region.analysis?.warningS;

  return (
    <div className="screen">
      <header className="topbar">
        <button className="btn small" onClick={() => nav(isMap ? '/map' : '/mark')}>Back</button>
        <h2>Results</h2>
        {isMap ? null : <button className="btn small" onClick={() => setWhatIf(true)} disabled={testable.length === 0} data-testid="open-whatif">What-if</button>}
        <button className="btn small primary" onClick={() => void files.pdf()} disabled={files.state.kind === 'working'} data-testid="pdf-top">{files.state.kind === 'working' ? 'Saving…' : 'Save PDF'}</button>
      </header>
      <div className="results">
        <p className="results-name">{files.title}</p>
        {isMap ? (
          <ResultHero
            lead="95 of 100 people who get away are safe after" usual={hours(result.p50)} worst={hours(result.p95)}
            facts={regionFacts(result, warningS)} emptying={regionEmptying(result, warningS)}
          />
        ) : (
          <ResultHero
            lead={total === 1 ? 'The person is usually out after' : 'The last person is usually out after'} usual={clock(result.p50)} worst={clock(result.p95)}
            facts={buildingFacts()} emptying={emptyingOf(result, measures?.targetS)}
          />
        )}

        {isMap ? (
          <div className="fact-grid" data-testid="measures">
            <RegionMap data={region.data} analysis={region.analysis} />
            <div className="fact-stack"><WhatBecomes result={result} /><RegionNumbers result={result} analysis={region.analysis} /></div>
            <WhatChangesIt {...changes} unit={hours} stepS={360} region note="The same disaster again, with one thing changed at a time: how much sooner or later 95 of 100 are safe." />
            <Shelters result={result} />
            <Roads result={result} />
          </div>
        ) : measures && plan ? (
          <>
          <LeftInside m={measures} result={result} />
          <div className="fact-grid" data-testid="measures">
            <SmokeRace m={measures} />
            <section className="panel fact fact-map"><ContourMap plan={plan} result={result} /></section>
            <TimeGoes key={key} m={measures} />
            <DoorsAtWork m={measures} result={result} />
            <WhatChangesIt {...changes} unit={clock} stepS={1} note="The same people again, with one thing changed at a time: how much sooner or later the last one is out." />
            <InNumbers m={measures} />
          </div>
          </>
        ) : null}

        <Insights count={notes.length} trying={!done} ai={ai} />
        {!isMap && plan ? <Workspace plan={plan} result={result} analysis={analysis} /> : null}
        {plan?.scanInfo && !isMap ? (
          <details className="panel" data-testid="report-scan">
            <summary>How the room was captured</summary>
            <table className="data"><tbody>
              {scanQualityRows(plan.scanInfo).map((r) => <tr key={r.label}><th scope="row">{r.label}</th><td>{r.warn ? <strong>{r.value}</strong> : r.value}</td></tr>)}
            </tbody></table>
          </details>
        ) : null}
        <SaveReport files={files} analysis={analysis} />
      </div>
      {whatIf && plan ? (
        <WhatIfPanel plan={plan} result={result} changes={testable} onClose={() => { setWhatIf(false); if (whatIfOpen) nav('/results', { replace: true }); }} />
      ) : null}
    </div>
  );

  function buildingFacts(): HeroFact[] {
    const r = result!, left = r.remaining + r.casualties;
    const facts: HeroFact[] = [left === 0 ? { text: total === 1 ? 'The person gets out.' : `All ${n(total)} people get out.`, tone: 'good' }
      : left >= runs ? { text: `${n(left / runs)} of ${n(total)} people do not get out.`, tone: 'bad' }
        : { text: `In a few runs somebody does not get out: ${left} ${left === 1 ? 'person' : 'people'} in ${runs} runs.`, tone: 'bad' }];
    if (measures?.targetS) facts.push(measures.worstS > measures.targetS ? { text: `Target ${clock(measures.targetS)}: the worst case is ${clock(measures.worstS - measures.targetS)} over.`, tone: 'bad', id: 'target' } : { text: `Target ${clock(measures.targetS)}: met.`, tone: 'good', id: 'target' });
    if (measures?.assemblyS !== undefined) facts.push({ text: `Everyone is at the assembly point after ${clock(measures.assemblyS)}.` });
    if (!r.conservationPass) facts.push({ text: 'The head count does not add up. Do not use this result.', tone: 'bad' });
    return facts;
  }
  function regionFacts(r: NonNullable<typeof result>, warning?: number): HeroFact[] {
    const ms = r.mapStats!, leave = ms.mustLeave ?? total + ms.unreachablePopulation, caught = r.casualties / runs;
    const facts: HeroFact[] = [{ text: `${roundPeople(r.evacuated / runs)} of the ${roundPeople(leave)} people who have to leave home reach safety.` }];
    if ((ms.stayed ?? 0) >= 1) facts.push({ text: `${roundPeople(ms.stayed!)} people stay at home although it is not safe, as many do in a real warning.`, tone: 'bad' });
    if (caught >= 1) facts.push({ text: `${roundPeople(caught)} people are still in the danger area when it arrives.`, tone: 'bad' });
    else if (warning) facts.push({ text: `Nobody sets off too late to get out before it arrives, ${hours(warning)} after the warning.`, tone: 'good' });
    if ((ms.cutOff ?? 0) >= 1) facts.push({ text: `${roundPeople(ms.cutOff!)} people are cut off, because every road they could use is blocked.`, tone: 'bad' });
    if (ms.unreachablePopulation >= 1) facts.push({ text: `${roundPeople(ms.unreachablePopulation)} people have no open road from the start.`, tone: 'bad' });
    if ((ms.unfinished ?? 0) >= 1) facts.push({ text: `${roundPeople(ms.unfinished!)} people are still on the road after 72 hours, when the simulation stops.`, tone: 'bad' });
    if (!r.conservationPass) facts.push({ text: 'The head count does not add up. Do not use this result.', tone: 'bad' });
    return facts;
  }
}
