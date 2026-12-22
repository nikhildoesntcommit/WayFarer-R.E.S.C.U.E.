import { useCallback, useEffect, useRef, useState } from 'react';
import { exportBackup, importBackup, storageReport } from '../persistence/library';
import { wipeEverything } from '../persistence/wipe';
import { parsePlanFile, planFileText } from '../model/load';
import { downloadText } from '../utils/download';

const fmt = (b: number) => (b < 1024 ? `${b} B` : b < 1024 * 1024 ? `${Math.round(b / 1024)} kB` : b < 1024 ** 3 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.round(b / 1024 ** 3)} GB`);

/** MODEL-09: what is stored, how much room is left, keeping it, backing it up, and removing it. */
export function StorageSettings() {
  const [est, setEst] = useState<{ usage?: number; quota?: number } | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [rows, setRows] = useState<Awaited<ReturnType<typeof storageReport>> | null>(null);
  const [msg, setMsg] = useState('');
  const file = useRef<HTMLInputElement>(null);

  const refresh = useCallback(() => {
    navigator.storage?.estimate?.().then(setEst, () => setEst(null));
    navigator.storage?.persisted?.().then(setPersisted, () => setPersisted(null));
    storageReport().then(setRows, () => setRows([]));
  }, []);
  useEffect(refresh, [refresh]);

  const keep = async () => {
    const ok = await navigator.storage?.persist?.().catch(() => false);
    setPersisted(!!ok);
    setMsg(ok ? 'The browser will keep the app’s storage unless you clear it yourself.' : 'The browser did not agree to keep the storage. It usually agrees once the app is installed or used often; keep a backup meanwhile.');
  };
  const backup = async () => {
    try {
      downloadText(`wayfarer-backup-${new Date().toISOString().slice(0, 10)}.json`, await exportBackup(planFileText), 'application/json');
      setMsg('Backup saved. It holds every plan and scenario; results are not in it because they can be re-run from the seed.');
    } catch (e) { setMsg(`The backup could not be made: ${e instanceof Error ? e.message : String(e)}`); }
  };
  const restore = async (f: File) => {
    try {
      const n = await importBackup(await f.text(), (t) => parsePlanFile(t).plan);
      setMsg(`${n} plan${n === 1 ? '' : 's'} added from the backup. Nothing already here was replaced.`);
      refresh();
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  };
  const wipe = () => {
    const typed = window.prompt('This removes everything from this device: plans, results, settings, S.C.O.U.T. drills, the AI and the offline copy of the app. The app then opens as if for the first time. It cannot be undone. Type DELETE to go ahead.');
    if (typed === null) return;
    if (typed.trim().toUpperCase() !== 'DELETE') { setMsg('Nothing was removed, because DELETE was not typed.'); return; }
    wipeEverything();
  };

  return (
    <div className="setting" data-testid="storage-settings">
      <h3>Storage on this device</h3>
      <p>
        {est?.usage !== undefined ? <>The app uses <strong>{fmt(est.usage)}</strong>{est.quota ? <> of the {fmt(est.quota)} this browser allows it</> : null}. </> : null}
        {persisted === true ? 'The browser has agreed to keep it.' : persisted === false ? 'The browser may clear it when the device is short of space.' : null}
      </p>
      {rows && rows.length > 0 ? (
        <table className="data" data-testid="storage-table">
          <thead><tr><th scope="col">Project</th><th scope="col">Scenarios</th><th scope="col">Stored results</th><th scope="col">Size</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.projectId}><th scope="row">{r.name}</th><td className="n">{r.plans}</td><td className="n">{r.results}</td><td className="n">{fmt(r.bytes)}</td></tr>)}</tbody>
        </table>
      ) : null}
      <div className="ctl storage-ctl">
        {persisted === false ? <button className="btn small" onClick={keep} data-testid="storage-persist">Ask the browser to keep it</button> : null}
        <button className="btn small" onClick={backup} data-testid="storage-backup">Back up everything</button>
        <button className="btn small" onClick={() => file.current?.click()} data-testid="storage-restore">Restore a backup…</button>
        <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) restore(f); e.target.value = ''; }} data-testid="storage-restore-file" />
        <button className="btn small danger" onClick={wipe} data-testid="storage-wipe">Remove everything…</button>
      </div>
      {msg ? <p role="status" data-testid="storage-msg">{msg}</p> : null}
    </div>
  );
}
