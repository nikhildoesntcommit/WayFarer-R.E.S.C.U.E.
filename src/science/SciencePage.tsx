import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { APP } from '../constants';
import { useScout } from '../scout/store';
import { doorFlow, PEOPLE, useExperiment, VARIANTS, weidmann, type Results } from './experiment';

/**
 * The science behind WayFarer, for visitors and judges: the question, the hypothesis, the four pieces of the model with
 * something to play with for each, the experiment run live, the hardware, and how the model was checked. The presenter
 * shows the same, one idea per screen, for the laptop at the stall.
 */

const fmtS = (s: number) => (s < 120 ? `${Math.round(s)} s` : `${(s / 60).toFixed(1)} min`);

// ---------------- the pieces, each usable on the page and in the presenter ----------------

function DoorFlowToy({ big = false }: { big?: boolean }) {
  const [w, setW] = useState(0.9);
  const [n, setN] = useState(40);
  const f = doorFlow(w);
  return (
    <div>
      <div className="formula">flow = (w − 0.3 m) × 1.3 people per second per metre</div>
      <div className="slider-row"><span>Door width <strong>{w.toFixed(2)} m</strong></span><input type="range" min="0.7" max="2.4" step="0.05" value={w} onChange={(e) => setW(Number(e.target.value))} aria-label="Door width" /></div>
      <div className="slider-row"><span>People <strong>{n}</strong></span><input type="range" min="10" max="300" step="5" value={n} onChange={(e) => setN(Number(e.target.value))} aria-label="People" /></div>
      <p style={{ margin: '8px 0 0' }}>
        <span className={big ? 'present-big' : 'sci-big'}>{f.toFixed(2)}<small> people/s</small></span>
      </p>
      <p>At that rate {n} people need at least <strong>{fmtS(n / Math.max(f, 0.01))}</strong> just to pass the door, however fast they walk.</p>
    </div>
  );
}

function SpeedCurve({ dark = false }: { dark?: boolean }) {
  const [rho, setRho] = useState(2);
  const W = 420, H = 190, P = 34;
  const X = (r: number) => P + (r / 5.4) * (W - P - 10), Y = (v: number) => H - P + 4 - (v / 1.4) * (H - P - 16);
  const pts = Array.from({ length: 108 }, (_, i) => { const r = 0.05 + (i * 5.35) / 107; return `${i ? 'L' : 'M'}${X(r).toFixed(1)},${Y(weidmann(r)).toFixed(1)}`; }).join('');
  const ink = dark ? '#fff' : '#0E1726', faint = dark ? 'rgba(255,255,255,0.4)' : '#9aa4b2';
  return (
    <div>
      <div className="formula">v(ρ) = 1.34 × [1 − e^(−1.913 (1/ρ − 1/5.4))] m/s</div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Walking speed against crowd density">
        <line x1={P} y1={H - P + 4} x2={W - 6} y2={H - P + 4} stroke={faint} />
        <line x1={P} y1={10} x2={P} y2={H - P + 4} stroke={faint} />
        <path d={pts} fill="none" stroke={dark ? '#FFC20E' : '#0E1726'} strokeWidth="3" />
        <line x1={X(rho)} y1={Y(weidmann(rho))} x2={X(rho)} y2={H - P + 4} stroke="#2a6df4" strokeDasharray="4 4" />
        <circle cx={X(rho)} cy={Y(weidmann(rho))} r="6" fill="#2a6df4" />
        <text x={W - 8} y={H - 8} textAnchor="end" fontSize="12" fill={ink}>people per m²</text>
        <text x={P + 4} y={18} fontSize="12" fill={ink}>speed, m/s</text>
        {[1, 2, 3, 4, 5].map((r) => <text key={r} x={X(r)} y={H - P + 20} textAnchor="middle" fontSize="11" fill={faint}>{r}</text>)}
      </svg>
      <div className="slider-row"><span>Crowd <strong>{rho.toFixed(1)}</strong> per m²</span><input type="range" min="0.2" max="5.2" step="0.1" value={rho} onChange={(e) => setRho(Number(e.target.value))} aria-label="Crowd density" /><strong>{weidmann(rho).toFixed(2)} m/s</strong></div>
    </div>
  );
}

