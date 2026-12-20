import { useEffect, useMemo, useRef, useState } from 'react';
import { PlanCanvas, type Gfx, type PlanCanvasHandle } from '../components/PlanCanvas';
import { renderPlan, scaleBar } from '../draw/render';
import { delaySoFar, pickTrials, replayInWorker, type Replay } from '../engine/replay';
import type { Plan, SimulationResult } from '../types';
import { column, trialTable } from '../uq/table';
import { COLOURS } from '../theme';
import { KIND_NAMES } from './tables';
import { exitNames } from '../analysis/analyse';
import { SERIES_COLORS } from './charts';
import { rasterize } from '../engine/grid';
import { buildFires } from '../engine/hazards';
import { drawFire, frameAt, heldColour, playbackSpeed } from '../simulation/visualiser';
import { useViewMode, View3D, ViewSwitch } from '../view3d/View3D';
import type { Scene3DHandle } from '../view3d/Scene3D';

type Colour = 'status' | 'kind' | 'exit' | 'delay';
const STATUS_WORDS = ['waiting to move', 'walking', 'queueing', 'out', 'overcome', 'stuck'];
const KIND_WORDS = ['adult', 'child', 'older adult', 'wheelchair user'];
/** canvas colours cannot read CSS variables, so the exit palette is resolved once from the page */
function exitPalette(): string[] {
  const css = typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement) : null;
  return SERIES_COLORS.map((v, k) => css?.getPropertyValue(v.slice(4, -1)).trim() || ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'][k]!);
}
const KIND_COLOURS = ['#2a78d6', '#eb6834', '#6250d6', '#008300'];
const SPEEDS = [1, 2, 4, 8, 16, 32];

/**
 * RES-04. Any trial of the stored result, replayed from its seed: play, pause, scrub, speed; the typical, quickest or
 * slowest trial, or any by number; people coloured by what they are doing, by kind, by the exit they leave by, or by how
 * long they have been held up; one person can be followed (tap them, or type their number), with their path so far.
 */
