import { RESPONSE_PRESETS } from '../constants';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../store';
import { downloadText } from '../utils/download';
import { analyseDrill, drillCsv, type DrillResult } from './drill';
import { floorLimit, mostThatFit, peopleIn, roomPlan, standingArea, withPeople } from './occupancy';
import { useWidth } from '../results/useWidth';
import { useLiveModel } from './useLiveModel';
import { SCOUT_COMMANDS } from './protocol';
import { ScoutSetup, openSetup } from './ScoutSetup';
import { MANUAL_MAX, hasWebSerial } from './sources';
import { useScout, type SavedDrill } from './store';

const fmtS = (s: number | null | undefined) => (s === null || s === undefined || !Number.isFinite(s) ? '–' : s < 120 ? `${Math.round(s)} s` : `${(s / 60).toFixed(1)} min`);
const fmt2 = (v: number | null) => (v === null ? '–' : v.toFixed(2));

/** Occupancy over the last ten minutes, as a step line. */
function OccupancyChart({ history, cap, safe }: { history: [number, number][]; cap: number | null; safe: number | null }) {
  const [ref, W] = useWidth<SVGSVGElement>();
  const H = 130, pad = 4;
  const now = Date.now();
  const t0 = now - 10 * 60 * 1000;
  const top = Math.max(5, ...history.map(([, v]) => v), cap ?? 0, safe ?? 0) * 1.1;
  const x = (t: number) => pad + ((Math.max(t, t0) - t0) / (now - t0)) * (W - 2 * pad);
  const y = (v: number) => H - pad - (v / top) * (H - 2 * pad);
  let d = '';
  history.forEach(([t, v], i) => {
    d += i === 0 ? `M${x(t)},${y(v)}` : `H${x(t)}V${y(v)}`;
  });
  if (history.length) d += `H${x(now)}`;
  return (
    <svg ref={ref} height={H} className="scout-chart" role="img" aria-label="People inside over the last ten minutes">
      <rect x="0" y="0" width={W} height={H} className="scout-chart-bg" />
      {safe !== null ? <line x1={pad} x2={W - pad} y1={y(safe)} y2={y(safe)} className="scout-line-safe" /> : null}
      {cap !== null ? <line x1={pad} x2={W - pad} y1={y(cap)} y2={y(cap)} className="scout-line-cap" /> : null}
      <path d={d} className="scout-line-occ" />
    </svg>
  );
}

/** People out against time in a drill, with the line the model's door capacity would allow. */
function DrillChart({ r }: { r: DrillResult }) {
  const [ref, W] = useWidth<SVGSVGElement>();
  const H = 200, pl = 34, pb = 22, pt = 8, pr = 8;
  const tMax = Math.max(10, (r.lastOutS ?? 0) * 1.1, r.firstOutS !== null ? r.firstOutS + r.people / r.modelDoorPps : 0);
  const nMax = Math.max(2, r.people) * 1.1;
  const x = (t: number) => pl + (t / tMax) * (W - pl - pr);
  const y = (n: number) => H - pb - (n / nMax) * (H - pb - pt);
  const meas = r.curve.map(([t, n], i) => (i === 0 ? `M${x(t)},${y(n)}` : `H${x(t)}V${y(n)}`)).join('');
  const t1 = r.firstOutS ?? 0;
  const modelEnd = t1 + Math.max(0, r.people - 1) / r.modelDoorPps;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(f * tMax));
  return (
    <svg ref={ref} height={H} className="scout-chart tall" role="img" aria-label="People out against time, measured and the door limit the model assumes">
      <rect x="0" y="0" width={W} height={H} className="scout-chart-bg" />
      {ticks.map((t) => <text key={t} x={x(t)} y={H - 6} className="scout-tick" textAnchor="middle">{t} s</text>)}
      <text x={4} y={y(r.people) + 4} className="scout-tick">{r.people}</text>
      {r.people > 1 ? <line x1={x(t1)} y1={y(1)} x2={x(modelEnd)} y2={y(r.people)} className="scout-line-model" /> : null}
      <path d={meas} className="scout-line-occ" />
    </svg>
  );
}