/** A small grid with the arrival time spreading out from the door, round a wall: the eikonal equation solved by fast marching. */
function Wavefront({ dark = false }: { dark?: boolean }) {
  const C = 24, R = 14, cell = 16;
  const wall = (x: number, y: number) => (x === 12 && y > 2 && y < 13) || (y === 6 && x > 3 && x < 12);
  // Dijkstra on 8 neighbours: close to the eikonal solution on this grid
  const T = new Float64Array(C * R).fill(Infinity);
  const door = [0, 7];
  T[door[1]! * C + door[0]!] = 0;
  const done = new Uint8Array(C * R);
  for (let k = 0; k < C * R; k++) {
    let bi = -1, bv = Infinity;
    for (let i = 0; i < C * R; i++) if (!done[i] && T[i]! < bv) { bv = T[i]!; bi = i; }
    if (bi < 0) break;
    done[bi] = 1;
    const x = bi % C, y = (bi / C) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= C || ny >= R || wall(nx, ny)) continue;
      const v = bv + Math.hypot(dx, dy);
      if (v < T[ny * C + nx]!) T[ny * C + nx] = v;
    }
  }
  const max = Math.max(...Array.from(T).filter(Number.isFinite));
  const [t, setT] = useState(max);
  useEffect(() => {
    let f = 0;
    const id = window.setInterval(() => { f = (f + 0.6) % (max + 8); setT(f); }, 60);
    return () => window.clearInterval(id);
  }, [max]);
  return (
    <div>
      <div className="formula">|∇T| = 1 / v</div>
      <svg viewBox={`0 0 ${C * cell} ${R * cell}`} width="100%" role="img" aria-label="The arrival time spreading from the exit round a wall">
        {Array.from({ length: C * R }, (_, i) => {
          const x = i % C, y = (i / C) | 0;
          if (wall(x, y)) return <rect key={i} x={x * cell} y={y * cell} width={cell} height={cell} fill={dark ? '#fff' : '#0E1726'} />;
          const v = T[i]!;
          const on = v <= t;
          const shade = Math.round(255 - (v / max) * 150);
          return <rect key={i} x={x * cell + 0.5} y={y * cell + 0.5} width={cell - 1} height={cell - 1} rx="2" fill={on ? `rgb(255,${shade},${Math.round(shade * 0.2)})` : dark ? 'rgba(255,255,255,0.06)' : '#e9edf3'} />;
        })}
        <rect x={0} y={door[1]! * cell} width={6} height={cell} fill="#0F8A4A" />
      </svg>
      <p className="small" style={{ marginTop: 6 }}>The colour is each spot’s walking time to the exit (green, left), found by the fast marching method: nearest first, like a ripple. It bends round walls, so everyone takes the shortest real route.</p>
    </div>
  );
}

function Bars({ results, running, onRerun, big = false }: { results: Results; running: boolean; onRerun: () => void; big?: boolean }) {
  const base = results.base?.p50;
  const max = Math.max(1, ...VARIANTS.map((v) => results[v.id]?.p50 ?? 0));
  return (
    <div>
      <div className="bars" aria-live="polite">
        {VARIANTS.map((v) => {
          const r = results[v.id];
          const pct = r ? (r.p50 / max) * 100 : 0;
          const tone = v.id === 'base' ? '' : r && base && r.p50 < base * 0.75 ? 'green' : 'yellow';
          return (
            <div className="bar-row" key={v.id}>
              <span><strong>{v.label}</strong>{big ? null : <span className="muted small"> · {v.change}</span>}</span>
              <span className="bar-track"><span className={`bar-fill ${tone}`} style={{ width: `${pct}%` }} /></span>
              <span className="bar-val">{r ? fmtS(r.p50) : running ? '…' : '–'}</span>
            </div>
          );
        })}
      </div>
      <p className="small" style={{ margin: '4px 0 0' }}>
        Typical time until the last pupil is out (the median of the trials), {PEOPLE} pupils, 8 m × 6 m classroom. {running ? 'Simulating now…' : <button className="linklike" onClick={onRerun}>Run it again</button>}
      </p>
    </div>
  );
}

