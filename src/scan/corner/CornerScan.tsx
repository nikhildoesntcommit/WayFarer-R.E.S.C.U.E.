import { CameraPrivacy } from '../CameraPrivacy';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApp } from '../../store';
import { savePlanWithMeta } from '../../persistence/library';
import { useSensors } from '../sensors';
import { AimError, ARM_M, computeCornerPosition, DEFAULT_PHONE_HEIGHT_M, nearestCornerDistance } from '../geometry';
import { thisDevice } from '../scanInfo';
import type { WorldPoint } from '../../types';
import { area, cornerPlan, defaultPeople, scaleAll, selfCrossing, snapDoor, squareFit, straighten, wallLengths, type ScanDoor } from './model';

/**
 * The camera room scan for every phone. Stand in the room, hold the phone upright at a known height, and aim the
 * crosshair at each corner of the floor in turn, then at the two sides of each doorway. The phone's motion sensors give
 * the angle down to the floor and the direction, and so the distance: d = h / tan(angle below the horizon). Nothing from
 * the camera is stored; the picture is only there to aim with. The size is then checked, and the room set up in 3-D
 * (RoomSetup).
 */

type Stage = 'intro' | 'corners' | 'doors' | 'review';
const HEIGHT_KEY = 'wayfarer.scan.height';
const HEIGHTS = [1.2, 1.3, 1.4, 1.5];
const fmt = (m: number) => `${m.toFixed(2)} m`;

interface Aim { ok: true; p: WorldPoint; d: number } interface AimBad { ok: false; why: string }

/** The room so far, from above, fitted to its box. */
function MiniPlan({ corners, doors, pending, aim, closed, size = 150, labels = false }: { corners: WorldPoint[]; doors: ScanDoor[]; pending?: WorldPoint | null; aim?: WorldPoint | null; closed: boolean; size?: number; labels?: boolean }) {
  const pts = [...corners, ...doors.flatMap((d) => [d.a, d.b]), ...(labels ? [] : [{ x: 0, y: 0 }]), ...(aim ? [aim] : []), ...(pending ? [pending] : [])];
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const pad = labels ? 1.4 : 0.6;
  const x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad, y1 = Math.max(...ys) + pad;
  const k = (size - 16) / Math.max(x1 - x0, y1 - y0, 3);
  const ox = (size - (x1 - x0) * k) / 2, oy = (size - (y1 - y0) * k) / 2;
  const X = (x: number) => ox + (x - x0) * k, Y = (y: number) => size - oy - (y - y0) * k;
  const path = corners.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join('') + (closed && corners.length > 2 ? 'Z' : '');
  const lens = wallLengths(corners);
  return (
    <svg viewBox={`0 0 ${size} ${size}`} width="100%" height="100%" aria-label="The room so far, seen from above">
      {corners.length > 1 ? <path d={path} fill={closed ? 'rgba(15,138,74,0.08)' : 'none'} stroke="#0E1726" strokeWidth={labels ? 4 : 3} strokeLinejoin="round" /> : null}
      {doors.map((d, i) => {
        const s = closed ? snapDoor(corners, d) : null;
        if (s) {
          const a = corners[s.wall]!, b = corners[(s.wall + 1) % corners.length]!;
          const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
          const p = (t: number) => ({ x: a.x + ((b.x - a.x) * t) / L, y: a.y + ((b.y - a.y) * t) / L });
          const q0 = p(s.t0), q1 = p(s.t1);
          return (
            <g key={i}>
              <line x1={X(q0.x)} y1={Y(q0.y)} x2={X(q1.x)} y2={Y(q1.y)} stroke="#0F8A4A" strokeWidth={labels ? 9 : 7} strokeLinecap="round" />
              {labels ? <text x={X((q0.x + q1.x) / 2)} y={Y((q0.y + q1.y) / 2) + 4} textAnchor="middle" fontSize="11" fontWeight="700" fill="#0F8A4A" stroke="#fff" strokeWidth="4" paintOrder="stroke">door {s.widthM.toFixed(2)}</text> : null}
            </g>
          );
        }
        return <line key={i} x1={X(d.a.x)} y1={Y(d.a.y)} x2={X(d.b.x)} y2={Y(d.b.y)} stroke="#0F8A4A" strokeWidth={5} strokeLinecap="round" />;
      })}
      {labels && closed ? corners.map((a, i) => {
        const b = corners[(i + 1) % corners.length]!;
        // outside the room: away from its middle
        const cx = corners.reduce((s, p) => s + X(p.x), 0) / corners.length, cy = corners.reduce((s, p) => s + Y(p.y), 0) / corners.length;
        const mx = (X(a.x) + X(b.x)) / 2, my = (Y(a.y) + Y(b.y)) / 2;
        let nx = -(Y(b.y) - Y(a.y)), ny = X(b.x) - X(a.x);
        const L = Math.hypot(nx, ny) || 1; nx /= L; ny /= L;
        if ((mx - cx) * nx + (my - cy) * ny < 0) { nx = -nx; ny = -ny; }
        return <text key={`l${i}`} x={mx + nx * 16} y={my + ny * 16 + 4} textAnchor="middle" fontSize="12" fontWeight="600" fontFamily="IBM Plex Mono, monospace" fill="#3A4658" stroke="#fff" strokeWidth="4" paintOrder="stroke">{lens[i]!.toFixed(2)} m</text>;
      }) : null}
      {corners.map((p, i) => <circle key={i} cx={X(p.x)} cy={Y(p.y)} r={labels ? 5 : 4} fill="#FFC20E" stroke="#0E1726" strokeWidth="1.5" />)}
      {pending ? <circle cx={X(pending.x)} cy={Y(pending.y)} r="5" fill="#3ddc84" stroke="#06281a" /> : null}
      {aim ? <><line x1={X(0)} y1={Y(0)} x2={X(aim.x)} y2={Y(aim.y)} stroke="#2a6df4" strokeWidth="1.5" strokeDasharray="3 3" /><circle cx={X(aim.x)} cy={Y(aim.y)} r="3.5" fill="#2a6df4" /></> : null}
      {labels ? null : <circle cx={X(0)} cy={Y(0)} r={5} fill="#2a6df4" stroke="#fff" strokeWidth="2" />}
    </svg>
  );
}

