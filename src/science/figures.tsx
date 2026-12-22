import { useMemo, useState, type PointerEvent, type ReactNode } from 'react';
import { CROWD, FIRE, RESPONSE_PRESETS, UNCERTAINTY, type ResponsePreset } from '../constants';
import { roomReactionS } from '../engine/reaction';
import { fillRooms, flameRadius } from '../engine/fire';
import { doorFlow, useExperiment, useTrials, VARIANTS, weidmann } from './experiment';

/** The figures of the Science page. Each one computes what it shows with the functions the simulator uses. */

const INK = '#0e1726', SOFT = '#667284', RULE = '#d3d9e2', GREEN = '#0f8a4a', RED = '#d7263d', AMBER = '#c26a00', YELLOW = '#ffc20e', BLUE = '#2a6df4';
const secs = (s: number) => `${Math.round(s)} s`;

function Figure({ n, caption, children }: { n: number; caption: string; children: ReactNode }) {
  return <figure className="sci-fig">{children}<figcaption><b>Figure {n}.</b> {caption}</figcaption></figure>;
}

function Slider({ label, value, min, max, step, set, show }: { label: string; value: number; min: number; max: number; step: number; set: (v: number) => void; show: string }) {
  return (
    <label className="sci-slider">
      <span>{label}</span><b>{show}</b>
      <input type="range" min={min} max={max} step={step} value={value} aria-valuetext={show} onChange={(e) => set(Number(e.target.value))} />
    </label>
  );
}

// ---------------- routes: walking time spreading from the exit, and the way out from any spot ----------------

const C = 30, R = 18, CELL = 12;
const solid = (x: number, y: number) => (x === 10 && y < 12) || (x === 20 && y > 5) || (y === 11 && x > 3 && x < 11);
const EXIT: [number, number] = [0, 3];

/** The same boundary-value problem as the simulator's, on a small grid: accept the earliest cell, update its neighbours with the upwind formula. */
function march(): Float64Array {
  const T = new Float64Array(C * R).fill(Infinity);
  const done = new Uint8Array(C * R);
  T[EXIT[1] * C + EXIT[0]] = 0;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= C || y >= R || solid(x, y) || !done[y * C + x] ? Infinity : T[y * C + x]!);
  for (;;) {
    let b = -1;
    for (let i = 0; i < T.length; i++) if (!done[i] && T[i]! < Infinity && (b < 0 || T[i]! < T[b]!)) b = i;
    if (b < 0) return T;
    done[b] = 1;
    const bx = b % C, by = (b / C) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const x = bx + dx, y = by + dy;
      if (x < 0 || y < 0 || x >= C || y >= R || solid(x, y) || done[y * C + x]) continue;
      const a = Math.min(at(x - 1, y), at(x + 1, y)), c = Math.min(at(x, y - 1), at(x, y + 1));
      const t = Math.abs(a - c) < 1 ? (a + c + Math.sqrt(2 - (a - c) ** 2)) / 2 : Math.min(a, c) + 1;
      T[y * C + x] = Math.min(T[y * C + x]!, t);
    }
  }
}

