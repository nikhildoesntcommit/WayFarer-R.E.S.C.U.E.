import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { IndiaMap } from './IndiaMap';
import { loadIndiaData, type IndiaData } from './data/loader';
import { buildOverlay } from './overlay';
import { MAP, MONTE_CARLO } from '../constants';
import { analyseScenario } from '../engine/disaster/analyse';
import { galeRadiusKm } from '../engine/disaster/cyclone';
import { startMapSimulation } from '../engine/disaster/mapsim';
import { buildMapSimInput } from '../engine/disaster/roadGraph';
import type { ProgressInfo } from '../engine/pipeline';
import { motionReduced } from '../settings';
import { useApp } from '../store';
import type { MapAnalysis, SimulationResult } from '../types';
import { Finishing } from '../simulation/Finishing';

/** Real time the hazard replay takes. The hazard itself spans hours or minutes of scenario time. */
const REPLAY_MS = 10_000;

function clockText(kind: MapAnalysis['scenario']['disasterKind'], s: number): string {
  if (kind === 'earthquake') return `${Math.round(s)} s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h} h ${String(m).padStart(2, '0')} min`;
}

/**
 * Regional simulation, two things at once: the hazard is replayed on the map (so the person can see what the model thinks is
 * happening: the storm moving, the river rising, the shaking spreading) while the 200 evacuation trials run in the
 * background. The results appear when both are done.
 */
