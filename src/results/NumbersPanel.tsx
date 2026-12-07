import { peopleSources } from '../utils/sources';
import { exitLabels } from '../ai/rules';
import { overallStatus } from '../ai/findings';
import { fmtDuration } from '../ai/templates';
import { Num, Stamp } from '../components/Modal';
import type { Finding, Plan, SimulationResult } from '../types';
import { fmtRange } from '../utils/stats';
import { IndicatorTiles, useAnalysis } from './Indicators';
import { Why, type FigureKey } from './provenance';
import { Info } from '../help/Info';

export function statusKind(s: ReturnType<typeof overallStatus>): 'pass' | 'warn' | 'critical' {
  return s === 'PASS' ? 'pass' : s === 'CRITICAL' ? 'critical' : 'warn';
}

export function NumbersPanel({ plan, result, findings }: { plan: Plan | null; result: SimulationResult; findings: Finding[] }) {
  const status = overallStatus(result, findings);
  const analysis = useAnalysis(plan, result);
  const names = exitLabels(plan);
  const total = result.totalPeople ?? 0;
  const per = (n: number) => n / result.runs;
  const isMap = !!result.mapStats;
  const exits = isMap ? [] : Object.keys(result.exitLoads);
  // regional evacuations run for hours, building evacuations for seconds
  const T = (v: number) => (isMap ? v / 3600 : v);
  const u = isMap ? 'h' : 's';
  const d = isMap ? 1 : 0;
  const why = (k: FigureKey) => (isMap ? null : <Why k={k} result={result} plan={plan} />);
  return (
    <section className="panel" aria-label="Key numbers">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
        <div>
          <span className="label">95th-percentile evacuation time</span>
          <div className="headline" data-testid="p95">
            {Number.isFinite(result.p95) ? T(result.p95).toFixed(d) : '—'}
            <span className="unit" style={{ fontSize: '1.1rem' }}>{u}</span>
          </div>
          {why('p95')}
          <div className="muted num" style={{ fontSize: '0.85rem' }}>
            95% CI {fmtRange(T(result.ci95P95Lower), T(result.ci95P95Upper), d)} {u} · {fmtDuration(result.p95)}
          </div>
          {!isMap ? (
            <div className="muted" style={{ fontSize: '0.8rem', maxWidth: 420 }}>
              The time by which the last person is out in 95 of 100 trials. The interval says how well {result.runs} trials pin that number down; it is not a margin of safety.
            </div>
          ) : null}
        </div>
        {isMap ? <Stamp kind={statusKind(status)}>{status}</Stamp> : null}
      </div>
      {analysis ? (
        <>
          <div className="label" style={{ marginTop: 10 }}>Indicators <Info topic="results.indicators" /></div>
          <IndicatorTiles indicators={analysis.indicators} />
        </>
      ) : null}

      <table className="data" style={{ marginTop: 10 }}>
        <tbody>
          <tr>
            <th scope="row">Median (P50)</th>
            <td className="n"><Num v={T(result.p50)} unit={u} digits={d} /> <span className="muted">({fmtRange(T(result.ci95P50Lower), T(result.ci95P50Upper), d)})</span> {why('p50')}</td>
          </tr>
          {result.p05 !== undefined && Number.isFinite(result.p05) ? (
            <tr>
              <th scope="row" title="Each trial draws its own reaction time, walking speed and door flow within plausible limits, so this spread includes what is not known about the crowd.">Likely range (5 in 100 to 95 in 100 trials)</th>
              <td className="n" data-testid="range">{fmtRange(T(result.p05), T(result.p95), d)} <span className="unit">{u}</span> {why('range')}</td>
            </tr>
          ) : null}
          {result.t95People !== undefined && Number.isFinite(result.t95People) ? (
            <tr>
              <th scope="row">95% of the people are out by</th>
              <td className="n"><Num v={T(result.t95People)} unit={u} digits={d} /> {why('t95')}</td>
            </tr>
          ) : null}
          {result.assembly && Number.isFinite(result.assembly.p95) ? (
            <tr>
              <th scope="row" title="From the exit to the nearest assembly area in a straight line at each person's own speed; crowding outside is not modelled.">Everyone at the assembly point by</th>
              <td className="n" data-testid="assembly-p95"><Num v={T(result.assembly.p95)} unit={u} digits={d} /> {why('assembly')}</td>
            </tr>
          ) : null}
          <tr>
            <th scope="row">Trials</th>
            <td className="n"><Num v={result.runs} /> {why('trials')}</td>
          </tr>
          <tr>
            <th scope="row">Mean ± σ</th>
            <td className="n"><Num v={T(result.mean)} unit={u} digits={d} /> ± <Num v={T(result.stdDev)} unit={u} digits={d} /> {why('mean')}</td>
          </tr>
          <tr>
            <th scope="row">{isMap ? 'People modelled' : 'People (per trial)'}</th>
            <td className="n"><Num v={total} /> {why('people')}</td>
          </tr>
          <tr>
            <th scope="row">Evacuated</th>
            <td className="n"><Num v={per(result.evacuated)} digits={isMap ? 0 : 1} /> {why('evacuated')}</td>
          </tr>
          <tr>
            <th scope="row">{isMap ? 'Caught on the way' : 'Casualties'}</th>
            <td className={`n ${result.casualties > 0 ? 'danger' : ''}`}><Num v={per(result.casualties)} digits={isMap ? 0 : 1} /> {why('casualties')}</td>
          </tr>
          {result.trapped !== undefined && result.notFinished !== undefined ? (
            <>
              <tr>
                <th scope="row" title="People with no usable way out: cut off by a hazard, a blocked exit, or a crowd that could make no further progress.">Trapped (no way out)</th>
                <td className={`n ${result.trapped > 0 ? 'danger' : ''}`} data-testid="trapped"><Num v={per(result.trapped)} digits={1} /> {why('trapped')}</td>
              </tr>
              <tr>
                <th scope="row" title="People still on their way when the run reached its time limit. They are not trapped: give the run longer under Alarm and response.">
                  Not finished at the time limit{result.timeLimitS ? <> ({fmtDuration(result.timeLimitS)})</> : null}
                </th>
                <td className={`n ${result.notFinished > 0 ? 'warn-text' : ''}`} data-testid="not-finished"><Num v={per(result.notFinished)} digits={1} /> {why('notFinished')}</td>
              </tr>
            </>
          ) : (
            <tr>
              <th scope="row">Still inside at cap</th>
              <td className={`n ${result.remaining > 0 ? 'danger' : ''}`}><Num v={per(result.remaining)} digits={isMap ? 0 : 1} /></td>
            </tr>
          )}
          {result.peakDensity !== undefined ? (
            <tr>
              <th scope="row">Peak density</th>
              <td className="n"><Num v={result.peakDensity} digits={2} unit="/m²" /> {why('peakDensity')}</td>
            </tr>
          ) : null}
        </tbody>
      </table>

      {exits.length > 0 ? (
        <>
          <h3 style={{ marginTop: 12 }}>Exits {why('exit')}</h3>
          {exits.map((id) => {
            const u = result.exitUtilisation[id] ?? 0;
            const cls = u >= 0.9 ? 'critical' : u >= 0.7 ? 'warn' : '';
            return (
              <div key={id} style={{ marginBottom: 8 }} data-testid={`exit-${id}`}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>{names[id] ?? id}</span>
                  <span className="num">
                    {Math.round(u * 100)}<span className="unit">%</span> · {(result.exitLoads[id] ?? 0).toFixed(0)} <span className="unit">people</span> · queue {fmtDuration(result.exitQueueTimes[id] ?? 0)}
                    {result.exitFlowRates?.[id] && result.exitCapacities?.[id] ? <> · {result.exitFlowRates[id]!.toFixed(2)} of {result.exitCapacities[id]!.toFixed(2)} <span className="unit">people/s</span></> : null}
                  </span>
                </div>
                <div className={`bar ${cls}`}><span style={{ width: `${Math.min(100, u * 100)}%` }} /></div>
              </div>
            );
          })}
        </>
      ) : null}

      {result.unreachable.length > 0 ? (
        <p className="danger" role="alert">
          Unreachable: {result.unreachable.map((id) => (plan ? peopleSources(plan) : []).find((c) => c.id === id)?.label ?? id).join(', ')} cannot reach any exit.
        </p>
      ) : null}
      {!result.conservationPass ? <p className="danger" role="alert">Conservation check failed: people were created or lost. Do not trust these numbers.</p> : null}
    </section>
  );
}