export function RouteFigure({ n }: { n: number }) {
  const T = useMemo(march, []);
  const max = useMemo(() => Math.max(...Array.from(T).filter(Number.isFinite)), [T]);
  const [p, setP] = useState<[number, number]>([26, 14]);
  const [front, setFront] = useState(100);
  const path = useMemo(() => {
    const pts: [number, number][] = [p];
    let [x, y] = p;
    for (let k = 0; k < 400 && T[y * C + x]! > 0; k++) {
      let best: [number, number] = [x, y], bv = T[y * C + x]!;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const u = x + dx, v = y + dy;
        if (u < 0 || v < 0 || u >= C || v >= R || solid(u, v)) continue;
        if (dx && dy && (solid(x + dx, y) || solid(x, y + dy))) continue;
        if (T[v * C + u]! < bv) { bv = T[v * C + u]!; best = [u, v]; }
      }
      if (best[0] === x && best[1] === y) break;
      [x, y] = best;
      pts.push(best);
    }
    return pts;
  }, [p, T]);
  const pick = (e: PointerEvent<SVGSVGElement>) => {
    if (e.type === 'pointermove' && e.buttons === 0) return;
    const b = e.currentTarget.getBoundingClientRect();
    const x = Math.min(C - 1, Math.max(0, Math.floor(((e.clientX - b.left) / b.width) * C))), y = Math.min(R - 1, Math.max(0, Math.floor(((e.clientY - b.top) / b.height) * R)));
    if (!solid(x, y)) setP([x, y]);
  };
  const reach = (front / 100) * max;
  // a cell is half a metre across; free walking speed 1.34 m/s
  const time = (T[p[1] * C + p[0]]! * 0.5) / 1.34;
  return (
    <Figure n={n} caption="Walking time to the exit on the left. Each band is one second further away. Tap anywhere to see the way out from there.">
      <svg viewBox={`0 0 ${C * CELL} ${R * CELL}`} className="sci-touch" role="img" aria-label={`A floor with inner walls, shaded by walking time. From the marked spot the exit is ${time.toFixed(1)} seconds away.`} onPointerDown={pick} onPointerMove={pick}>
        {Array.from({ length: C * R }, (_, i) => {
          const x = i % C, y = (i / C) | 0, v = T[i]!;
          if (solid(x, y)) return <rect key={i} x={x * CELL} y={y * CELL} width={CELL + 0.4} height={CELL + 0.4} fill={INK} />;
          const band = Math.floor((v * 0.5) / 1.34);
          return <rect key={i} x={x * CELL} y={y * CELL} width={CELL + 0.4} height={CELL + 0.4} fill={v > reach ? '#eef1f5' : `hsl(${46 - band * 1.2} 100% ${92 - Math.min(48, band * 3.4) - (band % 2) * 4}%)`} />;
        })}
        <polyline points={path.map(([x, y]) => `${(x + 0.5) * CELL},${(y + 0.5) * CELL}`).join(' ')} fill="none" stroke={BLUE} strokeWidth="3" strokeLinejoin="round" />
        <circle cx={(p[0] + 0.5) * CELL} cy={(p[1] + 0.5) * CELL} r="7" fill={BLUE} stroke="#fff" strokeWidth="2" />
        <rect x={0} y={EXIT[1] * CELL - 4} width="5" height={CELL + 8} fill={GREEN} />
      </svg>
      <Slider label="Wave has spread for" value={front} min={0} max={100} step={1} set={setFront} show={`${((reach * 0.5) / 1.34).toFixed(1)} s`} />
      <p className="sci-read">From the blue dot: <strong>{time.toFixed(1)} s</strong> at an ordinary walk.</p>
    </Figure>
  );
}

// ---------------- speed against density ----------------

