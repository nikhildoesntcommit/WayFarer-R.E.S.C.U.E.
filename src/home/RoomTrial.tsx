import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Gfx } from '../components/PlanCanvas';
import { buildSimContext } from '../engine/agents';
import type { FireHazard } from '../engine/fire';
import { DEFAULT_ROOM, roomPlan, watchRun, type WatchedRun } from '../scout/occupancy';
import type { ScoutWorkerRequest } from '../scout/scout.worker';
import { countOut, drawFire, frameAt, heldColour, playbackSpeed } from '../simulation/visualiser';
import { useSettings } from '../settings';
import { useApp } from '../store';
import { beginTour } from '../library/TemplateGallery';
import type { Plan } from '../types';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const spell = (s: number) => (s < 120 ? `${Math.round(s)} seconds` : `${(s / 60).toFixed(1)} minutes`);

/** Rooms the slider goes through, in metres: from a small office to a hall. */
const ROOMS: [number, number][] = [[4, 3], [5, 4], [6, 5], [8, 6], [10, 7], [12, 9], [15, 11], [18, 13], [22, 16]];

function buildRoom(room: number, people: number, doorM: number, fire: boolean): Plan {
  const [w, d] = ROOMS[room]!;
  const plan = roomPlan({ ...DEFAULT_ROOM, widthM: w, depthM: d, doorWidthM: doorM, response: 'typical' }, people);
  return {
    ...plan,
    name: `Room ${w} × ${d} m`,
    clusters: plan.clusters.map((c) => ({ ...c, label: 'People in the room' })),
    hazards: fire ? [{ id: 'home-fire', kind: 'fire_origin', polygonWorld: [{ x: w * 0.28, y: d * 0.72 }], activeAtSeconds: 0 }] : [],
  } as Plan;
}