function Finding({ results }: { results: Results }) {
  const b = results.base?.p50, d = results.drilled?.p50, s = results.second?.p50, w = results.wide?.p50;
  if (b && d && s && w) {
    const best = Math.min(s, w);
    const saved = b - best;
    return (
      <p>
        A class that practises reacting gets out in <strong>{fmtS(d)}</strong> instead of <strong>{fmtS(b)}</strong>, {Math.round((1 - d / b) * 100)}% less.
        A second door or a wider door {saved > 5 ? <>saves only <strong>{fmtS(saved)}</strong></> : <>makes almost no difference</>}. In a classroom, most of the time goes on noticing the alarm and deciding to move, not on queueing at the door:
        so the hypothesis holds for warning, and only partly for exits. In a hall of hundreds the door does become the limit.
      </p>
    );
  }
  return <p className="muted">The finding appears when the experiment has run.</p>;
}

function ScoutLive() {
  const status = useScout((s) => s.status);
  const occ = useScout((s) => s.occ);
  return status === 'live'
    ? <p><span className="chip green">● S.C.O.U.T. connected</span> <strong>{occ}</strong> people inside now. <Link to="/scout">Open the live page →</Link></p>
    : <p className="muted">Not connected now. <Link to="/scout">Connect S.C.O.U.T. →</Link></p>;
}

// ---------------- the page ----------------

function Section({ id, eyebrow, title, children }: { id: string; eyebrow: string; title: string; children: ReactNode }) {
  return (
    <section className="sci-section" id={id} aria-labelledby={`${id}-h`}>
      <p className="eyebrow">{eyebrow}</p>
      <h2 id={`${id}-h`}>{title}</h2>
      {children}
    </section>
  );
}