export function SpeedFigure({ n }: { n: number }) {
  const [rho, setRho] = useState(2);
  const W = 420, H = 210, L = 40, B = 34;
  const X = (r: number) => L + (r / 5.4) * (W - L - 10), Y = (v: number) => H - B - (v / 1.4) * (H - B - 14);
  const line = (f: (r: number) => number) => Array.from({ length: 100 }, (_, i) => { const r = 0.08 + (i * 5.3) / 99; return `${i ? 'L' : 'M'}${X(r).toFixed(1)},${Y(f(r)).toFixed(1)}`; }).join('');
  // people standing on a regular floor: a square of 3 m × 3 m
  const people = Math.round(rho * 9), side = Math.ceil(Math.sqrt(people));
  return (
    <Figure n={n} caption="Speed falls as a crowd gets denser (Weidmann, 1993). The square is 3 × 3 m of floor, seen from above.">
      <div className="sci-pair">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`At ${rho.toFixed(1)} people per square metre people walk at ${weidmann(rho).toFixed(2)} metres per second`}>
          {[0, 0.5, 1].map((v) => <g key={v}><line x1={L} x2={W - 8} y1={Y(v)} y2={Y(v)} stroke={RULE} /><text x={L - 6} y={Y(v) + 4} textAnchor="end" fontSize="12" fill={SOFT}>{v}</text></g>)}
          {[1, 2, 3, 4, 5].map((r) => <text key={r} x={X(r)} y={H - B + 16} textAnchor="middle" fontSize="12" fill={SOFT}>{r}</text>)}
          <rect x={X(CROWD.crushDensity)} y={14} width={X(5.4) - X(CROWD.crushDensity)} height={H - B - 14} fill={RED} opacity="0.08" />
          <text x={W - 10} y={30} textAnchor="end" fontSize="12" fill={RED}>dangerous</text>
          <path d={line(weidmann)} fill="none" stroke={INK} strokeWidth="3" />
          <line x1={X(rho)} x2={X(rho)} y1={Y(weidmann(rho))} y2={H - B} stroke={BLUE} strokeDasharray="4 4" />
          <circle cx={X(rho)} cy={Y(weidmann(rho))} r="6" fill={BLUE} />
          <text x={W - 8} y={H - 4} textAnchor="end" fontSize="12" fill={INK}>people per m²</text>
          <text x={L + 4} y={12} fontSize="12" fill={INK}>speed, m/s</text>
        </svg>
        <svg viewBox="-4 -4 188 188" className="sci-crowd" aria-hidden="true">
          <rect width="180" height="180" fill="#fff" stroke={INK} strokeWidth="2" />
          {Array.from({ length: people }, (_, i) => <circle key={i} cx={((i % side) + 0.5) * (180 / side)} cy={(Math.floor(i / side) + 0.5) * (180 / Math.ceil(people / side))} r="12" fill={rho > CROWD.crushDensity ? RED : INK} opacity="0.85" />)}
        </svg>
      </div>
      <Slider label="Crowd" value={rho} min={0.3} max={5.2} step={0.1} set={setRho} show={`${rho.toFixed(1)} per m²`} />
      <p className="sci-read">They walk at <strong>{weidmann(rho).toFixed(2)} m/s</strong>, and <strong>{(rho * weidmann(rho)).toFixed(2)}</strong> people pass each metre of corridor every second.</p>
    </Figure>
  );
}

// ---------------- doors ----------------

export function DoorFigure({ n }: { n: number }) {
  const [w, setW] = useState(0.9);
  const [people, setPeople] = useState(40);
  const q = doorFlow(w), px = 150, abreast = Math.max(1, Math.round((w - 0.3) / 0.5));
  return (
    <Figure n={n} caption="People keep about 15 cm from each side of a door frame. Only the width between is used.">
      <svg viewBox="0 0 420 150" role="img" aria-label={`A ${w.toFixed(2)} metre door of which ${(w - 0.3).toFixed(2)} metres are used`}>
        <rect x="0" y="62" width={210 - (w * px) / 2} height="14" fill={INK} /><rect x={210 + (w * px) / 2} y="62" width="300" height="14" fill={INK} />
        <rect x={210 - (w * px) / 2} y="62" width={0.15 * px} height="14" fill={AMBER} opacity="0.35" /><rect x={210 + (w * px) / 2 - 0.15 * px} y="62" width={0.15 * px} height="14" fill={AMBER} opacity="0.35" />
        <rect x={210 - ((w - 0.3) * px) / 2} y="62" width={(w - 0.3) * px} height="14" fill={GREEN} opacity="0.8" />
        {Array.from({ length: 14 }, (_, i) => <circle key={i} cx={210 + ((i % 5) - 2) * 42 + (i % 2) * 12} cy={24 - Math.floor(i / 5) * 24 + 12} r="11" fill={INK} opacity="0.85" />)}
        {Array.from({ length: abreast }, (_, i) => <circle key={i} cx={210 + (i - (abreast - 1) / 2) * 44} cy="112" r="11" fill={INK} opacity="0.85" />)}
        <text x="210" y="145" textAnchor="middle" fontSize="13" fill={GREEN} fontWeight="600">{(w - 0.3).toFixed(2)} m used of {w.toFixed(2)} m</text>
      </svg>
      <Slider label="Door width" value={w} min={0.7} max={2.4} step={0.05} set={setW} show={`${w.toFixed(2)} m`} />
      <Slider label="People" value={people} min={5} max={300} step={5} set={setPeople} show={String(people)} />
      <p className="sci-read"><strong>{q.toFixed(2)}</strong> people a second. The door alone takes <strong>{secs(people / q)}</strong> to pass {people} people, however fast they walk.</p>
    </Figure>
  );
}

// ---------------- reaction time ----------------