function Reticle({ ok, door }: { ok: boolean; door: boolean }) {
  const c = !ok ? '#ff6b7a' : door ? '#3ddc84' : '#FFC20E';
  return (
    <div className="cs-reticle" aria-hidden="true">
      <svg viewBox="0 0 86 86">
        <circle cx="43" cy="43" r="30" fill="none" stroke="rgba(0,0,0,0.5)" strokeWidth="6" />
        <circle cx="43" cy="43" r="30" fill="none" stroke={c} strokeWidth="3" />
        <path d="M43 4v20M43 62v20M4 43h20M62 43h20" stroke="rgba(0,0,0,0.5)" strokeWidth="5" />
        <path d="M43 4v20M43 62v20M4 43h20M62 43h20" stroke="#fff" strokeWidth="2.2" />
        <circle cx="43" cy="43" r="3" fill={c} />
      </svg>
    </div>
  );
}

export function CornerScan() {
  const nav = useNavigate();
  const setPlan = useApp((s) => s.setPlan);
  const setSource = useApp((s) => s.setSource);
  const sensors = useSensors();
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [stage, setStage] = useState<Stage>('intro');
  const [height, setHeight] = useState<number>(() => { try { const v = Number(localStorage.getItem(HEIGHT_KEY)); return v > 0.5 && v < 2.2 ? v : DEFAULT_PHONE_HEIGHT_M; } catch { return DEFAULT_PHONE_HEIGHT_M; } });
  const [corners, setCorners] = useState<WorldPoint[]>([]);
  const [doors, setDoors] = useState<ScanDoor[]>([]);
  const [pending, setPending] = useState<WorldPoint | null>(null);
  const [aim, setAim] = useState<Aim | AimBad | null>(null);
  const [problem, setProblem] = useState('');
  const [flash, setFlash] = useState('');
  const [camOk, setCamOk] = useState(true);
  // review
  const [square, setSquare] = useState(true);
  const [tapeWall, setTapeWall] = useState(0);
  const [tapeM, setTapeM] = useState('');

  useEffect(() => { try { localStorage.setItem(HEIGHT_KEY, String(height)); } catch { /* not remembered */ } }, [height]);
  useEffect(() => () => { stream.current?.getTracks().forEach((t) => t.stop()); }, []);

  // read where the crosshair is aimed about ten times a second
  useEffect(() => {
    if (stage !== 'corners' && stage !== 'doors') return;
    let alive = true;
    const tick = () => {
      if (!alive) return;
      const o = sensors.orient.current;
      if (!o.live) setAim({ ok: false, why: 'Waiting for the motion sensors…' });
      else {
        try {
          const r = computeCornerPosition({ beta: o.pitch, headingDeg: o.heading, armM: ARM_M, phoneHeightM: height, videoWidth: 1000, videoHeight: 1000, tapX: 500, tapY: 500 });
          setAim(r.distanceM > 15 ? { ok: false, why: 'Too far: aim lower' } : { ok: true, p: { x: r.x, y: r.y }, d: r.distanceM });
        } catch (e) {
          setAim({ ok: false, why: e instanceof AimError ? 'Tilt down to the floor' : 'Aim at the floor' });
        }
      }
      window.setTimeout(tick, 100);
    };
    tick();
    return () => { alive = false; };
  }, [stage, height, sensors.orient]);

  const start = async () => {
    setProblem('');
    // iPhones ask for the motion sensors only from a tap: this one
    const motionOk = await sensors.requestMotion();
    if (!motionOk) {
      setProblem(typeof window !== 'undefined' && !('DeviceOrientationEvent' in window)
        ? 'This browser gives no motion sensor readings, so it cannot measure by aiming. Open WayFarer on a phone.'
        : 'The motion sensors were refused. On an iPhone: Settings → Apps → Safari → Motion & Orientation Access, then reload.');
      return;
    }
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
      stream.current = s;
      setCamOk(true);
    } catch {
      // the camera is only there to aim with: without it the scan still works, aimed by the phone's edge
      setCamOk(false);
    }
    setStage('corners');
  };
  useEffect(() => {
    if ((stage === 'corners' || stage === 'doors') && video.current && stream.current && video.current.srcObject !== stream.current) {
      video.current.srcObject = stream.current;
      void video.current.play().catch(() => {});
    }
  }, [stage]);

  const take = useCallback((): WorldPoint | null => {
    const s = sensors.sampleAim(400);
    const o = sensors.orient.current;
    if (!o.live) { setFlash('No motion sensor readings yet'); return null; }
    if (s && s.spreadDeg > 3) { setFlash('Hold still for a moment, then press again'); return null; }
    try {
      const r = computeCornerPosition({ beta: s?.beta ?? o.pitch, headingDeg: s?.heading ?? o.heading, armM: ARM_M, phoneHeightM: height, videoWidth: 1000, videoHeight: 1000, tapX: 500, tapY: 500 });
      if (r.distanceM > 15) { setFlash('That point is too far to measure well. Walk closer.'); return null; }
      navigator.vibrate?.(30);
      return { x: r.x, y: r.y };
    } catch {
      setFlash('Aim at the floor, below the horizon');
      return null;
    }
  }, [height, sensors]);
  useEffect(() => { if (!flash) return; const t = window.setTimeout(() => setFlash(''), 2200); return () => window.clearTimeout(t); }, [flash]);

  const shutter = () => {
    const p = take();
    if (!p) return;
    if (stage === 'corners') {
      if (corners.length && nearestCornerDistance(corners, p) < 0.35) { setFlash('That corner is already marked'); return; }
      setCorners((c) => [...c, p]);
      setFlash(`Corner ${corners.length + 1} marked`);
    } else if (stage === 'doors') {
      if (!pending) { setPending(p); setFlash('Now the other side of the doorway'); return; }
      const d = { a: pending, b: p };
      const s = snapDoor(corners, d);
      if (!s) { setPending(null); setFlash('That did not land on a wall. Try again.'); return; }
      setDoors((ds) => [...ds, d]);
      setPending(null);
      setFlash(`Doorway ${doors.length + 1}: ${s.widthM.toFixed(2)} m wide`);
    }
  };
  const undo = () => {
    if (stage === 'doors') {
      if (pending) setPending(null);
      else if (doors.length) setDoors((d) => d.slice(0, -1));
      else setStage('corners');
    } else setCorners((c) => c.slice(0, -1));
  };
  const closeRoom = () => {
    if (corners.length < 3) return;
    if (selfCrossing(corners)) { setFlash('Two walls cross: the corners were taken out of order. Undo and go round the room in one direction.'); return; }
    setStage('doors');
  };

  // ---- review ----
  const fit = useMemo(() => (square ? squareFit(corners, height) : { corners, squared: false, movedM: 0, turn: 0 }), [corners, square, height]);
  const straight = useMemo(() => straighten(fit.corners, doors, fit.turn), [fit, doors]);
  const shaped = straight.corners;
  const tape = Number(tapeM.replace(',', '.'));
  const lens = wallLengths(shaped);
  const k = tape > 0.5 && tape < 60 && lens[tapeWall] ? tape / lens[tapeWall]! : 1;
  const final = useMemo(() => {
    // doors are snapped to the squared room by moving each with the corner it is nearest to
    const sc = scaleAll(shaped, straight.doors, k);
    return sc;
  }, [shaped, straight, k]);
  const floorArea = area(final.corners);
  const finish = async () => {
    try {
      const plan = cornerPlan({
        corners: final.corners, doors: final.doors, people: defaultPeople(final.corners), response: 'typical', name: 'Scanned room', phoneHeightM: height, squared: fit.squared,
        ...(k !== 1 ? { calibration: { measuredM: lens[tapeWall]!, trueM: tape, scale: k } } : {}),
        device: thisDevice(),
      });
      await savePlanWithMeta(plan, { id: plan.id, projectId: plan.id, scenarioName: 'Base' }).catch(() => {});
      setSource('draw');
      setPlan(plan);
      stream.current?.getTracks().forEach((t) => t.stop());
      nav('/scan/furnish');
    } catch (e) {
      setProblem((e as Error).message);
    }
  };

  if (stage === 'intro') {
    return (
      <div className="cs-intro" data-testid="corner-intro">
        <div className="inner">
          <Link to="/scan" className="btn small" data-testid="scan-back">Back</Link>
          <h1 style={{ fontSize: '1.7rem', margin: '16px 0 8px' }}>How high are you holding the phone?</h1>
          <div className="panel">
            <h2 style={{ margin: '0 0 8px', fontSize: '1.05rem' }}>From the floor</h2>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              {HEIGHTS.map((h) => <button key={h} type="button" className={`btn small${Math.abs(height - h) < 0.001 ? ' primary' : ''}`} onClick={() => setHeight(h)}>{h.toFixed(1)} m</button>)}
              <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                <input type="number" inputMode="decimal" step="0.01" min="0.6" max="2.1" aria-label="Height of the phone above the floor, in metres" value={height} onChange={(e) => setHeight(Math.min(2.1, Math.max(0.6, Number(e.target.value) || DEFAULT_PHONE_HEIGHT_M)))} className="cs-num" data-testid="corner-height" /> m
              </label>
            </div>
            <p className="small muted" style={{ margin: '8px 0 0' }}>Measure it if you can: the size of the room depends on it.</p>
          </div>
          {sensors.motion === 'unavailable' ? <p className="danger" role="alert">This device has no motion sensors, so it cannot measure by aiming. Open WayFarer on a phone, or draw the room instead.</p> : null}
          {problem ? <p className="danger" role="alert">{problem}</p> : null}
          <button type="button" className="btn go big block" style={{ marginTop: 14 }} onClick={() => void start()} disabled={sensors.motion === 'unavailable'} data-testid="corner-start">Start scanning</button>
          <CameraPrivacy />
        </div>
      </div>
    );
  }

  if (stage === 'review') {
    return (
      <div className="cs-review" data-testid="corner-review">
        <header className="topbar">
          <button className="btn small" onClick={() => setStage('doors')}>Back</button>
          <h2>Check the size</h2>
        </header>
        <div className="plan-box" style={{ marginTop: 10 }}>
          <MiniPlan corners={final.corners} doors={final.doors} closed size={320} labels />
        </div>
        <div className="cs-check">
          <p style={{ margin: 0 }} data-testid="corner-size"><strong>{floorArea.toFixed(1)} m²</strong> of floor, {final.doors.length} doorway{final.doors.length === 1 ? '' : 's'}.{fit.movedM > 0.4 ? ` The aim was up to ${(fit.movedM * k).toFixed(1)} m out, so measure a wall.` : ''}</p>
          <label className="cs-line">
            <span>Right-angled corners</span>
            <input type="checkbox" className="switch" checked={square} onChange={(e) => setSquare(e.target.checked)} data-testid="corner-square" />
          </label>
          <div className="cs-line">
            <label htmlFor="cs-tape">Correct a wall</label>
            <select value={tapeWall} aria-label="Which wall was measured" onChange={(e) => setTapeWall(Number(e.target.value))} className="cs-num wide">
              {lens.map((L, i) => <option key={i} value={i}>{L.toFixed(2)} m</option>)}
            </select>
            <span>is</span>
            <input id="cs-tape" inputMode="decimal" placeholder="by tape" value={tapeM} onChange={(e) => setTapeM(e.target.value)} className="cs-num" data-testid="corner-tape" /> m
          </div>
          {problem ? <p className="danger" role="alert">{problem}</p> : null}
          <button className="btn go big block" onClick={() => void finish()} data-testid="corner-next">Continue to furnishing</button>
        </div>
      </div>
    );
  }

  const doorsMode = stage === 'doors';
  const step = doorsMode
    ? pending ? 'Now aim at the OTHER side of the same doorway' : doors.length ? 'Mark another doorway, or press Done' : 'Aim at one side of the doorway, where its frame meets the floor'
    : corners.length === 0 ? 'Aim at a corner of the floor, where two walls meet it'
    : corners.length < 3 ? `Corner ${corners.length + 1}: the next corner round the room`
    : 'Next corner, or press Room done once every corner is marked';

  return (
    <div className="cs" data-testid="corner-capture">
      <div className="cs-stage">
        {camOk ? <video ref={video} className="cs-video" playsInline muted autoPlay /> : <div className="cs-video" style={{ background: 'linear-gradient(#1c2940, #0e1726)' }} />}
        <div className="cs-shade" />
        <div className="cs-top">
          <button className="cs-pill" onClick={() => { stream.current?.getTracks().forEach((t) => t.stop()); nav('/scan'); }}>Stop</button>
          <span className="cs-pill">Phone {height.toFixed(2)} m up</span>
        </div>
        <div className="cs-step"><strong>{flash || step}</strong></div>
        <Reticle ok={!!aim?.ok} door={doorsMode} />
        <div className={`cs-dist${aim?.ok ? '' : ' bad'}`} data-testid="corner-distance">{aim ? (aim.ok ? fmt(aim.d) : aim.why) : '…'}</div>
        <div className="cs-mini"><MiniPlan corners={corners} doors={doors} pending={pending} aim={aim?.ok ? aim.p : null} closed={doorsMode} /></div>
      </div>
      <div className="cs-bottom">
        <div className="cs-counts">
          <span>{corners.length} corner{corners.length === 1 ? '' : 's'}</span>·<span>{doors.length} doorway{doors.length === 1 ? '' : 's'}</span>
          {corners.length >= 3 ? <span>· {area(corners).toFixed(1)} m²</span> : null}
        </div>
        <div className="cs-row">
          <button className="btn" onClick={undo} disabled={!corners.length} data-testid="corner-undo">Undo</button>
          <button className={`cs-shutter${doorsMode ? ' door' : ''}`} onClick={shutter} disabled={!aim?.ok} aria-label={doorsMode ? 'Mark a side of the doorway' : 'Mark this corner'} data-testid="corner-shutter">{doorsMode ? 'DOOR' : 'CORNER'}</button>
          {doorsMode
            ? <button className="btn go" onClick={() => setStage('review')} disabled={!doors.length || !!pending} data-testid="corner-done">Done</button>
            : <button className="btn go" onClick={closeRoom} disabled={corners.length < 3} data-testid="corner-close">Room done</button>}
        </div>
      </div>
    </div>
  );
}
