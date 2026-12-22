import { saveStats } from '../persistence/db';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { APP } from '../constants';
import golden from '../engine/golden.json';
import { BENCH_SIZES, benchCase, fingerprint, GOLDEN_CASES, type BenchRow } from '../engine/selftest';
import { clearLog, onLog, readLog, type LogEntry } from './log';
import { downloadText } from '../utils/download';

type Check = { id: string; title: string; state: 'waiting' | 'running' | 'same' | 'different' | 'failed'; got?: string; want?: string };
const later = () => new Promise<void>((r) => window.setTimeout(r, 30));

/**
 * "Check this device" (ENG-16) and "Measure this device" (ENG-13). The check runs the recorded self-test cases and compares
 * the exact bits of the results with what every other device gets. The measurement times one trial at several crowd sizes.
 * Both run here on the device; the numbers can be saved as a file by the user and are sent nowhere.
 */
function DeviceChecks() {
  const [checks, setChecks] = useState<Check[]>(GOLDEN_CASES.map((c) => ({ id: c.id, title: c.title, state: 'waiting' })));
  const [bench, setBench] = useState<BenchRow[]>([]);
  const [busy, setBusy] = useState<'' | 'check' | 'bench'>('');
  const runChecks = async () => {
    setBusy('check');
    for (const c of GOLDEN_CASES) {
      setChecks((l) => l.map((x) => (x.id === c.id ? { ...x, state: 'running' } : x)));
      await later();
      const want = (golden as { id: string; hash: string }[]).find((g) => g.id === c.id)?.hash;
      try {
        const got = fingerprint(c).hash;
        setChecks((l) => l.map((x) => (x.id === c.id ? { ...x, state: got === want ? 'same' : 'different', got, want } : x)));
      } catch (e) {
        setChecks((l) => l.map((x) => (x.id === c.id ? { ...x, state: 'failed', got: e instanceof Error ? e.message : String(e), want } : x)));
      }
      await later();
    }
    setBusy('');
  };
  const runBench = async () => {
    setBusy('bench');
    setBench([]);
    await later();
    benchCase(100, 1); // warm up
    for (const n of BENCH_SIZES) {
      await later();
      const row = benchCase(n, 3);
      setBench((b) => [...b, row]);
      if (row.trialMs > 20_000) break; // a device this slow has told us what we need to know
    }
    setBusy('');
  };
  const saveBench = () => {
    const nav = navigator as Navigator & { deviceMemory?: number };
    const record = {
      device: nav.userAgent, kind: 'browser', when: new Date().toISOString().slice(0, 10), engine: APP.modelVersion, appVersion: APP.version,
      cores: nav.hardwareConcurrency, memoryGB: nav.deviceMemory, checks: checks.map((c) => ({ id: c.id, state: c.state, got: c.got })),
      rows: bench.map((r) => ({ people: r.people, setupMs: Math.round(r.setupMs), trialMs: Math.round(r.trialMs), simulatedS: Math.round(r.simulatedS) })),
    };
    downloadText(`wayfarer-device-${record.when}.json`, JSON.stringify(record, null, 1));
  };
  const allSame = checks.every((c) => c.state === 'same');
  const anyBad = checks.some((c) => c.state === 'different' || c.state === 'failed');
  return (
    <>
      <section className="panel stack">
      <h3>Check this device</h3>
      <p className="muted">Runs three recorded scenarios and compares the results, bit for bit, with what the app computes everywhere else. If they match, a result from this device can be reproduced exactly on any other.</p>
      <p><button className="btn primary" disabled={busy !== ''} onClick={() => void runChecks()} data-testid="selftest-run">{busy === 'check' ? 'Checking…' : 'Run the check'}</button></p>
      <table className="data" data-testid="selftest">
        <tbody>
          {checks.map((c) => (
            <tr key={c.id} data-testid={`selftest-${c.id}`} data-state={c.state}>
              <th scope="row">{c.title}</th>
              <td className={c.state === 'same' ? 'ok' : c.state === 'different' || c.state === 'failed' ? 'danger' : 'muted'}>
                {c.state === 'waiting' ? 'not run yet' : c.state === 'running' ? 'running…' : c.state === 'same' ? `identical (${c.got})` : c.state === 'different' ? `DIFFERENT: this device ${c.got}, expected ${c.want}` : `could not run: ${c.got}`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {allSame ? <p className="ok" data-testid="selftest-ok">This device computes exactly the same results as every other.</p> : null}
      {anyBad ? <p className="danger" role="alert" data-testid="selftest-bad">This device does not reproduce the recorded results. Results from it should not be compared with results from other devices. Please report this with the saved file below.</p> : null}

      </section>
      <section className="panel stack">
      <h3>Measure this device</h3>
      <p className="muted">Times one trial of a hall with 100, 500, 1,200 and 3,000 people. A full run is up to 200 trials, shared over the device’s processor cores. The app freezes for a few seconds while it measures.</p>
      <p>
        <button className="btn" disabled={busy !== ''} onClick={() => void runBench()} data-testid="bench-run">{busy === 'bench' ? 'Measuring…' : 'Measure'}</button>{' '}
        <button className="btn" disabled={bench.length === 0 || busy !== ''} onClick={saveBench} data-testid="bench-save">Save the result as a file</button>
      </p>
      {bench.length > 0 ? (
        <table className="data" data-testid="bench">
          <thead><tr><th>People</th><th>Set-up</th><th>One trial</th><th>Simulated time</th></tr></thead>
          <tbody>
            {bench.map((r) => (
              <tr key={r.people}><td className="n">{r.people}</td><td className="n">{Math.round(r.setupMs)} ms</td><td className="n">{Math.round(r.trialMs)} ms</td><td className="n">{Math.round(r.simulatedS)} s</td></tr>
            ))}
          </tbody>
        </table>
      ) : null}
      </section>
    </>
  );
}

/** What a bug report needs, with nothing personal in it: no plan, no names, no positions. */
export function diagnosticsBundle(entries: LogEntry[]): string {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  return JSON.stringify({
    app: APP.name, version: APP.version, engine: APP.modelVersion, built: typeof __BUILD_DATE__ !== 'undefined' ? __BUILD_DATE__ : 'dev',
    when: new Date().toISOString(),
    device: { userAgent: nav?.userAgent, cores: nav?.hardwareConcurrency, memoryGB: (nav as unknown as { deviceMemory?: number } | undefined)?.deviceMemory, language: nav?.language },
    screen: typeof window !== 'undefined' ? { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio } : undefined,
    log: entries,
  }, null, 2);
}

/**
 * Diagnostics (PLAT-13): what went wrong on this device, kept on this device. Nothing here is sent anywhere; the user can
 * copy or save it to attach to a bug report.
 */
export function DiagnosticsPage({ extra }: { extra?: React.ReactNode }) {
  const [entries, setEntries] = useState<LogEntry[]>(() => readLog());
  const [copied, setCopied] = useState(false);
  useEffect(() => onLog(() => setEntries(readLog())), []);
  const bundle = () => diagnosticsBundle(entries);
  const save = () => {
    downloadText(`wayfarer-diagnostics-${new Date().toISOString().slice(0, 10)}.json`, bundle());
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(bundle()); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { save(); }
  };
  return (
    <div className="screen">
      <header className="topbar">
        <Link to="/" className="btn small">Home</Link>
        <h2>Diagnostics</h2>
      </header>
      <main className="page" aria-label="Diagnostics">
        <p className="muted">Check that this device computes what every other does, and see what has gone wrong on it. Nothing here is sent anywhere.</p>
        <DeviceChecks />
        <p className="small" data-testid="diag-autosave">
          {saveStats.count > 0
            ? <>Last autosave: <span className="num" data-testid="diag-autosave-ms">{saveStats.lastMs.toFixed(1)}</span> ms, plan stored as <span className="num">{Math.round(saveStats.lastBytes / 1024)}</span> kB (pictures are stored separately).</>
            : 'No autosave yet in this session.'}
        </p>
        {extra}
        <section className="panel stack">
        <h3>Problem log</h3>
        <p className="muted">Error messages and the kind of device, with no plan, names or positions. Save it to send with a bug report.</p>
        <p>
          <button className="btn small" onClick={() => void copy()} data-testid="diag-copy">{copied ? 'Copied' : 'Copy'}</button>{' '}
          <button className="btn small" onClick={save} data-testid="diag-save">Save as a file</button>{' '}
          <button className="btn small" onClick={clearLog} disabled={entries.length === 0} data-testid="diag-clear">Clear</button>
        </p>
        {entries.length === 0 ? <p data-testid="diag-empty">Nothing has gone wrong on this device.</p> : (
          <table className="data" data-testid="diag-log">
            <thead><tr><th>When</th><th>Kind</th><th>Where</th><th>What</th></tr></thead>
            <tbody>
              {[...entries].reverse().map((e, i) => (
                <tr key={`${e.t}-${i}`}>
                  <td className="n">{new Date(e.t).toLocaleString()}</td>
                  <td>{e.kind}</td>
                  <td>{e.where ?? ''}</td>
                  <td style={{ wordBreak: 'break-word' }}>{e.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        </section>
      </main>
    </div>
  );
}