export function ReactionFigure({ n }: { n: number }) {
  const [p, setP] = useState<Exclude<ResponsePreset, 'immediate'>>('typical');
  const [area, setArea] = useState(48);
  const W = 420, H = 180, B = 30, MAX = 180;
  const X = (t: number) => 10 + (t / MAX) * (W - 20);
  const keys = ['drilled', 'typical', 'slow', 'asleep'] as const;
  // a room's delay (its own spread) times the building's factor, as one lognormal
  const spread = (k: typeof p) => Math.hypot(RESPONSE_PRESETS[k].sigma, UNCERTAINTY.preMovementSigma);
  const at = (i: number) => ((i + 1) / 200) * MAX;
  const dens = (t: number, k: typeof p) => { const s = spread(k); return Math.exp(-(Math.log(t / roomReactionS(k, area)) ** 2) / (2 * s * s)) / (t * s * Math.sqrt(2 * Math.PI)); };
  const d = (k: typeof p) => { const top = Math.max(...Array.from({ length: 200 }, (_, i) => dens(at(i), k))); return Array.from({ length: 200 }, (_, i) => `${i ? 'L' : 'M'}${X(at(i)).toFixed(1)},${(H - B - (dens(at(i), k) / top) * (H - B - 26)).toFixed(1)}`).join(''); };
  const median = roomReactionS(p, area), s = spread(p);
  const one = (t: number) => `${Math.round(t)} s`;
  return (
    <Figure n={n} caption="How long a room takes to start leaving, for four kinds of crowd and any size of room. Sleepers take as long in a small room as in a large one.">
      <div className="choice" role="group" aria-label="Kind of crowd">{keys.map((k) => <button key={k} type="button" className={`btn small${k === p ? ' active' : ''}`} aria-pressed={k === p} onClick={() => setP(k)}>{RESPONSE_PRESETS[k].label}</button>)}</div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${RESPONSE_PRESETS[p].label}, ${area} square metres: median ${one(median)}`}>
        <line x1="10" x2={W - 10} y1={H - B} y2={H - B} stroke={RULE} />
        {[0, 60, 120, 180].map((t) => <text key={t} x={X(t)} y={H - B + 16} textAnchor={t === 0 ? 'start' : t === MAX ? 'end' : 'middle'} fontSize="12" fill={SOFT}>{t} s</text>)}
        {keys.filter((k) => k !== p).map((k) => <path key={k} d={d(k)} fill="none" stroke={RULE} strokeWidth="2.5" />)}
        <path d={`${d(p)}L${X(MAX)},${H - B}L${X(at(0))},${H - B}Z`} fill={YELLOW} opacity="0.35" />
        <path d={d(p)} fill="none" stroke={INK} strokeWidth="3" />
        <line x1={X(median)} x2={X(median)} y1="10" y2={H - B} stroke={BLUE} strokeDasharray="4 4" /><text x={X(median) + 5} y="18" fontSize="12" fill={BLUE}>median {one(median)}</text>
      </svg>
      <Slider label="Floor area" value={area} min={5} max={600} step={5} set={setArea} show={`${area} m²`} />
      <p className="sci-read">{RESPONSE_PRESETS[p].detail}. Nine rooms in ten start between <strong>{one(median * Math.exp(-1.645 * s))}</strong> and <strong>{one(median * Math.exp(1.645 * s))}</strong>.</p>
    </Figure>
  );
}

// ---------------- fire: a room from the side ----------------

export function SmokeFigure({ n }: { n: number }) {
  const [t, setT] = useState(60);
  const [area, setArea] = useState(48);
  const [ceiling, setCeiling] = useState(2.7);
  const { layers: [layer], hrrKW } = useMemo(() => fillRooms({ areas: [area], heights: [ceiling], doorways: [], fireSpace: 0 }), [area, ceiling]);
  const k = Math.min(FIRE.maxSmokeTimeS, t);
  const z = layer!.heightM[k]!, share = layer!.speedShare[k]!, burning = hrrKW[k]!;
  let head = -1;
  for (let i = 0; i <= FIRE.maxSmokeTimeS; i++) if (layer!.heightM[i]! <= FIRE.headHeightM) { head = i; break; }
  const S = 46, floor = 196, wide = 380, x0 = 20, top = floor - ceiling * S, sy = floor - z * S;
  const dark = Math.min(0.88, 0.25 + (1 - share) * 0.75);
  const fw = Math.max(5, Math.min(46, flameRadius(burning) * S)), fh = Math.min(z * S * 0.95, 12 + 0.235 * burning ** 0.4 * S);
  return (
    <Figure n={n} caption="A closed room seen from the side, with the smoke layer the simulator calculates for it.">
      <svg viewBox="0 0 420 212" role="img" aria-label={`After ${t} seconds the smoke is ${z.toFixed(1)} metres above the floor`}>
        <rect x={x0} y={top} width={wide} height={ceiling * S} fill="#fff" />
        <rect x={x0} y={top} width={wide} height={Math.max(0, sy - top)} fill={INK} opacity={dark} />
        <path d={`M${110 - fw} ${floor}Q${110 - fw * 0.9} ${floor - fh * 0.5} 110 ${floor - fh}Q${110 + fw * 0.9} ${floor - fh * 0.5} ${110 + fw} ${floor}Z`} fill={RED} />
        <path d={`M${110 - fw * 0.5} ${floor}Q${110 - fw * 0.4} ${floor - fh * 0.35} 110 ${floor - fh * 0.6}Q${110 + fw * 0.4} ${floor - fh * 0.35} ${110 + fw * 0.5} ${floor}Z`} fill={YELLOW} />
        {[230, 290, 345].map((x) => <g key={x} fill={z < FIRE.headHeightM ? AMBER : BLUE}><circle cx={x} cy={floor - 1.62 * S} r={0.12 * S + 1} /><rect x={x - 0.17 * S} y={floor - 1.46 * S} width={0.34 * S} height={1.46 * S} rx="7" /></g>)}
        <rect x={x0} y={top} width={wide} height={ceiling * S} fill="none" stroke={INK} strokeWidth="4" />
        <line x1={x0} x2={x0 + wide} y1={floor - FIRE.headHeightM * S} y2={floor - FIRE.headHeightM * S} stroke={AMBER} strokeDasharray="5 5" />
      </svg>
      <Slider label="After the fire starts" value={t} min={0} max={300} step={1} set={setT} show={secs(t)} />
      <Slider label="Floor area" value={area} min={12} max={300} step={4} set={setArea} show={`${area} m²`} />
      <Slider label="Ceiling" value={ceiling} min={2.2} max={4} step={0.1} set={setCeiling} show={`${ceiling.toFixed(1)} m`} />
      <p className="sci-read">
        Fire {Math.round(burning)} kW, smoke down to <strong>{z.toFixed(1)} m</strong> at {Math.round(layer!.tempC[k]!)} °C.
        {' '}{head >= 0 ? <>It reaches head height (dashed, 1.8 m) after <strong>{secs(head)}</strong>.</> : null}
        {' '}{z < FIRE.headHeightM ? <>People in it walk at {Math.round(share * 100)} % of their normal speed.</> : null}
      </p>
    </Figure>
  );
}

// ---------------- chance: 200 evacuations of one room ----------------

export function TrialsFigure({ n }: { n: number }) {
  const run = useTrials(200);
  const W = 420, H = 190, B = 30;
  const bars = useMemo(() => {
    if (!run) return null;
    const lo = Math.floor(Math.min(...run.last) / 5) * 5, hi = Math.ceil(Math.max(...run.last) / 5) * 5 + 5;
    const count = Array.from({ length: Math.max(1, (hi - lo) / 5) }, (_, i) => run.last.filter((v) => v >= lo + i * 5 && v < lo + i * 5 + 5).length);
    return { lo, hi, count };
  }, [run]);
  if (!run || !bars) return <Figure n={n} caption="200 evacuations of one classroom."><p className="sci-wait" role="status">Running 200 evacuations on this device…</p></Figure>;
  const X = (t: number) => 10 + ((t - bars.lo) / (bars.hi - bars.lo)) * (W - 20), top = Math.max(...bars.count);
  return (
    <Figure n={n} caption="When the last of 30 people left an 8 × 6 m classroom, in 200 simulated evacuations run just now on this device.">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Half finish within ${secs(run.p50)}, 95 of 100 within ${secs(run.p95)}`}>
        {bars.count.map((c, i) => { const a = bars.lo + i * 5, h = (c / top) * (H - B - 34); return <rect key={a} x={X(a) + 1} y={H - B - h} width={Math.max(1, X(a + 5) - X(a) - 2)} height={h} fill={a >= run.p95 ? RED : a >= run.p50 ? '#8793a5' : INK} />; })}
        <line x1="10" x2={W - 10} y1={H - B} y2={H - B} stroke={RULE} />
        {[['P50', run.p50], ['P95', run.p95]].map(([l, v]) => <g key={l}><line x1={X(v as number)} x2={X(v as number)} y1="20" y2={H - B} stroke={BLUE} strokeWidth="2" strokeDasharray="4 4" /><text x={X(v as number)} y="14" textAnchor="middle" fontSize="12" fontWeight="600" fill={BLUE}>{l} {secs(v as number)}</text></g>)}
        {[bars.lo, (bars.lo + bars.hi) / 2, bars.hi].map((t, i) => <text key={i} x={X(t)} y={H - B + 17} textAnchor={['start', 'middle', 'end'][i] as 'start'} fontSize="12" fill={SOFT}>{secs(t)}</text>)}
      </svg>
      <p className="sci-read">Same room, same people. The quickest evacuation took <strong>{secs(Math.min(...run.last))}</strong> and the slowest <strong>{secs(Math.max(...run.last))}</strong>.</p>
    </Figure>
  );
}