export function ReplayPanel({ plan, result }: { plan: Plan; result: SimulationResult }) {
  const seed = result.manifest?.seed ?? plan.masterSeed;
  const table = useMemo(() => trialTable(result), [result]);
  const trialIdx = useMemo(() => (table ? column(table, 'trial') : Array.from({ length: result.runs }, (_, k) => k)), [table, result.runs]);
  const picks = useMemo(() => (table ? pickTrials(column(table, 'lastOut')) : { typical: 0, best: 0, worst: 0 }), [table]);
  const [row, setRow] = useState(picks.typical);
  const [replay, setReplay] = useState<Replay | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(0); // seconds into the trial
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [colour, setColour] = useState<Colour>('status');
  const [follow, setFollow] = useState<number | null>(null);
  const [keepInView, setKeepInView] = useState(true);
  const palette = useMemo(exitPalette, []);
  const names = useMemo(() => exitNames(plan), [plan]);
  const canvas = useRef<PlanCanvasHandle>(null);
  const [view, setView] = useViewMode();
  const scene3d = useRef<Scene3DHandle>(null);
  const [, setSceneReady] = useState(0);

  useEffect(() => {
    setReplay(null);
    setError(null);
    setNow(0);
    setPlaying(false);
    setFollow(null);
    const job = replayInWorker(plan, seed, trialIdx[row] ?? row);
    job.promise.then((r) => { setReplay(r); setSpeed(playbackSpeed(r.trace[r.trace.length - 1]?.t ?? 0)); }, (e: Error) => setError(e.message));
    return job.cancel;
  }, [plan, seed, row, trialIdx]);

  const delays = useMemo(() => (replay && colour === 'delay' ? delaySoFar(replay.trace) : null), [replay, colour]);
  const endS = replay?.trace[replay.trace.length - 1]?.t ?? 0;
  const f = useMemo(() => frameAt(replay?.trace, now), [replay, now]);
  // the last recorded frame at or before now (the path and the delays are kept per frame)
  const frame = useMemo(() => { const tr = replay?.trace ?? []; let k = 0; while (k < tr.length - 1 && tr[k + 1]!.t <= now) k++; return k; }, [replay, now]);
  const fire = useMemo(() => {
    if (!plan.hazards.some((h) => h.kind === 'fire_origin')) return null;
    try { const grid = rasterize(plan); return { grid, fires: buildFires(plan, grid) }; } catch { return null; }
  }, [plan]);

  useEffect(() => {
    if (!playing || !replay) return;
    let id = 0;
    const t0 = performance.now();
    const from = now >= endS ? 0 : now;
    const loop = () => {
      const t = Math.min(endS, from + ((performance.now() - t0) / 1000) * speed);
      setNow(t);
      if (t >= endS) { setPlaying(false); return; }
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
    // restart the clock only when play, speed or the replay change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, speed, replay]);

  // A6: the same frame, the same colours, in 3-D (no re-simulation: the frames are the 2-D replay's)
  useEffect(() => {
    if (view !== '3d') return;
    scene3d.current?.setPeople(f ? { pos: f.pos, status: f.status, colour: (i) => fillOf(i, f.status[i]!, f.held[i]!), follow } : null);
  });
  const smokeStep = fire ? Math.floor(now / 2) * 2 : null;
  const overlay3d = useMemo(() => (smokeStep === null ? undefined : { smokeAtS: smokeStep }), [smokeStep]);

  useEffect(() => {
    const p = follow !== null ? f : undefined;
    if (p && keepInView && p.status[follow!] !== 3) canvas.current?.centre({ x: p.pos[2 * follow!]!, y: p.pos[2 * follow! + 1]! });
    else canvas.current?.redraw();
  }, [f, colour, replay, follow, keepInView]);

  const pickAt = (w: { x: number; y: number }): void => {
    const fr = f;
    if (!fr) return;
    let best = -1;
    let bestD = 1.0; // within a metre of the tap
    for (let i = 0; i < fr.status.length; i++) {
      if (fr.status[i] === 3) continue;
      const d = Math.hypot(fr.pos[2 * i]! - w.x, fr.pos[2 * i + 1]! - w.y);
      if (d < bestD) { bestD = d; best = i; }
    }
    setFollow(best >= 0 ? best : null);
  };

  /** a person's colour in this frame: the same in 2-D and 3-D */
  const fillOf = (i: number, st: number, held: number): string => {
    const d = delays?.[frame];
    let fill: string = st === 4 ? COLOURS.vermillion : st === 0 ? COLOURS.inkFaint : heldColour(held, COLOURS.ink, COLOURS.brass);
    if (st !== 4 && colour === 'kind') fill = KIND_COLOURS[replay!.kinds[i] ?? 0]!;
    if (st !== 4 && colour === 'exit') { const e = replay!.exits[i] ?? -1; fill = e >= 0 ? palette[e % palette.length]! : COLOURS.inkFaint; }
    if (st !== 4 && colour === 'delay' && d) { const v = Math.min(1, d[i]! / 60); fill = `rgb(${Math.round(40 + 200 * v)}, ${Math.round(110 - 70 * v)}, ${Math.round(200 - 170 * v)})`; }
    return fill;
  };

  const paint = (g: Gfx) => {
    renderPlan(g, plan, { clusters: false, labels: false });
    if (fire) drawFire(g, fire.grid, fire.fires, now);
    if (f) {
      const r = Math.max(1.5, Math.min(4, 0.22 * g.scale));
      for (let i = 0; i < f.status.length; i++) {
        const st = f.status[i]!;
        if (st === 3) continue;
        const s = g.w2s({ x: f.pos[2 * i]!, y: f.pos[2 * i + 1]! });
        g.ctx.fillStyle = fillOf(i, st, f.held[i]!);
        g.ctx.beginPath();
        g.ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
        g.ctx.fill();
      }
      if (follow !== null && replay) {
        // the path so far, then a ring round the person
        g.ctx.strokeStyle = COLOURS.vermillion;
        g.ctx.lineWidth = 2;
        g.ctx.beginPath();
        for (let k = 0; k <= frame; k++) {
          const q = replay.trace[k]!;
          if (q.status[follow] === 3 && k > 0 && replay.trace[k - 1]!.status[follow] === 3) break;
          const s = g.w2s({ x: q.pos[2 * follow]!, y: q.pos[2 * follow + 1]! });
          if (k === 0) g.ctx.moveTo(s.x, s.y); else g.ctx.lineTo(s.x, s.y);
        }
        g.ctx.stroke();
        if (f.status[follow] !== 3) {
          const s = g.w2s({ x: f.pos[2 * follow]!, y: f.pos[2 * follow + 1]! });
          g.ctx.beginPath();
          g.ctx.arc(s.x, s.y, r + 5, 0, Math.PI * 2);
          g.ctx.stroke();
        }
      }
    }
    scaleBar(g);
  };

  const flatReplay = <PlanCanvas ref={canvas} paint={paint} handlers={{ onDown: pickAt }} initialFit={plan.buildingPerimeterWorld} cursor="pointer" ariaLabel={`Replay of trial ${row + 1}. Tap a person to follow them.`} />;
  let out = 0;
  if (f) for (const s of f.status) if (s === 3) out++;
  const kindsPresent = replay ? [...new Set(Array.from(replay.kinds))].sort() : [];
  const exitsPresent = replay ? [...new Set(Array.from(replay.exits))].filter((e) => e >= 0).sort((a, b) => a - b) : [];
  const exitName = (e: number): string => (replay && e >= 0 ? names[replay.exitIds[e]!] ?? 'an exit' : 'no exit');
  let followText = '';
  if (follow !== null && replay && f) {
    const outAt = replay.trace.find((q) => q.status[follow] === 3)?.t;
    const held = delaySoFar(replay.trace.slice(0, frame + 1))[frame]?.[follow] ?? 0;
    followText = `Person ${follow + 1}, ${KIND_WORDS[replay.kinds[follow] ?? 0]}: ${STATUS_WORDS[f.status[follow]!] ?? 'inside'}; held up ${Math.round(held)} s so far; `
      + (outAt !== undefined ? `leaves by ${exitName(replay.exits[follow]!)} after ${Math.round(outAt)} s.` : 'does not get out in this trial.');
  }

  return (
    <section className="replay" aria-label="Replay a trial" data-testid="replay">
      <div className="seg" role="group" aria-label="Which trial">
        <button className={`btn small ${row === picks.typical ? 'active' : ''}`} onClick={() => setRow(picks.typical)} data-testid="replay-typical">Typical</button>
        <button className={`btn small ${row === picks.best ? 'active' : ''}`} onClick={() => setRow(picks.best)}>Quickest</button>
        <button className={`btn small ${row === picks.worst ? 'active' : ''}`} onClick={() => setRow(picks.worst)} data-testid="replay-worst">Slowest</button>
        <label className="inline">Trial <input type="number" min={1} max={result.runs} value={row + 1} onChange={(e) => setRow(Math.max(0, Math.min(result.runs - 1, Number(e.target.value) - 1 || 0)))} style={{ width: '4.5em' }} /> of {result.runs}</label>
        <ViewSwitch mode={view} onChange={setView} testId="replay-view" />
      </div>
      <div className="replay-canvas">
        {view === '3d'
          ? <View3D plan={plan} sceneRef={scene3d} overlay={overlay3d} onReady={() => setSceneReady((k) => k + 1)} ariaLabel={`Replay of trial ${row + 1} in 3-D`} fallback={flatReplay} />
          : flatReplay}
      </div>
      {error ? <p className="danger" role="alert">{error}</p> : !replay ? <p className="muted" role="status">Re-running trial {row + 1} from its seed…</p> : (
        <div className="replay-controls">
          <button className="btn small" onClick={() => setPlaying((p) => !p)} data-testid="replay-play">{playing ? 'Pause' : 'Play'}</button>
          <input
            type="range" min={0} max={endS} step={0.1} value={now} aria-label="Time in the trial" data-testid="replay-scrub"
            onChange={(e) => { setPlaying(false); setNow(Number(e.target.value)); }} style={{ flex: 1 }}
          />
          <span className="num" data-testid="replay-clock">{Math.round(now)} s, {out} of {f?.status.length ?? 0} out</span>
          <label className="inline">Speed <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>{SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}</select></label>
          <label className="inline">Colour <select value={colour} onChange={(e) => setColour(e.target.value as Colour)} data-testid="replay-colour">
            <option value="status">What they are doing</option>
            <option value="kind">Kind of person</option>
            <option value="exit">Exit they leave by</option>
            <option value="delay">Held up so far</option>
          </select></label>
          <label className="inline">Follow person <input
            type="number" min={1} max={f?.status.length ?? 1} value={follow === null ? '' : follow + 1} placeholder="tap one" data-testid="replay-follow"
            onChange={(e) => { const v = Number(e.target.value); setFollow(Number.isFinite(v) && v >= 1 && v <= (f?.status.length ?? 0) ? v - 1 : null); }} style={{ width: '5em' }}
          /></label>
          {follow !== null ? <>
            <label className="inline"><input type="checkbox" checked={keepInView} onChange={(e) => setKeepInView(e.target.checked)} /> keep in view</label>
            <button className="btn small" onClick={() => setFollow(null)}>Stop following</button>
          </> : null}
        </div>
      )}
      {followText ? <p className="replay-follow" role="status" data-testid="replay-follow-text">{followText}</p> : null}
      <p className="muted chart-note">
        {colour === 'status' ? `Grey: not yet moving. Black: walking. Amber: queueing. Red: overcome.${fire ? ' Nobody can enter the dashed circle: it is too hot. The grey shade is smoke, dark where it is down to head height.' : ''}` : null}
        {colour === 'kind' ? kindsPresent.map((k) => <span key={k} className="legend-item"><span className="swatch" style={{ background: KIND_COLOURS[k] }} aria-hidden="true" />{KIND_NAMES[['adult', 'child', 'elderly', 'wheelchair'][k]!]}</span>) : null}
        {colour === 'exit' ? exitsPresent.map((e) => <span key={e} className="legend-item"><span className="swatch" style={{ background: palette[e % palette.length] }} aria-hidden="true" />{exitName(e)}</span>) : null}
        {colour === 'exit' && replay && replay.exits.some((e) => e < 0) ? <span className="legend-item"><span className="swatch" style={{ background: COLOURS.inkFaint }} aria-hidden="true" />does not get out</span> : null}
        {colour === 'delay' ? 'Blue: not held up. Red: held up a minute or more so far.' : null}
      </p>
    </section>
  );
}
