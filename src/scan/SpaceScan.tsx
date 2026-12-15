import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApp } from '../store';
import { PlanThumb } from '../library/PlanThumb';
import { PlanView } from '../view3d/View3D';
import { arSupported } from './arSupport';
import { CameraPrivacy } from './CameraPrivacy';
import { RoomPlanFormatError, storiesOf, type DoorAnswer, type RoomPlanCapture } from './roomplan/capture';
import { convertCapture, readScan, type DoorCheck } from './roomplan/convert';
import type { Plan } from '../types';
import { runSpaceCapture, spaceCaptureAvailable, type SpaceCaptureSupport } from './roomplan/native';

/**
 * The one way to scan. "Start scan" uses the best the device has, without asking which:
 *  - the iPhone app: the Space scan with the net (LiDAR and RoomPlan if there is LiDAR, else the camera and ARKit);
 *  - a browser with AR (Android, Chrome): the AR room scan;
 *  - another phone: tracing the walls from one spot;
 *  - a computer: nothing to scan with, so a scan file can be opened, or the practice scan tried.
 * A Space scan is then reviewed here: the map in 3-D or 2-D, and every doorway the scan could not be sure of is asked about
 * before the plan can be used, so that a cupboard never becomes a way out.
 */
export function SpaceScan() {
  const nav = useNavigate();
  const setPlan = useApp((s) => s.setPlan);
  const setSource = useApp((s) => s.setSource);
  const [app, setApp] = useState<SpaceCaptureSupport | null>(null);
  const [ar, setAr] = useState<boolean | null>(null);
  const [cap, setCap] = useState<RoomPlanCapture | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [story, setStory] = useState<number | undefined>(undefined);
  const [furniture, setFurniture] = useState(true);
  useEffect(() => {
    let alive = true;
    void spaceCaptureAvailable().then((v) => alive && setApp(v));
    void arSupported().then((v) => alive && setAr(v));
    return () => { alive = false; };
  }, []);
  const phone = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
  const way = app === null || ar === null ? null : app.available ? 'app' : ar ? 'ar' : phone ? 'trace' : 'none';

  const load = (raw: string) => {
    try {
      setCap(readScan(JSON.parse(raw)));
      setText(raw);
      setProblem(null);
      setStory(undefined);
    } catch (e) {
      setCap(null);
      setProblem(e instanceof RoomPlanFormatError ? e.message : 'This file is not a scan (it is not readable as one).');
    }
  };
  const start = async () => {
    if (way === 'ar') { nav('/scan/room'); return; }
    if (way === 'trace') { nav('/scan/sweep'); return; }
    setBusy(true);
    setProblem(null);
    try {
      const r = await runSpaceCapture();
      if (r.json) load(r.json);
    } catch (e) {
      setProblem((e as Error).message || 'The scan stopped.');
    } finally {
      setBusy(false);
    }
  };
  const converted = useMemo(() => {
    if (!cap) return null;
    try {
      return convertCapture(cap, { story, furniture });
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [cap, story, furniture]);
  const stories = cap ? storiesOf(cap) : [];
  const answer = (id: string, a: DoorAnswer) => setCap((c) => (c ? { ...c, answers: { ...c.answers, [id]: a } } : c));
  const save = () => {
    if (!text) return;
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `space-scan-${new Date(cap?.capturedAt || Date.now()).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  const r = converted && !('error' in converted) ? converted : null;
  const open = r ? r.report.doorChecks.filter((d) => d.verdict === 'ask' && d.isExit).length : 0;
  const use = () => {
    if (!r || open) return;
    setSource('camera');
    setPlan(r.plan);
    nav('/mark');
  };

  return (
    <div className="screen">
      <header className="topbar">
        <Link to="/" className="btn small" data-testid="scan-back">← Home</Link>
        <h2>Scan a space</h2>
      </header>
      <main className="page" aria-label="Scan a space">
        {cap ? null : <CameraPrivacy />}
        <div className="setting">
          <div className="ctl">
            {way === null || way === 'none'
              ? <span className="btn" aria-disabled="true">{way === null ? 'Checking…' : 'No scanner on this device'}</span>
              : <button className={cap ? 'btn' : 'btn primary'} onClick={() => void start()} disabled={busy} data-testid="scan-start">{busy ? 'Scanning…' : cap ? 'Scan again' : 'Start scan'}</button>}
            {' '}
            <label className="btn" data-testid="space-open">
              Open a scan file
              <input type="file" accept=".json,application/json" hidden data-testid="space-file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.text().then(load); e.target.value = ''; }} />
            </label>
          </div>
          <p data-testid="scan-way">{way === 'app'
            ? app?.lidar
              ? 'Walk round each room. The blue grid clears and a white net covers every surface the LiDAR scanner has measured; walls, doors, windows and furniture are found as you go. Press Next room at each doorway, then Finish.'
              : 'This phone has no LiDAR scanner, so the camera makes the net: walk round each room until no blue is left, from floor to ceiling. Press Way out at each door that leads outside, Next room as you go through a doorway, then Finish.'
            : way === 'ar' ? 'Walk round the room with the camera on the walls. The plan fills in as you go.'
            : way === 'trace' ? 'This browser has no AR, so you trace the foot of each wall from one spot. For the full scan with the net, use the WayFarer iPhone app.'
            : way === 'none' ? 'The full scan runs in the WayFarer iPhone app. A scan saved there opens here.' : 'Checking what this device can do…'}</p>
        </div>
        {problem ? <p className="danger" role="alert" data-testid="space-problem">{problem}</p> : null}
        {converted && 'error' in converted ? <p className="danger" role="alert" data-testid="space-problem">The scan could not be turned into a plan: {converted.error}</p> : null}
        {r ? (
          <section className="panel" aria-label="What was scanned" data-testid="space-review">
            <div className="space-preview contour-box">
              <PlanView plan={r.plan} label="The scanned space in 3-D" testId="space-view" first="3d"><PlanThumb plan={r.plan} size={320} /></PlanView>
            </div>
            <p data-testid="space-summary">
              {r.report.rooms || 1} room{(r.report.rooms || 1) === 1 ? '' : 's'}, {r.report.walls} walls, {r.report.doors} doors and openings, {r.report.windows} windows, {r.report.furniture} pieces of furniture{r.report.stairs ? `, ${r.report.stairs} stairs` : ''}.
              {' '}{r.plan.container?.heightM ? `Ceiling height ${r.plan.container.heightM.toFixed(2)} m (measured).` : 'Ceiling height not measured.'}
            </p>
            <Doorways plan={r.plan} checks={r.report.doorChecks} answer={answer} />
            {stories.length > 1 ? (
              <label className="field">
                <span className="label">Floor</span>
                <select value={r.report.story} onChange={(e) => setStory(Number(e.target.value))} data-testid="space-story">
                  {stories.map((s) => <option key={s.story} value={s.story}>{s.story === 0 ? 'The floor the scan started on' : `Floor ${s.story > 0 ? '+' : ''}${s.story}`} ({s.rooms} room{s.rooms === 1 ? '' : 's'})</option>)}
                </select>
              </label>
            ) : null}
            <div className="setting">
              <h4 id="space-furniture-t">Keep the furniture it found, as rough blocks</h4>
              <div className="ctl"><input className="switch" type="checkbox" role="switch" aria-labelledby="space-furniture-t" checked={furniture} onChange={(e) => setFurniture(e.target.checked)} data-testid="space-furniture" /></div>
            </div>
            {r.report.issues.length ? <><h4>Still to check on the plan</h4><ul data-testid="space-issues">{r.report.issues.map((a) => <li key={a}>{a}</li>)}</ul></> : null}
            <details>
              <summary>What was repaired and assumed</summary>
              <p className="muted">{r.report.joined} wall end{r.report.joined === 1 ? '' : 's'} joined into corners.{r.report.dropped.length ? ` Not placed: ${r.report.dropped.join(' ')}` : ''}</p>
              <ul className="muted" data-testid="space-assumed">{r.report.assumed.map((a) => <li key={a}>{a}</li>)}</ul>
            </details>
            <div className="ctl">
              <button className="btn primary" onClick={use} disabled={open > 0} data-testid="space-use">Use this plan</button>
              {' '}
              {app?.available ? <button className="btn" onClick={save} data-testid="space-save">Save the scan file</button> : null}
              {open > 0 ? <span className="muted" role="status" data-testid="space-open-doors"> Answer {open === 1 ? 'the doorway' : `the ${open} doorways`} above first.</span> : null}
            </div>
          </section>
        ) : null}
        {cap ? null : (
          <p className="muted">
            <Link to="/scan/practice" data-testid="scan-practice">Practice scan (simulated room)</Link>{' · '}
            <Link to="/draw?view=3d" data-testid="scan-layout">Know the sizes? Build it in the 3D layout</Link>{' · '}
            <Link to="/field" data-testid="scan-field">Field test of the scanner</Link>
          </p>
        )}
      </main>
    </div>
  );
}

/** Ways out first, the ones to answer at the top; then what was taken for a cupboard, which can be put right. Inside doors are not listed. */
function Doorways({ plan, checks, answer }: { plan: Plan; checks: DoorCheck[]; answer: (id: string, a: DoorAnswer) => void }) {
  const order = { ask: 0, door: 1, cupboard: 2 };
  const shown = checks.filter((c) => c.isExit || c.verdict === 'cupboard').sort((a, b) => order[a.verdict] - order[b.verdict]);
  return (
    <>
      <h4>Ways out</h4>
      {shown.some((c) => c.isExit) ? null : <p className="danger" data-testid="space-no-exit">No way out was found. Mark one on the next screen: without it nobody can leave.</p>}
      {shown.length ? <DoorwayMap plan={plan} shown={shown} /> : null}
      <ul className="doorways" data-testid="space-doorways">
        {shown.map((c, k) => (
          <li key={c.id} data-verdict={c.verdict} data-testid="space-doorway">
            <span>
              <b className="doorway-n">{k + 1}</b> <strong>{c.verdict === 'ask' ? 'Is this a way out?' : c.verdict === 'door' ? 'Way out' : 'Not a door'}</strong> {c.widthM.toFixed(2)} m wide. <span className="muted">{c.why}</span>
            </span>
            <span className="ctl">
              {c.verdict !== 'door' ? <button className={`btn small ${c.verdict === 'ask' ? 'primary' : ''}`} onClick={() => answer(c.id, 'door')} data-testid="doorway-yes">{c.verdict === 'ask' ? 'Way out' : 'It is a door'}</button> : null}
              {' '}
              {c.verdict !== 'cupboard' ? <button className="btn small" onClick={() => answer(c.id, 'none')} data-testid="doorway-no">{c.verdict === 'ask' ? 'Cupboard, or no way out' : 'Not a way out'}</button> : null}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The walls from above, with each listed doorway's number where it is: so that it is clear which one is asked about. */
function DoorwayMap({ plan, shown }: { plan: Plan; shown: DoorCheck[] }) {
  const walls = plan.wallSegments ?? [];
  const xs = [...walls.flatMap((s) => [s.a.x, s.b.x]), ...shown.map((c) => c.at.x)], ys = [...walls.flatMap((s) => [s.a.y, s.b.y]), ...shown.map((c) => c.at.y)];
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const R = Math.max(x1 - x0, y1 - y0, 3) / 22, pad = R * 1.6;
  const colour = { ask: 'var(--vermillion)', door: 'var(--brass)', cupboard: 'var(--ink-faint)' };
  return (
    <svg className="doorway-map" role="img" aria-label="Where each doorway is, from above" viewBox={`${x0 - pad} ${-y1 - pad} ${x1 - x0 + 2 * pad} ${y1 - y0 + 2 * pad}`}>
      {walls.map((s) => <line key={s.id} x1={s.a.x} y1={-s.a.y} x2={s.b.x} y2={-s.b.y} stroke="var(--ink)" strokeWidth={R / 3} strokeLinecap="round" />)}
      {shown.map((c, k) => (
        <g key={c.id}>
          <circle cx={c.at.x} cy={-c.at.y} r={R} fill={colour[c.verdict]} />
          <text x={c.at.x} y={-c.at.y} fontSize={R * 1.3} fill="#fff" fontWeight={700} textAnchor="middle" dominantBaseline="central">{k + 1}</text>
        </g>
      ))}
    </svg>
  );
}