function SensorBar({ label, d, b }: { label: string; d: number | null; b: number | null }) {
  const blocked = d !== null && b !== null && d > 0 && d < b * 0.7;
  const pct = d !== null && b ? Math.max(0, Math.min(100, (d / b) * 100)) : 0;
  return (
    <div className="scout-sensor">
      <span>{label}</span>
      <div className="scout-sensor-track" aria-hidden="true"><div className={`scout-sensor-fill ${blocked ? 'blocked' : ''}`} style={{ width: `${pct}%` }} /></div>
      <span className="mono">{d === null ? '–' : `${Math.round(d)} cm`}{b ? ` / ${Math.round(b)}` : ''}</span>
    </div>
  );
}

function DrillReport({ d, onDelete }: { d: SavedDrill; onDelete?: () => void }) {
  const r = useMemo(() => analyseDrill({ startMs: d.startMs, exitTimesMs: d.exitTimesMs, occupantsAtStart: d.occupantsAtStart, doorWidthM: d.doorWidthM }), [d]);
  const save = () => downloadText(`scout-${new Date(d.startMs).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`, drillCsv(
    { startMs: d.startMs, exitTimesMs: d.exitTimesMs, occupantsAtStart: d.occupantsAtStart, doorWidthM: d.doorWidthM }, r, d.label), 'text/csv');
  return (
    <div className="panel scout-drill" data-testid="scout-drill-report">
      <div className="panel-head"><strong>{d.label}</strong><span className="small muted">{d.source === 'demo' ? 'practice device' : d.source === 'manual' ? 'typed in' : 'USB'}</span></div>
      <dl className="scout-facts">
        <div><dt>People out</dt><dd>{r.people}{r.leftInside ? ` (${r.leftInside} still counted inside)` : ''}</dd></div>
        <div><dt>First out</dt><dd>{fmtS(r.firstOutS)}</dd></div>
        <div><dt>Last out</dt><dd>{fmtS(r.lastOutS)}</dd></div>
        <div><dt>Mean flow</dt><dd>{fmt2(r.meanFlowPps)} people/s</dd></div>
        <div><dt>Busiest 10 s</dt><dd>{fmt2(r.peakFlowPps)} people/s</dd></div>
        <div><dt>Per metre of door</dt><dd>{fmt2(r.peakSpecificFlow)} (model 1.30)</dd></div>
      </dl>
      {r.people > 0 ? <DrillChart r={r} /> : <p className="small">Nobody was counted out during this drill.</p>}
      <p className="small">
        The dashed line is how fast the model lets people through a {d.doorWidthM.toFixed(2)} m door ({r.modelDoorPps.toFixed(2)} people/s).
        {r.doorUse !== null ? ` At its busiest the real door ran at ${Math.round(r.doorUse * 100)} % of that.` : ''}
        {r.firstOutS !== null ? ` The first person needed ${fmtS(r.firstOutS)} to react and reach the door: in most drills that delay, not the door, decides the total.` : ''}
      </p>
      <div className="row-gap">
        <button className="btn small" onClick={save} data-testid="scout-drill-csv">Save as CSV</button>
        {onDelete ? <button className="btn small" onClick={onDelete}>Delete</button> : null}
      </div>
    </div>
  );
}

/** A number that can be typed freely: it counts once it is in range, and goes back to the last good one when the field is left. */
function NumberInput({ label, value, min, max, step, onSet, zero }: { label: string; value: number; min: number; max: number; step: number; onSet: (v: number) => void; /** 0 is allowed too, for "none" */ zero?: boolean }) {
  const [text, setText] = useState<string | null>(null);
  const read = (t: string): number | null => { const v = Number(t); return t.trim() !== '' && Number.isFinite(v) && ((v >= min && v <= max) || (zero && v === 0)) ? v : null; };
  return (
    <label className="field"><span className="label">{label}</span>
      <input type="number" inputMode="decimal" min={zero ? 0 : min} max={max} step={step} value={text ?? String(value)} aria-invalid={text !== null && read(text) === null}
        onChange={(e) => { setText(e.target.value); const v = read(e.target.value); if (v !== null) onSet(v); }} onBlur={() => setText(null)} /></label>
  );
}

