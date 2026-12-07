import { assetUrl } from '../utils/url';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Stamp } from '../components/Modal';
import { statusKind } from '../results/NumbersPanel';
import { ContourMap } from '../results/ContourMap';
import { IndicatorTiles, useAnalysis } from '../results/Indicators';
import { useApp } from '../store';
import { planHash } from '../uq/manifest';
import { buildReport, reportJSON } from './generator';
import './print.css';
import { downloadText } from '../utils/download';
import { scanQualityRows } from '../scan/scanInfo';
import { ALL_SECTIONS, REPORT_SECTIONS, type ReportSection } from './pdfReport';

/** REP-02: the three roles a checked document carries. */
const SIGNOFF_ROLES = [
  { key: 'preparedBy', label: 'Prepared by' },
  { key: 'checkedBy', label: 'Checked by' },
  { key: 'approvedBy', label: 'Approved by' },
] as const;

export function ReportStage() {
  const nav = useNavigate();
  const { plan, scenario, result, findings, signoff, setSignoff, hydrated } = useApp();
  const [dataTier, setDataTier] = useState<string | undefined>();
  const [sections, setSections] = useState<Set<ReportSection>>(() => new Set(ALL_SECTIONS));
  const [pdf, setPdf] = useState<{ state: 'idle' | 'working' | 'done' | 'error'; note?: string }>({ state: 'idle' });

  useEffect(() => {
    if (!hydrated) return;
    if (!result) nav(plan ? '/simulate' : '/', { replace: true });
  }, [hydrated, result, plan, nav]);

  // the map path states which data tier it ran on
  useEffect(() => {
    if (!result?.mapStats) return;
    fetch(assetUrl('data/data-manifest.json'))
      .then((r) => r.json())
      .then((m: { tier?: string }) => setDataTier(m.tier))
      .catch(() => setDataTier('unknown'));
  }, [result]);

  const seed = plan?.masterSeed ?? scenario?.masterSeed ?? 0;
  const analysis = useAnalysis(plan, result);
  const model = useMemo(() => (result ? buildReport({ plan, scenario, result, findings, seed, dataTier, analysis }) : null), [plan, scenario, result, findings, seed, dataTier, analysis]);
  if (!result || !model) return <div className="page"><p className="muted">Loading…</p></div>;

  const download = () => {
    downloadText(`wayfarer-${(model.title || 'report').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}-seed${seed}.json`, reportJSON({ plan, scenario, result, findings, model }));
  };

  // REP-01: the PDF is made here, on the device; its code and fonts load only when asked for
  const downloadPdf = async () => {
    setPdf({ state: 'working' });
    const t0 = performance.now();
    try {
      const [{ buildPdfReport }, { loadReportFonts }] = await Promise.all([import('./pdfReport'), import('./pdf/fonts')]);
      const fonts = await loadReportFonts();
      const bytes = await buildPdfReport({ plan, scenario, result, findings, analysis, model, signoff, now: new Date(), sections: ALL_SECTIONS.filter((k) => sections.has(k)) }, fonts);
      downloadText(`wayfarer-${(model.title || 'report').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}-seed${seed}.pdf`, bytes, 'application/pdf');
      setPdf({ state: 'done', note: `PDF made on this device in ${((performance.now() - t0) / 1000).toFixed(1)} s (${Math.round(bytes.length / 1024)} KB).` });
    } catch (e) {
      setPdf({ state: 'error', note: `The PDF could not be made: ${(e as Error).message}` });
    }
  };
  const toggle = (k: ReportSection) => setSections((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  return (
    <div className="screen">
      <header className="topbar">
        <button className="btn small" onClick={() => nav('/results')}>← Results</button>
        <h2>Report</h2>
      </header>
      <div className="report-bar">
        {SIGNOFF_ROLES.map((r) => (
          <label className="field" key={r.key}>
            <span className="label">{r.label}</span>
            <input value={signoff[r.key]} maxLength={120} onChange={(e) => setSignoff({ [r.key]: e.target.value })} aria-label={`${r.label} (name)`} />
          </label>
        ))}
        <span style={{ flex: 1 }} />
        <button className="btn primary" onClick={() => void downloadPdf()} disabled={pdf.state === 'working' || sections.size === 0} data-testid="download-pdf">
          {pdf.state === 'working' ? 'Making the PDF…' : 'Download PDF'}
        </button>
        <button className="btn" onClick={() => window.print()} data-testid="print">Print</button>
        <button className="btn" onClick={download} data-testid="share-json">Share JSON</button>
      </div>
      <details className="report-sections" data-testid="report-sections">
        <summary>Sections in the PDF ({sections.size} of {ALL_SECTIONS.length})</summary>
        <div className="report-section-list">
          {ALL_SECTIONS.map((k) => (
            <label key={k} className="check">
              <input type="checkbox" checked={sections.has(k)} onChange={() => toggle(k)} data-testid={`section-${k}`} /> {REPORT_SECTIONS[k]}
            </label>
          ))}
        </div>
      </details>
      {pdf.note ? <p className={`report-pdf-note${pdf.state === 'error' ? ' danger' : ''}`} role="status" data-testid="pdf-status">{pdf.note}</p> : null}
      <div className="page" style={{ maxWidth: 'none' }}>
        <article className="report-sheet" data-testid="report">
          <header className="report-head">
            <div>
              <span className="label">{model.subtitle}</span>
              <h1>{model.title}</h1>
            </div>
            {result.mapStats ? <Stamp kind={statusKind(model.status)}>{model.status}</Stamp> : null}
          </header>
          {model.indicators.length > 0 ? (
            <>
              <h2>Indicators</h2>
              <IndicatorTiles indicators={model.indicators} />
            </>
          ) : null}

          <h2>Results</h2>
          <table className="data">
            <tbody>
              {model.rows.map((r) => (
                <tr key={r.label}>
                  <th scope="row" style={{ width: '45%' }}>{r.label}</th>
                  <td className="n" style={{ textAlign: 'left' }}>{r.value}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {model.exits.length > 0 ? (
            <>
              <h2>Exits</h2>
              <table className="data">
                <thead><tr><th>Exit</th><th>Share of crowd</th><th>People / trial</th><th>Mean queue</th></tr></thead>
                <tbody>
                  {model.exits.map((e) => (
                    <tr key={e.name}><td>{e.name}</td><td className="n">{e.share}</td><td className="n">{e.load}</td><td className="n">{e.queue}</td></tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : null}

          {plan && !result.mapStats ? (
            <>
              <h2>Crowd density</h2>
              <div className="report-map"><ContourMap plan={plan} result={result} /></div>
            </>
          ) : null}

          <h2>Findings</h2>
          {model.findings.length === 0 ? <p>No rule was triggered.</p> : null}
          {model.findings.map((f) => (
            <div key={f.n} className={`report-finding ${f.severity}`}>
              <span className="n">{f.n}.</span>
              <span className="sev">{f.severity} · {f.category}</span>
              <p style={{ margin: '2px 0' }}>{f.message}</p>
              <p style={{ margin: 0 }}><em>Recommendation:</em> {f.recommendation}</p>
            </div>
          ))}

          {plan?.scanInfo && !result.mapStats ? (
            <section data-testid="report-scan">
              <h2>Appendix: how the room was captured</h2>
              <table className="data">
                <tbody>
                  {scanQualityRows(plan.scanInfo).map((r) => (
                    <tr key={r.label}>
                      <th scope="row" style={{ width: '30%' }}>{r.label}</th>
                      <td style={{ textAlign: 'left' }}>{r.warn ? <strong>{r.value}</strong> : r.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : null}

          <div className="sign">
            {SIGNOFF_ROLES.map((r) => (
              <div key={r.key} data-testid={`sign-${r.key}`}>
                <div className="line">{signoff[r.key]}</div>
                <span className="label">{r.label}</span>
                <div className="line date" />
                <span className="label">Date</span>
              </div>
            ))}
          </div>

          <footer className="report-foot">
            Engine: {model.footer.model} · v{model.footer.version} · seed {model.footer.seed} · {model.footer.runs} trials · generated {model.footer.generated}
            {model.footer.dataTier ? <> · data tier: {model.footer.dataTier}</> : null}
            {plan && !result.mapStats ? (
              <><br /><span data-testid="report-fingerprint">Plan fingerprint {planHash(plan)} · constants {result.manifest?.constantsHash ?? '—'}. The JSON copy of this report carries the plan itself and checksums; “Verify a report” on the home screen checks it.</span></>
            ) : null}
            <br />
            {model.footer.disclaimer}
          </footer>
        </article>
      </div>
    </div>
  );
}