// ---------------- one change at a time ----------------

export function ChangesFigure({ n }: { n: number }) {
  const [people, setPeople] = useState(40);
  const { results, running } = useExperiment(people);
  const max = Math.max(1, ...VARIANTS.map((v) => results[v.id]?.p50 ?? 0));
  const b = results.base?.p50;
  const best = !running && b ? VARIANTS.filter((v) => v.id !== 'base').map((v) => ({ v, saved: b - (results[v.id]?.p50 ?? b) })).sort((x, y) => y.saved - x.saved) : null;
  return (
    <Figure n={n} caption="The typical time for the last person, in four versions of one 8 × 6 m classroom. Run now, on this device.">
      <Slider label="People in the room" value={people} min={5} max={80} step={5} set={setPeople} show={String(people)} />
      <div className="sci-bars" aria-busy={running}>
        {VARIANTS.map((v) => { const r = results[v.id]; return (
          <div key={v.id}><span><strong>{v.label}</strong> {v.change}</span><i><em style={{ width: `${r ? (r.p50 / max) * 100 : 0}%`, background: v.id === 'base' ? INK : GREEN }} /></i><b>{r ? secs(r.p50) : '…'}</b></div>
        ); })}
      </div>
      <p className="sci-read" aria-live="polite">{best ? <>With {people} people, <strong>{best[0]!.v.label.toLowerCase()}</strong> saves the most: {secs(best[0]!.saved)}. Then {best[1]!.v.label.toLowerCase()} ({secs(best[1]!.saved)}) and {best[2]!.v.label.toLowerCase()} ({secs(best[2]!.saved)}).</> : 'Simulating…'}</p>
    </Figure>
  );
}