/** One room, changed with three sliders and simulated each time, with a typical run played beside a stopwatch. */
export function RoomTrial() {
  const nav = useNavigate();
  const { settings } = useSettings();
  const [room, setRoom] = useState(3);
  const [people, setPeople] = useState(40);
  const [door, setDoor] = useState(0.9);
  const [fire, setFire] = useState(false);
  const [run, setRun] = useState<WatchedRun | null>(null);
  const [busy, setBusy] = useState(true);
  const canvas = useRef<HTMLCanvasElement>(null);
  const worker = useRef<Worker | null>(null);
  const started = useRef(0);
  const [now, setNow] = useState({ t: 0, out: 0 });

  const [w, d] = ROOMS[room]!;
  const most = Math.min(300, Math.floor((w - 1) * (d - 1) * 2));
  const n = Math.min(people, most);
  const plan = useMemo(() => buildRoom(room, n, door, fire), [room, n, door, fire]);
  const ctx = useMemo(() => { try { return buildSimContext(plan); } catch { return null; } }, [plan]);

  useEffect(() => {
    try { worker.current = typeof Worker !== 'undefined' ? new Worker(new URL('../scout/scout.worker.ts', import.meta.url), { type: 'module' }) : null; } catch { worker.current = null; }
    return () => worker.current?.terminate();
  }, []);
  const job = useRef(0);
  useEffect(() => {
    const id = ++job.current;
    setBusy(true);
    const done = (v: WatchedRun | null) => { if (id !== job.current) return; setRun(v); setBusy(false); started.current = performance.now(); };
    const t = window.setTimeout(() => {
      const wk = worker.current;
      if (!wk) { done(watchRun(plan)); return; }
      wk.onmessage = (ev: MessageEvent<{ id: number; value: WatchedRun | null }>) => { if (ev.data.id === id) done(ev.data.value); };
      wk.postMessage({ id, kind: 'watch', plan } satisfies ScoutWorkerRequest);
    }, 220);
    return () => window.clearTimeout(t);
  }, [plan]);

  const paint = useCallback((t: number) => {
    const c = canvas.current;
    const g2 = c?.getContext('2d');
    if (!c || !g2) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const W = c.clientWidth, H = c.clientHeight;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    g2.setTransform(dpr, 0, 0, dpr, 0, 0);
    g2.clearRect(0, 0, W, H);
    // the room, with a little floor outside its door
    const apron = 1.6;
    const scale = Math.min((W - 40) / w, (H - 44) / (d + apron));
    const ox = (W - w * scale) / 2, oy = 26 + d * scale;
    const at = (p: { x: number; y: number }) => ({ x: ox + p.x * scale, y: oy - p.y * scale });
    const g: Gfx = { ctx: g2, w2s: at, s2w: (x, y) => ({ x: (x - ox) / scale, y: (oy - y) / scale }), scale, width: W, height: H };
    g2.fillStyle = '#f4f6f9';
    g2.fillRect(ox, oy - d * scale, w * scale, d * scale);
    const fires = (ctx?.hazards.fires ?? []) as FireHazard[];
    if (fires.length && ctx) drawFire(g, ctx.grid, fires, t);
    g2.strokeStyle = '#ffffff';
    g2.lineWidth = 5;
    g2.lineCap = 'butt';
    const dl = at({ x: (w - door) / 2, y: 0 }), dr = at({ x: (w + door) / 2, y: 0 });
    g2.beginPath();
    g2.moveTo(dl.x, dl.y); g2.lineTo(ox, oy); g2.lineTo(ox, oy - d * scale); g2.lineTo(ox + w * scale, oy - d * scale); g2.lineTo(ox + w * scale, oy); g2.lineTo(dr.x, dr.y);
    g2.stroke();
    g2.strokeStyle = '#3ddc84';
    g2.beginPath(); g2.moveTo(dl.x, dl.y + 4); g2.lineTo(dr.x, dr.y + 4); g2.stroke();
    const f = frameAt(run?.trace, t);
    if (!f) return;
    const r = Math.max(2.4, Math.min(7, 0.2 * scale));
    for (let i = 0; i < f.status.length; i++) {
      const st = f.status[i]!;
      if (st === 3) continue;
      const s = at({ x: f.pos[2 * i]!, y: f.pos[2 * i + 1]! });
      g2.fillStyle = st === 4 ? '#d7263d' : st === 0 ? '#8793a5' : heldColour(f.held[i]!, '#0e1726', '#e08600');
      g2.beginPath(); g2.arc(s.x, s.y, r, 0, Math.PI * 2); g2.fill();
    }
  }, [run, ctx, w, d, door]);

  // the run plays once through and stays on the empty room; moving a slider plays the new one
  useEffect(() => {
    const speed = run ? playbackSpeed(run.lastS) : 1;
    const end = run ? run.lastS + 1 : 0;
    let raf = 0;
    const tick = () => {
      const t = settings.reducedMotion ? 0 : Math.min(end, ((performance.now() - started.current) / 1000) * speed);
      paint(t);
      const c = countOut(frameAt(run?.trace, t));
      setNow((p) => (Math.floor(p.t) === Math.floor(t) && p.out === c.out ? p : { t: Math.min(t, run?.lastS ?? 0), out: c.out }));
      if (run && t < end && !settings.reducedMotion) raf = requestAnimationFrame(tick);
    };
    tick();
    const ro = typeof ResizeObserver !== 'undefined' && canvas.current ? new ResizeObserver(() => paint(settings.reducedMotion ? 0 : Math.min(end, ((performance.now() - started.current) / 1000) * speed))) : null;
    if (canvas.current) ro?.observe(canvas.current);
    return () => { cancelAnimationFrame(raf); ro?.disconnect(); };
  }, [run, paint, settings.reducedMotion]);

  const edit = () => {
    useApp.getState().reset();
    useApp.getState().setPlan(buildRoom(room, n, door, fire));
    nav('/scan/setup');
  };
  return (
    <section className="trial" aria-labelledby="trial-h" data-testid="room-trial">
      <div className="trial-stage">
        <canvas ref={canvas} role="img" aria-label={`A ${w} by ${d} metre room with ${n} people leaving through one door`} />
        <p className="trial-clock" aria-hidden="true"><b>{clock(now.t)}</b><span>{now.out} of {n} out</span></p>
      </div>
      <div className="trial-side">
        <h1 id="trial-h">How long would this room take to empty?</h1>
        <p className="trial-answer" aria-live="polite" data-testid="trial-answer" data-busy={busy}>
          {run ? <>Usually <strong>{spell(run.p50)}</strong>. One time in twenty, more than {spell(run.p95)}.</> : busy ? 'Simulating…' : 'This room could not be simulated.'}
        </p>
        <div className="trial-controls">
          <label><span>People <b>{n}</b></span><input type="range" min={1} max={most} value={n} onChange={(e) => setPeople(Number(e.target.value))} data-testid="trial-people" /></label>
          <label><span>Room <b>{w} × {d} m</b></span><input type="range" min={0} max={ROOMS.length - 1} value={room} onChange={(e) => setRoom(Number(e.target.value))} aria-valuetext={`${w} by ${d} metres`} data-testid="trial-room" /></label>
          <label><span>Door <b>{door.toFixed(2)} m</b></span><input type="range" min={0.7} max={2.4} step={0.05} value={door} onChange={(e) => setDoor(Number(e.target.value))} aria-valuetext={`${door.toFixed(2)} metres wide`} data-testid="trial-door" /></label>
          <label className="trial-fire"><span>Fire in the room</span><input type="checkbox" role="switch" className="switch" checked={fire} onChange={(e) => setFire(e.target.checked)} data-testid="trial-fire" /></label>
        </div>
        <div className="trial-go">
          <button type="button" className="btn go" onClick={edit} data-testid="trial-edit">Edit this room in 3D</button>
          <button type="button" className="btn" onClick={() => beginTour(nav)} data-testid="home-tour">Take the tour</button>
        </div>
      </div>
    </section>
  );
}
