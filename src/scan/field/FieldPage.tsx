/**
 * SCAN-01. The field test of the scanner, on the phone or a laptop: type the room's tape (or laser) measurements, add
 * the scans made in it (plan files of any method, raw recordings of the AR scan), and see each one compared with the
 * measurements against the targets of the plan. The same comparison makes docs/scan/field-results.md.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { APP } from '../../constants';
import { downloadText } from '../../utils/download';
import { compareScan, referenceOutline, TARGETS, type TargetClass } from './compare';
import { EMPTY_FORM, formFromReference, referenceFromForm, type ReferenceForm } from './form';
import { fieldSlug } from './names';
import { compareAll, parseReference, readScanFile, resultsMarkdown, summarise, type FieldScan } from './session';

const FORM_KEY = 'wayfarer.field.reference.v1';
const cm = (m: number) => (Number.isFinite(m) ? `${(m * 100).toFixed(1)} cm` : '–');
const pc = (r: number) => (Number.isFinite(r) ? `${(r * 100).toFixed(1)} %` : '–');

function loadForm(): ReferenceForm {
  try { return { ...EMPTY_FORM, ...(JSON.parse(localStorage.getItem(FORM_KEY) ?? '{}') as Partial<ReferenceForm>) }; } catch { return EMPTY_FORM; }
}

export function FieldPage() {
  const [form, setForm] = useState<ReferenceForm>(loadForm);
  const [scans, setScans] = useState<FieldScan[]>([]);
  const [busy, setBusy] = useState('');
  const [fileError, setFileError] = useState('');
  useEffect(() => { try { localStorage.setItem(FORM_KEY, JSON.stringify(form)); } catch { /* not remembered */ } }, [form]);

  const parsed = useMemo(() => referenceFromForm(form), [form]);
  const ref = 'ref' in parsed ? parsed.ref : null;
  const check = useMemo(() => {
    if (!ref) return null;
    const o = referenceOutline(ref);
    const c = compareScan({ outline: o.corners, doors: [] }, ref);
    return { closureM: o.closureM, diag: c.reference.diagonals, area: c.reference.areaM2 };
  }, [ref]);
  const rows = useMemo(() => (ref ? compareAll(ref, scans) : []), [ref, scans]);
  const groups = useMemo(() => summarise(rows), [rows]);

  const set = (k: keyof ReferenceForm) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const addScans = async (files: FileList | null) => {
    if (!files?.length) return;
    setFileError('');
    const out: FieldScan[] = [];
    const problems: string[] = [];
    for (const [i, f] of [...files].entries()) {
      setBusy(`Reading ${f.name} (${i + 1} of ${files.length})…`);
      try { out.push(await readScanFile(f.name, await f.text())); } catch (e) { problems.push(`${f.name}: ${e instanceof Error ? e.message : String(e)}`); }
    }
    setBusy('');
    setScans((s) => [...s.filter((x) => !out.some((o) => o.file === x.file)), ...out]);
    if (problems.length) setFileError(problems.join(' '));
  };

  const loadReference = async (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    try { setForm(formFromReference(parseReference(await f.text()))); setFileError(''); } catch (e) { setFileError(`${f.name}: ${e instanceof Error ? e.message : String(e)}`); }
  };

  return (
    <div className="screen">
      <header className="topbar">
        <Link to="/scan" className="btn small">← Scan</Link>
        <h2>Field test of the scanner</h2>
      </header>
      <main className="page field-page" aria-label="Field test of the scanner">
        <p>
          How accurate a scan is can only be found by scanning real rooms whose size is known. Measure the room by hand,
          scan it (on the AR scan, open <em>Field test of the scanner</em> to keep a raw recording; with any other method,
          save the plan file without correcting anything), then add the files here. Nothing leaves this device.
        </p>

        <section className="panel" aria-labelledby="field-ref-h">
          <h3 id="field-ref-h">1. The room, measured by hand</h3>
          <p className="muted">Letter the corners A, B, C … going clockwise round the room. Measure each wall corner to corner at about 1.5 m above the floor, twice, and type the mean.</p>
          <div className="field-grid">
            <label className="field"><span className="label">Room</span><input value={form.room} onChange={set('room')} data-testid="field-room" /></label>
            <label className="field wide"><span className="label">Walls AB, BC, CD … (m)</span><input value={form.walls} onChange={set('walls')} placeholder="6.02, 4.11, 6.03, 4.10" inputMode="decimal" data-testid="field-walls" /></label>
            <label className="field"><span className="label">Corners that are not square (inside angle)</span><input value={form.angles} onChange={set('angles')} placeholder="D=270" data-testid="field-angles" /></label>
            <label className="field"><span className="label">Diagonals (m)</span><input value={form.diagonals} onChange={set('diagonals')} placeholder="AC=7.25, BD=7.24" data-testid="field-diagonals" /></label>
            <label className="field wide"><span className="label">Doors: wall, distance from its first corner, clear width (m), one per line</span><textarea rows={2} value={form.doors} onChange={set('doors')} placeholder="BC 0.50 0.90" data-testid="field-doors" /></label>
            <label className="field"><span className="label">Ceiling height (m)</span><input value={form.ceiling} onChange={set('ceiling')} placeholder="2.80, 2.81" inputMode="decimal" data-testid="field-ceiling" /></label>
            <label className="field wide"><span className="label">Notes (lighting, glass, mirrors…)</span><input value={form.notes} onChange={set('notes')} data-testid="field-notes" /></label>
          </div>
          {'problems' in parsed && (form.room || form.walls) ? <ul className="warn-text" data-testid="field-problems">{parsed.problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
          {check ? (
            <p data-testid="field-refcheck">
              The measurements {check.closureM < 0.05 ? 'close' : <strong className="warn-text">do not close</strong>}: the outline built from them misses its start by {cm(check.closureM)}.
              {check.diag.map((d, i) => <span key={i}> Diagonal {String.fromCharCode(65 + d.from)}{String.fromCharCode(65 + d.to)}: measured {d.measuredM.toFixed(2)} m, {d.fromWallsM.toFixed(2)} m from the walls{Math.abs(d.fromWallsM - d.measuredM) > 0.05 ? <strong className="warn-text"> (check the angles)</strong> : null}.</span>)}
              {' '}Floor area {check.area.toFixed(2)} m².
            </p>
          ) : null}
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button className="btn small" disabled={!ref} onClick={() => ref && downloadText(`${fieldSlug(ref.room)}-reference.json`, `${JSON.stringify(ref, null, 1)}\n`)} data-testid="field-save-ref">Save the reference sheet</button>
            <label className="btn small">Open a reference sheet…<input type="file" accept=".json,application/json" hidden onChange={(e) => { void loadReference(e.target.files); e.target.value = ''; }} data-testid="field-load-ref" /></label>
          </div>
        </section>

        <section className="panel" aria-labelledby="field-scans-h">
          <h3 id="field-scans-h">2. The scans</h3>
          <label className="btn">Add scan files…<input type="file" accept=".json,application/json" multiple hidden onChange={(e) => { void addScans(e.target.files); e.target.value = ''; }} data-testid="field-scans" /></label>
          {scans.length ? <button className="btn small" onClick={() => setScans([])} style={{ marginLeft: 8 }}>Clear</button> : null}
          {busy ? <p aria-live="polite">{busy}</p> : null}
          {fileError ? <p className="danger" role="alert">{fileError}</p> : null}
          <p className="muted">Plan files are compared as they were saved. Raw recordings are replayed through this version of the scanner ({APP.version}). Each scan is held to the target of its kind: depth camera, no AR, or LiDAR.</p>
        </section>

        {ref && rows.length ? (
          <section className="panel" aria-labelledby="field-res-h">
            <h3 id="field-res-h">3. Results</h3>
            <div data-testid="field-summary">
              {(['depth', 'no-ar', 'lidar'] as TargetClass[]).filter((cls) => groups.some((g) => g.cls === cls)).map((cls) => (
                <div key={cls}>
                  <h4>{TARGETS[cls].label}</h4>
                  <table className="data">
                    <thead><tr><th>Method</th><th>Phone</th><th>Scans</th><th>Length error, median / 95 %</th><th>Area error, median / worst</th><th>Doors found</th><th>Met the target</th></tr></thead>
                    <tbody>
                      {groups.filter((g) => g.cls === cls).map((g, i) => (
                        <tr key={i}><td>{g.method}</td><td>{g.phone}</td><td className="n">{g.repeats}</td><td className="n">{cm(g.lengthMedianM)} / {cm(g.length95M)}</td><td className="n">{pc(g.areaMedianRel)} / {pc(g.areaWorstRel)}</td><td className="n">{g.doorsTotal ? `${g.doorsFound} of ${g.doorsTotal}` : '–'}</td><td className="n">{g.met} of {g.repeats}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
            <h4>Every scan</h4>
            <div className="table-scroll">
              <table className="data" data-testid="field-results">
                <thead><tr><th>File</th><th>Walls within tolerance</th><th>Missing walls</th><th>Area</th><th>Doors</th><th>Ceiling</th><th>Target</th><th>Why not</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.scan.file}>
                      <td>{r.scan.file}{r.scan.replayed ? ' (replayed)' : ''}</td>
                      {r.comparison && r.verdict ? (
                        <>
                          <td className="n">{r.verdict.lengths.within} of {r.verdict.lengths.total}</td>
                          <td>{r.comparison.missingWalls.join(', ') || '–'}</td>
                          <td className="n">{pc(r.comparison.area.relative)}</td>
                          <td>{r.comparison.doors.found.length} found, {r.comparison.doors.missed.length} missed, {r.comparison.doors.invented} invented</td>
                          <td className="n">{r.comparison.ceiling ? cm(r.comparison.ceiling.errorM) : '–'}</td>
                          <td className={r.verdict.met ? 'ok' : 'warn-text'}>{r.verdict.met ? 'met' : 'not met'}</td>
                          <td>{r.verdict.reasons.join('; ') || '–'}</td>
                        </>
                      ) : (
                        <td colSpan={7} className="warn-text">{r.scan.problem ?? 'No room in this file.'}</td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="row" style={{ gap: 8, marginTop: 8 }}>
              <button className="btn small" onClick={() => downloadText(`${fieldSlug(ref.room)}-results.md`, resultsMarkdown([ref], rows, { appVersion: APP.version, generatedBy: 'the field page of the app' }), 'text/markdown')} data-testid="field-save-results">Save the results</button>
            </div>
          </section>
        ) : null}
        <p className="muted">
          To add a session to the repository, put the reference sheet (as <code>reference.json</code>) and the scan files
          in <code>docs/scan/field/&lt;room&gt;/</code> and run <code>npm run field:results</code>.
        </p>
      </main>
    </div>
  );
}