// ---------------- measuring with a phone ----------------

export function ScanFigure({ n }: { n: number }) {
  const [h, setH] = useState(1.4);
  const [deg, setDeg] = useState(20);
  const d = h / Math.tan((deg * Math.PI) / 180);
  const per = ((h * h + d * d) / h) * (Math.PI / 180);
  const S = 44, floor = 130, x0 = 36, x1 = x0 + Math.min(8.4, d) * S, y0 = floor - h * S;
  return (
    <Figure n={n} caption="The phone knows its height and its tilt. The distance to the corner follows from the triangle.">
      <svg viewBox="0 0 420 152" role="img" aria-label={`At ${deg} degrees below level, from ${h.toFixed(2)} metres up, the corner is ${d.toFixed(2)} metres away`}>
        <line x1="0" x2="420" y1={floor} y2={floor} stroke={INK} strokeWidth="3" />
        <line x1={x1} x2={x1} y1={floor} y2={floor - 100} stroke={INK} strokeWidth="5" />
        <path d={`M${x0} ${y0}L${x1} ${floor}`} stroke={BLUE} strokeWidth="2.5" />
        <line x1={x0} x2={x1} y1={y0} y2={y0} stroke={SOFT} strokeDasharray="4 4" />
        <path d={`M${x0 + 50} ${y0}A50 50 0 0 1 ${x0 + 50 * Math.cos((deg * Math.PI) / 180)} ${y0 + 50 * Math.sin((deg * Math.PI) / 180)}`} fill="none" stroke={AMBER} strokeWidth="2.5" />
        <text x={x0 + 56} y={y0 + 15} fontSize="14" fill={AMBER}>θ</text>
        <rect x={x0 - 5} y={y0 - 12} width="10" height="24" rx="2" fill={INK} /><text x={x0 - 26} y={(y0 + floor) / 2 + 4} fontSize="14" fill={INK}>h</text>
        <text x={(x0 + x1) / 2} y={floor + 18} textAnchor="middle" fontSize="13" fontWeight="600" fill={BLUE}>d = {d.toFixed(2)} m</text>
      </svg>
      <Slider label="Height h" value={h} min={1} max={1.8} step={0.05} set={setH} show={`${h.toFixed(2)} m`} />
      <Slider label="Tilt θ below level" value={deg} min={10} max={60} step={1} set={setDeg} show={`${deg}°`} />
      <p className="sci-read">An aim one degree out moves this corner by <strong>{Math.round(per * 100)} cm</strong>. Far corners suffer most, so hold the phone steady on them.</p>
    </Figure>
  );
}

