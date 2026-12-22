import { useEffect, useState } from 'react';
import type { BuildingAnalysis } from '../analysis/analyse';
import type { Passage } from '../insights/useInsights';
import { describeScenario, reportJSON } from '../report/generator';
import { Info } from '../help/Info';
import { replayInWorker } from '../engine/replay';
import { useApp } from '../store';
import type { Plan, SimulationResult } from '../types';
import { planHash } from '../uq/manifest';
import { downloadText } from '../utils/download';
import { assetUrl } from '../utils/url';
import type { Experiment } from './experiments';
import { mapGridsZip } from './mapGrids';
import type { Measures } from './measures';
import { curvesCSV, pedpyTrajectory, resultJSON, roomNames, trialsCSV } from './tables';

/** REP-02: the three roles a checked document carries. */
const ROLES = [['preparedBy', 'Prepared by'], ['checkedBy', 'Checked by'], ['approvedBy', 'Approved by']] as const;

export interface ReportFiles {
  title: string;
  state: { kind: 'idle' | 'working' | 'done' | 'error'; note?: string };
  pdf: () => Promise<void>;
  json: () => void;
}

/** REP-01: the report as a PDF and as data, made here on the device from what is on the screen. */
export function useReportFiles({ measures, passages, analysis, tried }: { measures: Measures | null; passages: Passage[]; analysis: BuildingAnalysis | null; tried: Experiment[] }): ReportFiles {
  const { plan, scenario, result, findings, signoff } = useApp();
  const [state, setState] = useState<ReportFiles['state']>({ kind: 'idle' });
  const [dataTier, setDataTier] = useState<string | undefined>();
  const isMap = !!result?.mapStats;
  // the map path states which data it ran on
  useEffect(() => {
    if (!isMap) return;
    fetch(assetUrl('data/data-manifest.json')).then((r) => r.json()).then((m: { tier?: string }) => setDataTier(m.tier)).catch(() => setDataTier('unknown'));
  }, [isMap]);

  const title = isMap && scenario ? describeScenario(scenario) : plan?.name ?? 'Evacuation';
  const seed = (isMap ? scenario?.masterSeed : plan?.masterSeed) ?? 0;
  const name = `wayfarer-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}-seed${seed}`;
  const input = { title, plan: isMap ? null : plan, scenario: isMap ? scenario : null, seed, dataTier, measures, passages, tried };
  return {
    title, state,
    json: () => { if (result) downloadText(`${name}.json`, reportJSON({ ...input, result, findings, analysis })); },
    pdf: async () => {
      if (!result) return;
      setState({ kind: 'working' });
      try {
        // its code and fonts load only when asked for
        const [{ buildPdfReport }, { loadReportFonts }] = await Promise.all([import('../report/pdfReport'), import('../report/pdf/fonts')]);
        const bytes = await buildPdfReport({ ...input, result, signoff, now: new Date() }, await loadReportFonts());
        downloadText(`${name}.pdf`, bytes, 'application/pdf');
        setState({ kind: 'done', note: `Saved ${name}.pdf (${Math.round(bytes.length / 1024)} KB).` });
      } catch (e) {
        setState({ kind: 'error', note: `The PDF could not be made: ${(e as Error).message}` });
      }
    },
  };
}

const safeName = (s: string): string => s.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'plan';

/** The measured result as files, for a spreadsheet or another program. */
function Files({ plan, result, analysis, json }: { plan: Plan | null; result: SimulationResult; analysis: BuildingAnalysis | null; json: () => void }) {
  const [busy, setBusy] = useState(false);
  if (!plan || result.mapStats) return <ul className="file-list"><li><button className="btn small" onClick={json} data-testid="share-json">JSON</button><span>The scenario and every figure</span></li></ul>;
  const base = safeName(plan.name);
  const seed = result.manifest?.seed ?? plan.masterSeed;
  const names = roomNames(analysis);
  const paths = async () => {
    setBusy(true);
    try {
      const { trace } = await replayInWorker(plan, seed, 0).promise;
      downloadText(`${base}-trial-1-trajectories.txt`, pedpyTrajectory(trace, { trial: 1, seed, plan: plan.name }), 'text/plain');
    } finally { setBusy(false); }
  };
  return (
    <ul className="file-list">
      <li><button className="btn small" onClick={json} data-testid="share-json">JSON</button><span>The plan and the figures in the report</span></li>
      <li><button className="btn small" onClick={() => downloadText(`${base}-result.json`, resultJSON(result), 'application/json')} data-testid="export-json">JSON</button><span>The whole result, with every map and every run</span></li>
      <li><button className="btn small" onClick={() => downloadText(`${base}-trials.csv`, trialsCSV(result, plan, names), 'text/csv')} data-testid="export-trials">CSV</button><span>One row for each run: what went in and what came out</span></li>
      <li><button className="btn small" onClick={() => downloadText(`${base}-curves.csv`, curvesCSV(result, plan, names), 'text/csv')} data-testid="export-curves">CSV</button><span>People out over time</span></li>
      {result.maps ? <li><button className="btn small" onClick={() => downloadText(`${base}-maps.zip`, mapGridsZip(plan, result), 'application/zip')} data-testid="export-maps">ZIP</button><span>Every map as a grid, for GIS programs</span></li> : null}
      <li><button className="btn small" disabled={busy} onClick={() => void paths()} data-testid="export-trajectories">{busy ? 'Working…' : 'TXT'}</button><span>Everyone’s path in the first run, for PedPy</span></li>
    </ul>
  );
}

export function SaveReport({ files, analysis }: { files: ReportFiles; analysis: BuildingAnalysis | null }) {
  const { plan, result, signoff, setSignoff } = useApp();
  const working = files.state.kind === 'working';
  return (
    <section className="panel save-report" aria-label="Report" data-testid="save-report">
      <div className="sr-main">
        <h2>Take it with you</h2>
        <p>The report has everything on this page, the plan, and how it was worked out.</p>
        <div className="sr-names">
          {ROLES.map(([key, label]) => (
            <label className="field" key={key}><span className="label">{label}</span><input type="text" value={signoff[key]} maxLength={120} autoComplete="off" onChange={(e) => setSignoff({ [key]: e.target.value })} /></label>
          ))}
        </div>
        <button className="btn primary" onClick={() => void files.pdf()} disabled={working} data-testid="download-pdf">{working ? 'Saving…' : 'Save the report (PDF)'}</button>
        {files.state.note ? <p className={files.state.kind === 'error' ? 'danger' : 'muted'} role="status" data-testid="pdf-status">{files.state.note}</p> : null}
        {plan && result && !result.mapStats ? <p className="muted small" data-testid="report-fingerprint">Plan fingerprint {planHash(plan)}, seed {plan.masterSeed}, {result.runs} runs.</p> : null}
      </div>
      <details className="sr-files" data-testid="files"><summary>Data files</summary><div className="muted">The numbers behind this page, for a spreadsheet or another program. <Info topic="results.files" /></div>{result ? <Files plan={plan} result={result} analysis={analysis} json={files.json} /> : null}</details>
    </section>
  );
}