/** SCOUT-01: the live doorway counter and what its count means for an evacuation. */
export function ScoutPage() {
  const nav = useNavigate();
  const s = useScout();
  const openPlan = useApp((a) => a.plan);
  const [typed, setTyped] = useState('');
  const [useOpen, setUseOpen] = useState(false);
  const [big, setBig] = useState(false);
  const [label, setLabel] = useState('');
  const [capInput, setCapInput] = useState('');
  const [, tick] = useState(0);

  useEffect(() => { const t = window.setInterval(() => tick((v) => v + 1), 1000); return () => window.clearInterval(t); }, []);
  // I / O keys add a person in or out (practice device, or any device that accepts "sim" commands)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!s.link || (e.target as HTMLElement)?.closest?.('input, textarea, select')) return;
      if (e.key === 'i' || e.key === 'I') void s.send(SCOUT_COMMANDS.simulateIn);
      if (e.key === 'o' || e.key === 'O') void s.send(SCOUT_COMMANDS.simulateOut);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [s]);

  const basePlan = useMemo(() => (useOpen && openPlan ? openPlan : roomPlan(s.room)), [useOpen, openPlan, s.room]);
  const fits = useMemo(() => mostThatFit(basePlan), [basePlan]);
  const tooMany = s.occ > fits;
  const floorCap = useOpen && openPlan ? null : floorLimit(s.room);
  const { run: est, runBusy, safe: evacSafe, safeBusy } = useLiveModel(basePlan, s.occ > fits ? 0 : s.occ, s.targetS, floorCap ?? 240);
  const safe = evacSafe === null ? null : floorCap === null ? evacSafe : Math.min(evacSafe, floorCap);
  const limitedBy = evacSafe !== null && floorCap !== null && floorCap <= evacSafe ? 'floor' : 'time';
  const over = safe !== null && s.occ > safe;
  const live = s.status === 'live';
  const stale = live && s.lastSeen > 0 && Date.now() - s.lastSeen > 4000;
  const drillRunning = !!s.drill;
  const drillLive = useMemo(() => (s.drill ? analyseDrill({ startMs: s.drill.startMs, exitTimesMs: s.drill.exits, occupantsAtStart: s.drill.occupantsAtStart, doorWidthM: s.room.doorWidthM }) : null), [s.drill, s.room.doorWidthM]);
  const [justSaved, setJustSaved] = useState<SavedDrill | null>(null);

  const simulateNow = () => {
    const n = s.occ;
    const plan = { ...withPeople(basePlan, n), name: `${basePlan.name}: ${n} people counted by S.C.O.U.T.`, updatedAt: Date.now() };
    useApp.setState({ plan, source: 'draw', result: null, findings: [], analysis: null, scenario: null });
    nav('/simulate');
  };
  const editRoom = () => {
    const plan = { ...withPeople(basePlan, Math.max(1, s.occ)), updatedAt: Date.now() };
    useApp.setState({ plan, source: 'draw', result: null, findings: [], analysis: null, scenario: null });
    nav('/mark');
  };

  return (
    <div className={`screen scout ${big ? 'scout-big' : ''}`}>
      <header className="topbar">
        <h2>S.C.O.U.T.</h2>
        <span className={`scout-badge ${live && !stale ? 'on' : s.status === 'lost' || stale ? 'lost' : ''}`} data-testid="scout-status">
          {s.status === 'connecting' ? 'Connecting…' : live ? (stale ? 'No signal' : s.linkKind === 'demo' ? 'Practice device' : s.linkKind === 'manual' ? 'Typed in' : `${s.deviceId || 'Device'} by USB`) : s.status === 'lost' ? 'Disconnected' : 'Not connected'}
        </span>
        <button className="btn small" onClick={() => setBig((v) => !v)} aria-pressed={big}>{big ? 'Normal view' : 'Big screen'}</button>
      </header>
      <main className="page wide">
        {!s.link ? (
          <section className="panel" aria-label="Connect">
            <h3>Connect S.C.O.U.T.</h3>
            <p className="small">The sensor in the doorway counts who goes in and out. This page simulates that many people leaving. <a href="#scout-setup" onClick={openSetup}>Wiring and Arduino code</a></p>
            <div className="scout-connect">
              <div>
                <button className="btn primary" disabled={!hasWebSerial()} onClick={() => s.connect('usb')} data-testid="scout-usb">Connect by USB cable</button>
                <p className="small muted">{hasWebSerial() ? 'Plug in the Arduino, press, and pick its port. On a Mac it is called usbmodem, or usbserial for many Uno copies; on Windows it is COM and a number.' : 'Needs Chrome or Edge on a computer. Safari, Firefox and phones cannot read a USB device; type the count instead.'}</p>
              </div>
              <div>
                <div className="row-gap">
                  <input aria-label="Count on the device's screen" type="number" inputMode="numeric" min={0} max={MANUAL_MAX} placeholder="0" value={typed} onChange={(e) => setTyped(e.target.value)} className="scout-num" />
                  <button className="btn" onClick={() => { void s.connect('manual', typed || '0'); setTyped(''); }} data-testid="scout-manual">Type the count</button>
                </div>
                <p className="small muted">The number on the sensor’s own screen.</p>
              </div>
              <div>
                <button className="btn" onClick={() => s.connect('demo')} data-testid="scout-demo">Use the practice device</button>
                <p className="small muted">People come and go at random. No sensor needed.</p>
              </div>
            </div>
            {s.error ? <p className="scout-error" role="alert">{s.error}</p> : null}
          </section>
        ) : null}

        <div className="scout-grid">
          <section className={`panel scout-count ${over ? 'over' : ''}`} aria-live="polite" aria-label="People inside">
            <div className="scout-big-number" data-testid="scout-occ">{s.occ}</div>
            <div className="scout-big-label">people inside</div>
            <div className="scout-inout"><span>▲ {s.totalIn} in</span><span>▼ {s.totalOut} out</span>{s.cap ? <span>limit {s.cap}</span> : null}</div>
            {safeBusy && safe === null ? <div className="small muted">Working out the safe number…</div> : null}
            {safe !== null ? (
              <div className={`scout-verdict ${over ? 'bad' : 'good'}`} data-testid="scout-verdict">
                {over
                  ? `Over the safe number of ${safe} (${limitedBy === 'floor' ? 'floor space' : `out within ${fmtS(s.targetS)}`})`
                  : `${Math.max(0, safe - s.occ)} more can come in (safe number ${safe}, set by ${limitedBy === 'floor' ? 'floor space' : `getting out within ${fmtS(s.targetS)}`})`}
              </div>
            ) : null}
            {s.link ? (
              <div className="row-gap scout-manual">
                <button className="btn small" onClick={() => s.send(SCOUT_COMMANDS.simulateIn)} aria-label="Add one person in">+ in</button>
                <button className="btn small" onClick={() => s.send(SCOUT_COMMANDS.simulateOut)} aria-label="Add one person out">− out</button>
                <button className="btn small" onClick={() => { if (window.confirm('Set the count back to zero?')) void s.send(SCOUT_COMMANDS.reset); }}>Reset</button>
                {s.linkKind === 'manual' ? (
                  <>
                    <input aria-label="New count from the device's screen" type="number" inputMode="numeric" min={0} max={MANUAL_MAX} placeholder={String(s.occ)} value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && typed !== '') { void s.send(SCOUT_COMMANDS.setCount(Number(typed))); setTyped(''); } }} className="scout-num" />
                    <button className="btn small" disabled={typed === ''} onClick={() => { void s.send(SCOUT_COMMANDS.setCount(Number(typed))); setTyped(''); }} data-testid="scout-set">Set count</button>
                  </>
                ) : null}
                {s.linkKind === 'usb' ? <button className="btn small" onClick={() => s.send(SCOUT_COMMANDS.calibrate)} title="Measure the empty doorway again (keep it clear)">Measure the door again</button> : null}
                <button className="btn small" onClick={() => s.disconnect()}>Disconnect</button>
              </div>
            ) : null}
            {s.missed > 0 ? <p className="small scout-error">{s.missed} crossing{s.missed === 1 ? '' : 's'} may have been missed (lost messages).</p> : null}
          </section>

          <section className="panel scout-model" aria-label="If the alarm sounded now">
            <h3>If the alarm sounded now</h3>
            {tooMany ? (
              <p className="scout-error" role="status" data-testid="scout-too-many">{s.occ.toLocaleString('en-IN')} people do not fit in this room: at most {fits.toLocaleString('en-IN')} can stand in it. Check the count, or the size of the room below.</p>
            ) : s.occ > 0 && est ? (
              <p className={`scout-estimate ${runBusy ? 'busy' : ''}`} data-testid="scout-estimate">
                {est.people} {est.people === 1 ? 'person' : 'people'}: usually out after <strong>{fmtS(est.p50)}</strong>, one time in twenty after <strong>{fmtS(est.p95)}</strong>.
              </p>
            ) : <p className="small">{s.occ > 0 ? 'Simulating…' : 'The estimate appears when someone is inside.'}</p>}
            {s.occ > 0 && est && !tooMany ? <p className="small muted">{runBusy ? 'Updating… ' : ''}From {est.trials} quick runs.</p> : null}
            <div className="row-gap">
              <button className="btn primary go" onClick={simulateNow} disabled={s.occ < 1 || tooMany} data-testid="scout-simulate">{s.occ < 1 ? 'Nobody to simulate yet' : `Simulate ${s.occ} ${s.occ === 1 ? 'person' : 'people'} now`}</button>
              <button className="btn" onClick={editRoom}>Open the room in the editor</button>
            </div>
          </section>
        </div>

        <section className="panel scout-room" aria-label="The room it is watching">
              <h3>The room it is watching</h3>
              {openPlan ? (
                <label className="scout-check"><input type="checkbox" checked={useOpen} onChange={(e) => setUseOpen(e.target.checked)} /> Use the open project, “{openPlan.name}” ({peopleIn(openPlan)} people now, scaled to the count)</label>
              ) : null}
              {!useOpen ? (
                <div className="scout-fields">
                  <NumberInput label="Width, m" min={3} max={40} step={0.1} value={s.room.widthM} onSet={(v) => s.setRoom({ widthM: v })} />
                  <NumberInput label="Depth, m" min={3} max={40} step={0.1} value={s.room.depthM} onSet={(v) => s.setRoom({ depthM: v })} />
                  <NumberInput label="Counted door, m" min={0.6} max={3} step={0.05} value={s.room.doorWidthM} onSet={(v) => s.setRoom({ doorWidthM: v })} />
                  <NumberInput label="Second door, m (0 for none)" zero min={0.6} max={3} step={0.05} value={s.room.secondDoorWidthM ?? 0} onSet={(v) => s.setRoom({ secondDoorWidthM: v > 0 ? v : null })} />
                  <NumberInput label="Space per person, m²" min={0.3} max={10} step={0.1} value={s.room.areaPerPersonM2 ?? 1} onSet={(v) => s.setRoom({ areaPerPersonM2: v })} />
                  <NumberInput label="Everyone out within, s" min={30} max={900} step={10} value={s.targetS} onSet={(v) => s.setTarget(v)} />
                  <label className="field"><span className="label">They react</span><select value={s.room.response} onChange={(e) => s.setRoom({ response: e.target.value as typeof s.room.response })}>{Object.entries(RESPONSE_PRESETS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></label>
                </div>
              ) : null}
              <p className="small muted" data-testid="scout-safe-why">The safe number is the largest crowd that gets out within the target time and also fits on the floor.{floorCap !== null ? ` This floor has room for ${floorCap}: a strip of 0.5 m along the walls is left free, which leaves ${standingArea(s.room).toFixed(0)} of ${(s.room.widthM * s.room.depthM).toFixed(0)} m², at ${s.room.areaPerPersonM2} m² for each person.` : ''}</p>
              {s.link && s.linkKind === 'usb' && safe !== null ? (
                <div className="row-gap">
                  <input aria-label="Capacity for the device" type="number" min={1} placeholder={String(safe)} value={capInput} onChange={(e) => setCapInput(e.target.value)} className="scout-num" />
                  <button className="btn small" onClick={() => s.send(SCOUT_COMMANDS.capacity(Number(capInput) || safe))}>Send capacity to the device</button>
                </div>
              ) : null}
        </section>

        <section className="panel" aria-label="Last ten minutes">
          <div className="panel-head"><h3>Last ten minutes</h3><ul className="keys"><li><i className="line occ" />People inside</li><li><i className="line safe" />Safe number</li>{s.cap ? <li><i className="line cap" />Limit on the device</li> : null}</ul></div>
          <OccupancyChart history={s.history} cap={s.cap} safe={safe} />
          {s.linkKind === 'usb' ? (
            <div className="scout-sensors">
              <SensorBar label={s.distB ? "Sensor A (outer)" : "Ultrasonic sensor"} d={s.distA} b={s.baseA} />
              {s.distB ? <SensorBar label="Sensor B (inner)" d={s.distB} b={s.baseB} /> : null}
            </div>
          ) : null}
          <ol className="scout-log" reversed data-testid="scout-log">
            {s.crossings.slice(-8).reverse().map((c) => (
              <li key={`${c.seq}-${c.at}`}><span className={c.dir}>{c.dir === 'in' ? '▲ in' : c.dir === 'out' ? '▼ out' : '● count set'}</span> {new Date(c.at).toLocaleTimeString()}, {c.occ} inside</li>
            ))}
          </ol>
        </section>

        <section className="panel" aria-label="Timed drill">
          <h3>Timed drill</h3>
          <p className="small">Start when the alarm sounds. Each person counted out is timed and compared with the simulation.</p>
          {!drillRunning ? (
            <div className="row-gap">
              <input aria-label="Drill name" placeholder="Name, e.g. Class IX-B" value={label} onChange={(e) => setLabel(e.target.value)} />
              <button className="btn primary" disabled={!s.link} onClick={() => { setJustSaved(null); s.startDrill(); }} data-testid="scout-drill-start">Start the alarm and the clock</button>
            </div>
          ) : (
            <div className="scout-drill-live">
              <div className="scout-big-number small">{fmtS((Date.now() - s.drill!.startMs) / 1000)}</div>
              <p>{drillLive?.people ?? 0} of {s.drill!.occupantsAtStart} out, {s.occ} still counted inside</p>
              <button className="btn danger" onClick={() => setJustSaved(s.stopDrill(label))} data-testid="scout-drill-stop">Everyone is out: stop</button>
            </div>
          )}
          {justSaved ? <DrillReport d={justSaved} /> : null}
          {s.drills.filter((d) => d.id !== justSaved?.id).length ? (
            <details>
              <summary>Earlier drills ({s.drills.filter((d) => d.id !== justSaved?.id).length})</summary>
              {s.drills.filter((d) => d.id !== justSaved?.id).map((d) => <DrillReport key={d.id} d={d} onDelete={() => s.deleteDrill(d.id)} />)}
            </details>
          ) : null}
        </section>

        <ScoutSetup />

        <details className="panel"><summary>How it counts</summary><p>An ultrasonic sensor looks across the doorway at waist height. Each person who passes makes the distance drop and then return, and the Arduino counts them once the doorway is clear. The button on the device sets whether people are counted in or out.</p></details>
      </main>
    </div>
  );
}
