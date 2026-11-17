import { useEffect, useMemo, useRef, useState } from 'react';
import { PlanCanvas, type Gfx, type PlanCanvasHandle } from '../components/PlanCanvas';
import { renderPlan, scaleBar } from '../draw/render';
import { delaySoFar, pickTrials, replayInWorker, type Replay } from '../engine/replay';
import type { Plan, SimulationResult } from '../types';
import { column, trialTable } from '../uq/table';
import { COLOURS } from '../theme';
import { KIND_NAMES } from './tables';

type Colour = 'status' | 'kind' | 'delay';
const KIND_COLOURS = ['#2a78d6', '#eb6834', '#6250d6', '#008300'];
const SPEEDS = [1, 4, 8, 16];

/**
 * RES-04. Any trial of the stored result, replayed from its seed: play, pause, scrub, speed; the typical, quickest or
 * slowest trial, or any by number; people coloured by what they are doing, by kind, or by how long they have been held up.
 */
export function ReplayPanel({ plan, result }: { plan: Plan; result: SimulationResult }) {
  const seed = result.manifest?.seed ?? plan.masterSeed;
  const table = useMemo(() => trialTable(result), [result]);
  const trialIdx = useMemo(() => (table ? column(table, 'trial') : Array.from({ length: result.runs }, (_, k) => k)), [table, result.runs]);
  const picks = useMemo(() => (table ? pickTrials(column(table, 'lastOut')) : { typical: 0, best: 0, worst: 0 }), [table]);
  const [row, setRow] = useState(picks.typical);
  const [replay, setReplay] = useState<Replay | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(8);
  const [colour, setColour] = useState<Colour>('status');
  const canvas = useRef<PlanCanvasHandle>(null);
  const clock = useRef<{ t0: number; f0: number } | null>(null);

  useEffect(() => {
    setReplay(null);
    setError(null);
    setFrame(0);
    setPlaying(false);
    const job = replayInWorker(plan, seed, trialIdx[row] ?? row);
    job.promise.then(setReplay, (e: Error) => setError(e.message));
    return job.cancel;
  }, [plan, seed, row, trialIdx]);

  const delays = useMemo(() => (replay && colour === 'delay' ? delaySoFar(replay.trace) : null), [replay, colour]);
  const frames = replay?.trace.length ?? 0;

  useEffect(() => {
    if (!playing || !replay) return;
    let id = 0;
    clock.current = { t0: performance.now(), f0: frame };
    const startT = replay.trace[frame]?.t ?? 0;
    const loop = () => {
      const tr = replay.trace;
      const want = startT + ((performance.now() - clock.current!.t0) / 1000) * speed;
      let i = clock.current!.f0;
      while (i < tr.length - 1 && tr[i + 1]!.t <= want) i++;
      setFrame(i);
      if (i >= tr.length - 1) { setPlaying(false); return; }
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
    // restart the clock only when play, speed or the replay change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, speed, replay]);

  useEffect(() => { canvas.current?.redraw(); }, [frame, colour, replay]);

  const paint = (g: Gfx) => {
    renderPlan(g, plan, { clusters: false, labels: false });
    const f = replay?.trace[frame];
    if (f) {
      const r = Math.max(1.5, Math.min(4, 0.22 * g.scale));
      const d = delays?.[frame];
      for (let i = 0; i < f.status.length; i++) {
        const st = f.status[i]!;
        if (st === 3) continue;
        const s = g.w2s({ x: f.pos[2 * i]!, y: f.pos[2 * i + 1]! });
        let fill: string = st === 4 ? COLOURS.vermillion : st === 2 ? COLOURS.brass : st === 0 ? COLOURS.inkFaint : COLOURS.ink;
        if (st !== 4 && colour === 'kind') fill = KIND_COLOURS[replay!.kinds[i] ?? 0]!;
        if (st !== 4 && colour === 'delay' && d) { const v = Math.min(1, d[i]! / 60); fill = `rgb(${Math.round(40 + 200 * v)}, ${Math.round(110 - 70 * v)}, ${Math.round(200 - 170 * v)})`; }
        g.ctx.fillStyle = fill;
        g.ctx.beginPath();
        g.ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
        g.ctx.fill();
      }
    }
    scaleBar(g);
  };

  const f = replay?.trace[frame];
  let out = 0;
  if (f) for (const s of f.status) if (s === 3) out++;
  const kindsPresent = replay ? [...new Set(Array.from(replay.kinds))].sort() : [];

  return (
    <section className="replay" aria-label="Replay a trial" data-testid="replay">
      <div className="seg" role="group" aria-label="Which trial">
        <button className={`btn small ${row === picks.typical ? 'active' : ''}`} onClick={() => setRow(picks.typical)} data-testid="replay-typical">Typical</button>
        <button className={`btn small ${row === picks.best ? 'active' : ''}`} onClick={() => setRow(picks.best)}>Quickest</button>
        <button className={`btn small ${row === picks.worst ? 'active' : ''}`} onClick={() => setRow(picks.worst)} data-testid="replay-worst">Slowest</button>
        <label className="inline">Trial <input type="number" min={1} max={result.runs} value={row + 1} onChange={(e) => setRow(Math.max(0, Math.min(result.runs - 1, Number(e.target.value) - 1 || 0)))} style={{ width: '4.5em' }} /> of {result.runs}</label>
      </div>
      <div className="replay-canvas">
        <PlanCanvas ref={canvas} paint={paint} initialFit={plan.buildingPerimeterWorld} cursor="default" ariaLabel={`Replay of trial ${row + 1}`} />
      </div>
      {error ? <p className="danger" role="alert">{error}</p> : !replay ? <p className="muted" role="status">Re-running trial {row + 1} from its seed…</p> : (
        <div className="replay-controls">
          <button className="btn small" onClick={() => { if (frame >= frames - 1) setFrame(0); setPlaying((p) => !p); }} data-testid="replay-play">{playing ? 'Pause' : 'Play'}</button>
          <input
            type="range" min={0} max={Math.max(0, frames - 1)} value={frame} aria-label="Time in the trial" data-testid="replay-scrub"
            onChange={(e) => { setPlaying(false); setFrame(Number(e.target.value)); }} style={{ flex: 1 }}
          />
          <span className="num" data-testid="replay-clock">T+{Math.round(f?.t ?? 0)} s · {out}/{f?.status.length ?? 0} out</span>
          <label className="inline">Speed <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>{SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}</select></label>
          <label className="inline">Colour <select value={colour} onChange={(e) => setColour(e.target.value as Colour)} data-testid="replay-colour">
            <option value="status">What they are doing</option>
            <option value="kind">Kind of person</option>
            <option value="delay">Held up so far</option>
          </select></label>
        </div>
      )}
      <p className="muted chart-note">
        {colour === 'status' ? 'Grey: not yet moving. Black: walking. Amber: queueing. Red cross: overcome.' : null}
        {colour === 'kind' ? kindsPresent.map((k) => <span key={k} className="legend-item"><span className="swatch" style={{ background: KIND_COLOURS[k] }} aria-hidden="true" />{KIND_NAMES[['adult', 'child', 'elderly', 'wheelchair'][k]!]}</span>) : null}
        {colour === 'delay' ? 'Blue: not held up. Red: held up a minute or more so far.' : null}
      </p>
    </section>
  );
}
