import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { analyseBuilding, queueCounts } from '../analysis/analyse';
import { Num } from '../components/Modal';
import { BAR_PAD, PlanCanvas, type Gfx, type PlanCanvasHandle } from '../components/PlanCanvas';
import { MONTE_CARLO } from '../constants';
import { renderPlan, scaleBar } from '../draw/render';
import type { TraceFrame } from '../engine/agents';
import { startMonteCarlo, type SimulationError } from '../engine/montecarlo';
import { plannedRuns, type ProgressInfo } from '../engine/pipeline';
import { useApp } from '../store';
import { storeResult } from '../persistence/library';
import { logEvent } from '../diagnostics/log';
import { countOut, drawFire, drawTraceFrame, frameAt, playbackSpeed } from './visualiser';
import { buildFires } from '../engine/hazards';
import { rasterize } from '../engine/grid';
import { Info } from '../help/Info';
import { DotKey } from './DotKey';
import { Finishing } from './Finishing';

export function SimulationStage() {
  const nav = useNavigate();
  // a scan brings the person here from its last step, and Cancel goes back there
  const scan = (useLocation().state as { back?: string } | null)?.back;
  const plan = useApp((s) => s.plan);
  const hydrated = useApp((s) => s.hydrated);
  const setResult = useApp((s) => s.setResult);
  const [progress, setProgress] = useState<ProgressInfo | null>(null);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<{ message: string; doorId?: string } | null>(null);
  const [previewEnded, setPreviewEnded] = useState(false);
  const [tick, setTick] = useState(0);
  const canvas = useRef<PlanCanvasHandle>(null);
  const trace = useRef<TraceFrame[] | null>(null);
  /** everybody where they stand, until the first run has been worked out */
  const start = useRef<TraceFrame | null>(null);
  const [waiting, setWaiting] = useState(0);
  const t0 = useRef(0);
  const clock = useRef(0); // seconds of the trial shown
  const speed = useRef(8);
  const ended = useRef(false);

  useEffect(() => {
    if (!hydrated) return;
    if (!plan) {
      nav('/', { replace: true });
      return;
    }
    let alive = true;
    const handle = startMonteCarlo(
      plan,
      plannedRuns(plan),
      plan.masterSeed,
      (p) => alive && setProgress(p),
      (t) => {
        if (!alive) return;
        trace.current = t;
        speed.current = playbackSpeed(t[t.length - 1]?.t ?? 0);
        t0.current = performance.now();
      },
      // UQ-01: stop when the 95th-percentile figure has settled, or at the plan's maximum
      { converge: true, onStart: (f) => { if (alive) { start.current = f; setWaiting(f.status.length); } } },
    );
    handle.promise
      .then(({ result }) => {
        if (!alive) return;
        // findings come from the analysis of what was measured; the recorded trial tells how many people stood in each queue
        const analysis = analyseBuilding(plan, result, { trace: trace.current ?? undefined });
        const kept = { ...result, queued: queueCounts(analysis) };
        setResult(kept, analysis.findings, analysis);
        // MODEL-07: keep the run, so that reopening shows it at once and it can be compared later (best effort)
        storeResult(plan, kept).catch((e: unknown) => logEvent('storage', 'The result could not be stored', e instanceof Error ? e.message : String(e)));
        setDone(true);
      })
      .catch((e: SimulationError) => {
        if (!alive || e.message === 'Cancelled') return;
        setError({ message: e.message, doorId: e.doorId });
      });
    return () => {
      alive = false;
      handle.cancel();
    };
    // the plan object is stable for the lifetime of this screen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated]);

  // animation clock
  useEffect(() => {
    let id = 0;
    const loop = () => {
      const tr = trace.current;
      if (tr && tr.length > 0 && !ended.current) {
        clock.current = ((performance.now() - t0.current) / 1000) * speed.current;
        if (clock.current >= tr[tr.length - 1]!.t) {
          ended.current = true;
          setPreviewEnded(true);
        }
        setTick((n) => n + 1);
      }
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    if (done && previewEnded) nav('/results');
  }, [done, previewEnded, nav]);

  // no preview frames at all (nobody could move): do not wait for an animation that will never come
  useEffect(() => {
    if (done && !trace.current) nav('/results');
  }, [done, nav]);

  const fireLayer = useMemo(() => {
    if (!plan || !plan.hazards.some((h) => h.kind === 'fire_origin')) return null;
    try {
      const grid = rasterize(plan);
      return { grid, fires: buildFires(plan, grid) };
    } catch {
      return null;
    }
  }, [plan]);

  const paint = (g: Gfx) => {
    renderPlan(g, plan, { clusters: false, labels: false });
    const now = frameAt(trace.current ?? (start.current ? [start.current] : null), clock.current);
    if (fireLayer) drawFire(g, fireLayer.grid, fireLayer.fires, now?.t ?? 0);
    drawTraceFrame(g, now, start.current?.kinds);
    scaleBar(g);
  };

  const runs = plan ? plannedRuns(plan) : MONTE_CARLO.defaultRuns;
  // the bar shows trials done against the most that may be needed; a run that settles early jumps to the end
  const pct = done ? 100 : progress ? Math.round((progress.completed / runs) * 100) : 0;
  const counts = countOut(frameAt(trace.current, clock.current));
  void tick;

  if (error) {
    return (
      <div className="screen">
        <div className="page">
          <h1>The simulation could not run</h1>
          <p className="danger" role="alert">{error.message}</p>
          <p>Fix the layout and run it again. Nothing was saved as a result.</p>
          <button className="btn primary" onClick={() => nav(scan ? '/scan/mark' : '/mark')}>Back to marking</button>{' '}
          <button className="btn" onClick={() => nav('/draw')}>Back to layout</button>
        </div>
      </div>
    );
  }

  return (
    <div className="screen">
      <header className="topbar">
        <h2>Simulating</h2>
        <button className="btn small" onClick={() => nav(scan ?? '/mark')}>Cancel</button>
        <button className="btn primary" disabled={!done} onClick={() => nav('/results')} data-testid="view-results">
          {done ? 'View results' : `${pct}%`}
        </button>
      </header>
      <div className="editor">
        <div className="editor-col">
          <div className="sim-view">
            <PlanCanvas ref={canvas} paint={paint} initialFit={plan?.buildingPerimeterWorld} fitPad={BAR_PAD} cursor="default" ariaLabel={`Evacuation preview (the first run)`} />
            {previewEnded && !done ? <Finishing done={progress?.completed ?? 0} most={runs} /> : null}
          </div>
          <div className="subbar">
            {trace.current ? (
              <><span className="label">First run, {speed.current}× speed</span>
                <span className="num" data-testid="sim-count">{counts.out} of {counts.total} out</span></>
            ) : <span role="status" data-testid="sim-count">{waiting > 0 ? `Working out how ${waiting.toLocaleString('en-IN')} ${waiting === 1 ? 'person leaves' : 'people leave'}…` : 'Preparing the building…'}</span>}
            <DotKey fire={!!fireLayer} />
            {counts.dead > 0 ? <span className="danger num">{counts.dead} overcome</span> : null}
            {previewEnded ? null : <button className="btn small" onClick={() => (done ? nav('/results') : undefined)} disabled={!done} data-testid="skip-preview">Skip preview</button>}
          </div>
          <div className="validation" aria-live="polite">
            <span className="bar" style={{ flex: '1 1 160px' }} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
              <span style={{ width: `${pct}%` }} />
            </span>
            <span className="row">
              <span className="label">Runs</span> <Info topic="sim.trials" /> <span className="num">{done ? `${useApp.getState().result?.runs ?? progress?.completed ?? 0}, enough` : `${progress?.completed ?? 0} of up to ${runs}`}</span>
            </span>
            <span className="row">
              <span className="label">Usual time</span> <Info topic="sim.p50" /> {progress && Number.isFinite(progress.p50) ? <Num v={progress.p50} unit="s" digits={0} className="roll" key={`a${progress.completed}`} /> : '—'}
            </span>
            <span className="row">
              <span className="label">Worst case</span> <Info topic="sim.p95" /> {progress && Number.isFinite(progress.p95) ? <Num v={progress.p95} unit="s" digits={0} className="roll" key={`b${progress.completed}`} /> : '—'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