export function MapSimulateStage() {
  const nav = useNavigate();
  const hydrated = useApp((s) => s.hydrated);
  const [progress, setProgress] = useState<ProgressInfo | null>(null);
  const [error, setError] = useState('');
  const [data, setData] = useState<IndiaData | null>(null);
  const [analysis, setAnalysis] = useState<MapAnalysis | null>(null);
  const [clock, setClock] = useState<number | null>(0);
  const [replayDone, setReplayDone] = useState(false);
  const [result, setResult] = useState<SimulationResult | null>(null);
  const skip = useRef(false);

  // ---- 1. load, analyse, then run the trials in the background
  useEffect(() => {
    if (!hydrated) return;
    const { scenario } = useApp.getState();
    if (!scenario) {
      nav('/map', { replace: true });
      return;
    }
    let alive = true;
    let cancel: (() => void) | undefined;
    let timer = 0;
    void (async () => {
      const r = await loadIndiaData();
      if (!alive) return;
      if (r.status !== 'ok') {
        setError(r.reason);
        return;
      }
      let a = useApp.getState().mapAnalysis;
      if (!a || a.scenario.id !== scenario.id) {
        const fresh = analyseScenario(scenario, r.data);
        if (fresh.status !== 'ok') {
          setError(fresh.reason);
          return;
        }
        a = fresh.data;
        useApp.getState().setMapAnalysis(a);
      }
      setData(r.data);
      setAnalysis(a);
      // give the replay a moment to start drawing before the (synchronous) road-network build
      timer = window.setTimeout(() => {
        if (!alive) return;
        const input = buildMapSimInput(a!, r.data);
        const h = startMapSimulation(input, MONTE_CARLO.defaultRuns, scenario.masterSeed, (p) => alive && setProgress(p));
        cancel = h.cancel;
        h.promise
          .then((res) => alive && setResult(res))
          .catch((e: Error) => {
            if (alive && e.message !== 'Cancelled') setError(e.message);
          });
      }, 600);
    })();
    return () => {
      alive = false;
      window.clearTimeout(timer);
      cancel?.();
    };
  }, [hydrated, nav]);

  // ---- 2. replay the hazard
  const durationS = Math.max(analysis?.durationS ?? 0, 30);
  useEffect(() => {
    if (!analysis) return;
    const length = motionReduced() ? 600 : REPLAY_MS;
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      // the first frame can carry a time from just before `t0`: the clock never runs backwards from zero
      const p = skip.current ? 1 : Math.min(1, Math.max(0, now - t0) / length);
      setClock(p * durationS);
      if (p >= 1) {
        setClock(null); // null = show the final extent with contour lines
        setReplayDone(true);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [analysis, durationS]);

  // ---- 3. both finished: hand over
  useEffect(() => {
    if (!result || !replayDone) return;
    const { scenario } = useApp.getState();
    if (!scenario) return;
    useApp.getState().setResult(result);
    // a short beat so the final extent is seen before the page changes
    const id = window.setTimeout(() => nav('/results'), 900);
    return () => window.clearTimeout(id);
  }, [result, replayDone, nav]);

  const overlay = useMemo(() => (analysis && data ? buildOverlay(analysis, data.grid) : null), [analysis, data]);
  const kind = analysis?.scenario.disasterKind;
  const track = analysis?.track ?? null;
  const eye = useMemo(() => {
    if (!track || clock === null || track.length === 0) return null;
    let k = 0;
    while (k + 1 < track.length && track[k + 1]!.t <= clock) k++;
    const a = track[k]!;
    const b = track[Math.min(k + 1, track.length - 1)]!;
    const f = b.t > a.t ? Math.min(1, Math.max(0, (clock - a.t) / (b.t - a.t))) : 0;
    const vmax = a.vmax + (b.vmax - a.vmax) * f;
    return { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f, radiusKm: galeRadiusKm(vmax, a.rmaxKm) };
  }, [track, clock]);

  const shown = clock ?? durationS;
  const pct = progress ? Math.round((progress.completed / progress.total) * 100) : 0;
  const landfallS = analysis?.scenario.disasterKind === 'cyclone' ? (analysis.scenario.leadHours ?? MAP.cyclone.leadHoursDefault) * 3600 : null;

  if (error) {
    return (
      <div className="screen"><div className="page">
        <h1>The simulation could not run</h1>
        <p className="danger" role="alert">{error}</p>
        <button className="btn primary" onClick={() => nav('/map')}>Back to the map</button>
      </div></div>
    );
  }
  return (
    <div className="screen">
      <header className="topbar">
        <h2>Simulation</h2>
        {!replayDone ? <button className="btn small" onClick={() => { skip.current = true; }} data-testid="skip-replay">Skip replay</button> : null}
        <button className="btn small" onClick={() => nav('/map')}>Cancel</button>
      </header>
      <div className="map-screen">
        <div className="map-wrap">
          {data && overlay ? <IndiaMap data={data} pin={analysis ? { lat: analysis.scenario.originLat, lon: analysis.scenario.originLon } : null} overlay={overlay} kind={kind} fitOverlay clockS={clock} track={track} eye={eye} /> : <p className="muted map-wait">Loading the map…</p>}
          {replayDone && !result ? <Finishing done={progress?.completed ?? 0} most={MONTE_CARLO.defaultRuns} /> : null}
        </div>
        <aside className="map-side">
          <div aria-live="polite" data-testid="replay-status">
            <p className="side-lead">{kind ? (replayDone ? `The ${kind} has run its course` : landfallS !== null && shown >= landfallS ? 'The cyclone is over land' : `The ${kind} unfolds`) : 'Loading'}</p>
            {kind && analysis ? <p className="side-big" data-testid="replay-clock">{clockText(kind, shown)}</p> : null}
            {kind ? <p className="muted">{kind === 'earthquake' ? 'after the rupture' : 'after the alert'}</p> : null}
          </div>
          <div>
            <p className="side-lead">People getting away, simulated <span className="num">{progress?.completed ?? 0}</span> of {MONTE_CARLO.defaultRuns} times</p>
            <div className="bar" role="progressbar" aria-label="Evacuation runs" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${pct}%` }} /></div>
          </div>
          {progress && Number.isFinite(progress.p50) ? (
            progress.p95 >= 0.99 * MAP.evac.maxTimeS ? <p>Not everybody is out within 72 hours.</p>
              : <dl className="facts"><div><dt>95 of 100 safe after</dt><dd>{(progress.p50 / 3600).toFixed(1)} h</dd></div><div><dt>Worst case</dt><dd>{(progress.p95 / 3600).toFixed(1)} h</dd></div></dl>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