export function SquareFigure({ n }: { n: number }) {
  const raw: [number, number][] = [[60, 38], [306, 22], [326, 148], [44, 136]];
  const sq: [number, number][] = [[55, 30], [313, 30], [313, 142], [55, 142]];
  const pts = (a: [number, number][]) => a.map((p) => p.join(',')).join(' ');
  return (
    <Figure n={n} caption="Red: corners as aimed, each a little out. Black: the nearest room with square corners.">
      <svg viewBox="0 0 370 172" role="img" aria-label="Four measured corners forming a skewed shape, and the rectangle fitted to them">
        <polygon points={pts(sq)} fill={YELLOW} fillOpacity="0.16" stroke={INK} strokeWidth="4" />
        <polygon points={pts(raw)} fill="none" stroke={RED} strokeWidth="2" strokeDasharray="5 5" />
        {raw.map(([x, y], i) => <g key={i}><line x1={x} y1={y} x2={sq[i]![0]} y2={sq[i]![1]} stroke={RED} strokeWidth="2" /><circle cx={x} cy={y} r="5" fill={RED} /></g>)}
      </svg>
    </Figure>
  );
}

// ---------------- counting at a door ----------------

export function EchoFigure({ n }: { n: number }) {
  const [d, setD] = useState(45);
  const W = 420;
  return (
    <Figure n={n} caption="The sensor beside a 90 cm doorway. The echo comes back sooner when somebody is in the way.">
      <svg viewBox={`0 0 ${W} 120`} role="img" aria-label={`Somebody ${d} centimetres from the sensor returns the echo after ${Math.round(d * 58.3)} microseconds`}>
        <rect x="10" y="10" width="12" height="100" fill={INK} /><rect x="398" y="10" width="12" height="100" fill={INK} />
        <rect x="22" y="46" width="12" height="28" fill={BLUE} />
        {[1, 2, 3, 4, 5, 6].map((k) => { const x = 34 + k * 26; return x < 34 + (d / 90) * 352 - 14 ? <path key={k} d={`M${x} ${60 - k * 5}Q${x + 9} 60 ${x} ${60 + k * 5}`} fill="none" stroke={BLUE} strokeWidth="2" opacity={1 - k * 0.1} /> : null; })}
        {d < 88 ? <circle cx={34 + (d / 90) * 352} cy="60" r="20" fill={INK} /> : null}
      </svg>
      <Slider label="Nearest thing" value={d} min={10} max={90} step={1} set={setD} show={d < 88 ? `${d} cm` : 'door frame'} />
      <p className="sci-read">The echo returns after <strong>{(d * 0.0583).toFixed(2)} ms</strong>. {d < 67.5 ? 'That is under three quarters of the empty distance, so somebody is in the doorway.' : 'The doorway is clear.'}</p>
    </Figure>
  );
}
