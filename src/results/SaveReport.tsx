import { useEffect, useState } from 'react';
import type { BuildingAnalysis } from '../analysis/analyse';
import type { Passage } from '../insights/useInsights';
import { describeScenario, reportJSON } from '../report/generator';
import { useApp } from '../store';
import { planHash } from '../uq/manifest';
import { downloadText } from '../utils/download';
import { assetUrl } from '../utils/url';
import type { Measures } from './measures';

/** REP-02: the three roles a checked document carries. */
const ROLES = [['preparedBy', 'Prepared by'], ['checkedBy', 'Checked by'], ['approvedBy', 'Approved by']] as const;

export interface ReportFiles {
  title: string;
  state: { kind: 'idle' | 'working' | 'done' | 'error'; note?: string };
  pdf: () => Promise<void>;
  json: () => void;
}

/** REP-01: the report as a PDF and as data, made here on the device from what is on the screen. */
export function useReportFiles({ measures, passages, analysis }: { measures: Measures | null; passages: Passage[]; analysis: BuildingAnalysis | null }): ReportFiles {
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
  const input = { title, plan: isMap ? null : plan, scenario: isMap ? scenario : null, seed, dataTier, measures, passages };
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

export function SaveReport({ files }: { files: ReportFiles }) {
  const { plan, result, signoff, setSignoff } = useApp();
  const working = files.state.kind === 'working';
  return (
    <section className="panel save-report" aria-label="Report" data-testid="save-report">
      <h2>Report</h2>
      <p>These results as a PDF, with the plan and how they were worked out.</p>
      <div className="sr-names">
        {ROLES.map(([key, label]) => (
          <label className="field" key={key}><span className="label">{label}</span><input type="text" value={signoff[key]} maxLength={120} onChange={(e) => setSignoff({ [key]: e.target.value })} /></label>
        ))}
      </div>
      <div className="actions">
        <button className="btn primary" onClick={() => void files.pdf()} disabled={working} data-testid="download-pdf">{working ? 'Saving…' : 'Save PDF'}</button>
        <button className="btn" onClick={files.json} data-testid="share-json">Save data (JSON)</button>
      </div>
      {files.state.note ? <p className={files.state.kind === 'error' ? 'danger' : 'muted'} role="status" data-testid="pdf-status">{files.state.note}</p> : null}
      {plan && result && !result.mapStats ? <p className="muted small" data-testid="report-fingerprint">Plan fingerprint {planHash(plan)}, seed {plan.masterSeed}, {result.runs} runs.</p> : null}
    </section>
  );
}
