import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { APP } from '../constants';
import { clearLog, onLog, readLog, type LogEntry } from './log';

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
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bundle()], { type: 'application/json' }));
    a.download = `wayfarer-diagnostics-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(bundle()); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { save(); }
  };
  return (
    <div className="screen">
      <header className="topbar">
        <Link to="/" className="btn small">← Home</Link>
        <h2>Diagnostics</h2>
      </header>
      <main className="page" aria-label="Diagnostics">
        <p className="muted">Problems the app ran into on this device. This stays on the device: nothing is sent anywhere. It contains no plan, names or positions, only error messages and the kind of device. Attach it to a bug report if you choose to.</p>
        {extra}
        <h3>Problem log</h3>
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
      </main>
    </div>
  );
}