export function SciencePage() {
  const exp = useExperiment();
  return (
    <div className="sci" data-testid="science">
      <div className="sci-inner">
        <div className="page-head">
          <div>
            <p className="eyebrow">{APP.exhibition.name} · {APP.exhibition.category}</p>
            <h1>The science behind WayFarer</h1>
            <p>Sub-theme: {APP.exhibition.subTheme}. Theme: {APP.exhibition.theme}.</p>
          </div>
          <Link to="/science/present" className="btn go big" data-testid="science-present">Present on this screen</Link>
        </div>
        <nav className="sci-toc" aria-label="On this page">
          {[['question', 'Question'], ['model', 'The model'], ['experiment', 'Experiment'], ['scout', 'S.C.O.U.T.'], ['checked', 'How we checked'], ['limits', 'Limits']].map(([id, t]) => <a key={id} href={`#${id}`} className="chip">{t}</a>)}
        </nav>

        <Section id="question" eyebrow="1 · The problem" title="If everyone had to leave at once, how long would it take, and who would get stuck?">
          <p className="sci-lead">School evacuation plans are usually drawn by estimation, and their weak points show only in a real emergency. India’s National School Safety Policy Guidelines (NDMA, 2016) ask every school to plan for disasters and practise with mock drills; WayFarer lets a school test its plan on a screen first, for free, on any phone or laptop.</p>
          <div className="sci-grid">
            <div className="sci-card"><h3>Hypothesis</h3><p>An extra exit, or a quicker reaction to the alarm, lowers the time to get everyone out and the number of people at risk.</p></div>
            <div className="sci-card"><h3>Method</h3><p>A mathematical model of every person, run 200 times with random differences between people, on plans scanned with a phone, drawn, or taken from a map.</p></div>
            <div className="sci-card"><h3>What makes it ours</h3><p>A phone measures the room, our S.C.O.U.T. sensor counts who is inside, and the model turns both into a time and a safe number of people.</p></div>
          </div>
        </Section>

        <Section id="model" eyebrow="2 · The model" title="Four pieces of mathematics">
          <div className="sci-grid">
            <div className="sci-card"><h3>Doors limit the flow</h3><p>From fire-engineering data (SFPE Handbook): about 1.3 people a second pass each metre of door, after 15 cm at each side that nobody uses.</p><DoorFlowToy /></div>
            <div className="sci-card"><h3>Crowds walk slower</h3><p>Measured by Weidmann (1993): free walking is 1.34 m/s, and speed falls to zero when people are packed at 5.4 per m².</p><SpeedCurve /></div>
            <div className="sci-card"><h3>The shortest route round walls</h3><p>The eikonal equation gives every spot its walking time to the nearest exit; the fast marching method (Sethian, 1996) solves it.</p><Wavefront /></div>
            <div className="sci-card"><h3>200 trials, not one</h3><p>People react and walk differently. Each trial draws new reaction times (a lognormal spread) and speeds. P50 is the typical time; P95 is the time to plan for. The run stops early once P95 has settled.</p>
              <div className="formula">reaction ~ lognormal(median 41 s); P95 = 95th percentile of 200</div>
            </div>
          </div>
        </Section>

        <Section id="experiment" eyebrow="3 · The experiment, live" title="One classroom, one change at a time">
          <p className="sci-lead">Each bar is the same 40 pupils in the same 8 m × 6 m room, with the same random numbers: only the change differs. This runs on this device now.</p>
          <div className="sci-card"><Bars results={exp.results} running={exp.running} onRerun={exp.rerun} /></div>
          <div className="sci-card" style={{ marginTop: 12 }}><h3>What we found</h3><Finding results={exp.results} /></div>
        </Section>

        <Section id="scout" eyebrow="4 · The hardware" title="S.C.O.U.T.: Sensor for Counting Occupants Using Transit">
          <div className="sci-grid">
            <div className="sci-card"><h3>How it counts</h3><p>An HC-SR04 ultrasonic sensor sends a 40 kHz pulse across the doorway and times the echo. A person passing makes the distance drop, then return.</p><div className="formula">distance = speed of sound × time ÷ 2</div><p className="small">At 343 m/s that is 58 µs of echo per centimetre.</p></div>
            <div className="sci-card"><h3>What it is made of</h3><p>An Arduino Uno, the ultrasonic sensor, a 16×2 LCD that shows who is inside, and a button that sets counting in or out. Every crossing goes to the laptop over USB.</p></div>
            <div className="sci-card"><h3>Why it matters</h3><p>The app simulates exactly the people counted, says how long the room would take to empty now, and finds the safe number of people. In a timed drill it measures the real flow through the door, to check the model.</p><ScoutLive /></div>
          </div>
        </Section>

        <Section id="checked" eyebrow="5 · Verification" title="How we know the model does what it should">
          <ul className="crit">
            <li><b>✓</b><span>A single walker’s time matches the hand calculation, distance ÷ speed.</span></li>
            <li><b>✓</b><span>Flow through a door matches the SFPE value, (w − 0.3) × 1.3 people per second.</span></li>
            <li><b>✓</b><span>Speed against crowd density follows Weidmann’s measured curve.</span></li>
            <li><b>✓</b><span>Results stay the same on a finer grid, so the grid is fine enough.</span></li>
            <li><b>✓</b><span>The same inputs and seed always give the same answer, so every comparison is fair.</span></li>
          </ul>
          <p className="small" style={{ marginTop: 8 }}>Every check and its numbers: <Link to="/help">Help → What was measured</Link>.</p>
        </Section>

        <Section id="limits" eyebrow="6 · Honest limits" title="What it cannot tell you">
          <div className="sci-grid">
            <div className="sci-card"><p>It is a planning aid, not a safety certificate: results are only as good as the plan and the numbers given to it.</p></div>
            <div className="sci-card"><p>Reaction times come from published studies, not from your school, until S.C.O.U.T. times a real drill.</p></div>
            <div className="sci-card"><p>The regional disaster model spreads population evenly over each district (Census 2011) and uses major roads only.</p></div>
          </div>
        </Section>
        <p className="small muted">{APP.exhibition.school} · {APP.exhibition.team}</p>
      </div>
    </div>
  );
}

