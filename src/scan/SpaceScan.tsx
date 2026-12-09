import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApp } from '../store';
import { PlanThumb } from '../library/PlanThumb';
import { PlanView } from '../view3d/View3D';
import { parseCapture, RoomPlanFormatError, storiesOf, type RoomPlanCapture } from './roomplan/capture';
import { convertCapture } from './roomplan/convert';
import { runSpaceCapture, spaceCaptureAvailable } from './roomplan/native';

/**
 * SCAN-23. Space capture: several rooms measured by the iPhone's RoomPlan (LiDAR), joined into one plan. In the iPhone
 * app it starts the capture; anywhere, a capture file saved from the app can be opened. The review says what was
 * measured, what was assumed and what was repaired before the plan is used.
 */
export function SpaceScan() {
  const nav = useNavigate();
  const setPlan = useApp((s) => s.setPlan);
  const setSource = useApp((s) => s.setSource);
  const [avail, setAvail] = useState<{ available: boolean; reason?: string } | null>(null);
  const [cap, setCap] = useState<RoomPlanCapture | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [story, setStory] = useState<number | undefined>(undefined);
  const [furniture, setFurniture] = useState(true);
  useEffect(() => {
    let alive = true;
    void spaceCaptureAvailable().then((v) => alive && setAvail(v));
    return () => { alive = false; };
  }, []);

  const load = (raw: string) => {
    try {
      setCap(parseCapture(JSON.parse(raw)));
      setText(raw);
      setProblem(null);
      setStory(undefined);
    } catch (e) {
      setCap(null);
      setProblem(e instanceof RoomPlanFormatError ? e.message : 'This file is not a Space capture (it is not readable as one).');
    }
  };
  const capture = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const r = await runSpaceCapture();
      if (r.json) load(r.json);
    } catch (e) {
      setProblem((e as Error).message || 'The capture stopped.');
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
  const save = () => {
    if (!text) return;
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `space-capture-${new Date(cap?.capturedAt || Date.now()).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.roomplan.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  const use = () => {
    if (!converted || 'error' in converted) return;
    setSource('camera');
    setPlan(converted.plan);
    nav('/mark');
  };

  return (
    <div className="screen">
      <header className="topbar">
        <Link to="/scan" className="btn small">← Back</Link>
        <h2>Space capture</h2>
      </header>
      <main className="page" aria-label="Space capture">
        <div className="setting">
          <div className="ctl">
            {avail?.available ? (
              <button className="btn primary" onClick={() => void capture()} disabled={busy} data-testid="space-start">{busy ? 'Capturing…' : cap ? 'Capture again' : 'Start Space capture'}</button>
            ) : (
              <span className="btn" aria-disabled="true">{avail === null ? 'Checking…' : 'Not on this device'}</span>
            )}
            {' '}
            <label className="btn" data-testid="space-open">
              Open a capture file
              <input type="file" accept=".json,application/json" hidden data-testid="space-file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.text().then(load); e.target.value = ''; }} />
            </label>
          </div>
          <p>Walk from room to room with an iPhone or iPad that has LiDAR; RoomPlan measures each room&rsquo;s walls, doors, windows and furniture and joins the rooms into one plan. {avail && !avail.available ? avail.reason : null} It has been tested on made-up captures only, not yet in real rooms, so check one wall with a tape.</p>
        </div>
        {problem ? <p className="danger" role="alert" data-testid="space-problem">{problem}</p> : null}
        {converted && 'error' in converted ? <p className="danger" role="alert" data-testid="space-problem">The capture could not be turned into a plan: {converted.error}</p> : null}
        {converted && !('error' in converted) ? (
          <section className="panel" aria-label="What was captured" data-testid="space-review">
            <h3>Measured by device scan</h3>
            <div className="space-preview contour-box">
              <PlanView plan={converted.plan} label="The captured rooms in 3-D" testId="space-view"><PlanThumb plan={converted.plan} size={260} /></PlanView>
            </div>
            <p data-testid="space-summary">
              {converted.report.rooms || 1} room{converted.report.rooms === 1 || !converted.report.rooms ? '' : 's'}, {converted.report.walls} walls, {converted.report.doors} doors and openings, {converted.report.windows} windows, {converted.report.furniture} pieces of furniture{converted.report.stairs ? `, ${converted.report.stairs} stairs` : ''}; {converted.plan.doors.filter((d) => d.isExit).length} lead{converted.plan.doors.filter((d) => d.isExit).length === 1 ? 's' : ''} outside. Ceiling height {converted.plan.container?.heightM?.toFixed(2) ?? '?'} m (measured).
            </p>
            {stories.length > 1 ? (
              <label className="field">
                <span className="label">Floor</span>
                <select value={converted.report.story} onChange={(e) => setStory(Number(e.target.value))} data-testid="space-story">
                  {stories.map((s) => <option key={s.story} value={s.story}>{s.story === 0 ? 'The floor the capture started on' : `Floor ${s.story > 0 ? '+' : ''}${s.story}`} ({s.rooms} room{s.rooms === 1 ? '' : 's'})</option>)}
                </select>
              </label>
            ) : null}
            <div className="setting">
              <h4 id="space-furniture-t">Keep the furniture it found</h4>
              <div className="ctl"><input className="switch" type="checkbox" role="switch" aria-labelledby="space-furniture-t" checked={furniture} onChange={(e) => setFurniture(e.target.checked)} data-testid="space-furniture" /></div>
            </div>
            <h4>Repaired</h4>
            <p className="muted">{converted.report.joined} wall end{converted.report.joined === 1 ? '' : 's'} joined into corners.{converted.report.dropped.length ? ` Not placed: ${converted.report.dropped.join(' ')}` : ''}</p>
            <h4>Assumed, not measured</h4>
            <ul className="muted" data-testid="space-assumed">{converted.report.assumed.map((a) => <li key={a}>{a}</li>)}</ul>
            {converted.report.issues.length ? <><h4>Still to check on the plan</h4><ul data-testid="space-issues">{converted.report.issues.map((a) => <li key={a}>{a}</li>)}</ul></> : null}
            <div className="ctl">
              <button className="btn primary" onClick={use} data-testid="space-use">Use this plan</button>
              {' '}
              {avail?.available ? <button className="btn" onClick={save} data-testid="space-save">Save the capture file</button> : null}
            </div>
          </section>
        ) : null}
      </main>
    </div>
  );
}