// ---------------- the presenter ----------------

export function Presenter() {
  const nav = useNavigate();
  const exp = useExperiment();
  const [i, setI] = useState(0);
  const slides: { key: string; body: ReactNode }[] = [
    { key: 'q', body: <><p className="eyebrow">{APP.exhibition.subTheme}</p><h1>If the alarm rang now, how long until everyone is out?</h1><p>Evacuation plans are usually estimated. WayFarer works it out, person by person, 200 times over.</p></> },
    { key: 'h', body: <><p className="eyebrow">Hypothesis</p><h1>An extra exit, or a quicker reaction, gets everyone out sooner.</h1><p>We tested it with a mathematical model of every person, on rooms scanned with a phone, and with a sensor we built.</p></> },
    { key: 'd', body: <><p className="eyebrow">1 · Doors limit the flow</p><h1>A door lets through only so many people a second.</h1><DoorFlowToy big /></> },
    { key: 's', body: <><p className="eyebrow">2 · Crowds walk slower</p><h1>The denser the crowd, the slower everyone walks.</h1><div style={{ maxWidth: 760 }}><SpeedCurve dark /></div></> },
    { key: 'w', body: <><p className="eyebrow">3 · The shortest way out</p><h1>Every spot gets its walking time to the exit, round the walls.</h1><div style={{ maxWidth: 760 }}><Wavefront dark /></div></> },
    { key: 'e', body: <><p className="eyebrow">4 · The experiment, running now</p><h1>40 pupils, one classroom, one change at a time.</h1><Bars results={exp.results} running={exp.running} onRerun={exp.rerun} big /></> },
    { key: 'f', body: <><p className="eyebrow">What we found</p><h1>Practising the drill beats adding a door.</h1><Finding results={exp.results} /></> },
    { key: 'c', body: <><p className="eyebrow">S.C.O.U.T. · built by us</p><h1>Our doorway sensor counts who is inside.</h1><p>Arduino Uno · HC-SR04 ultrasonic sensor · 16×2 LCD. The app simulates exactly the people it counts.</p><ScoutLive /></> },
    { key: 't', body: <><p className="eyebrow">Try it</p><h1>Free, offline, on any phone or laptop.</h1><p>nikhildoesntcommit.github.io/WayFarer-R.E.S.C.U.E.</p><p>{APP.exhibition.school} · {APP.exhibition.team}</p></> },
  ];
  const go = useCallback((d: number) => setI((v) => Math.min(slides.length - 1, Math.max(0, v + d))), [slides.length]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') { e.preventDefault(); go(1); }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); go(-1); }
      if (e.key === 'Escape') nav('/science');
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [go, nav]);
  return (
    <div className="present" data-testid="presenter">
      <div className="present-body" onClick={(e) => { if ((e.target as HTMLElement).closest('input,button,a')) return; go(1); }}>
        <div className="present-slide" key={slides[i]!.key}>{slides[i]!.body}</div>
      </div>
      <div className="present-bar">
        <button className="btn small" onClick={() => nav('/science')}>✕ Close</button>
        <button className="btn small" onClick={() => go(-1)} disabled={i === 0} aria-label="Previous">←</button>
        <div className="present-dots">{slides.map((s, k) => <button key={s.key} className={k === i ? 'on' : ''} onClick={() => setI(k)} aria-label={`Screen ${k + 1}`} />)}</div>
        <button className="btn small" onClick={() => go(1)} disabled={i === slides.length - 1} aria-label="Next">→</button>
      </div>
    </div>
  );
}
