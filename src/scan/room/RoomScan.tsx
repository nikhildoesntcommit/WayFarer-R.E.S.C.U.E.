import { CameraPrivacy } from '../CameraPrivacy';
import { serializeEvidence } from './evidenceFile';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PlanCanvas, type Gfx, type PlanCanvasHandle } from '../../components/PlanCanvas';
import { COLOURS, label, polyPath, rgba, scaleBar } from '../../draw/render';
import { useApp } from '../../store';
import type { WorldPoint } from '../../types';
import { arSupported } from '../arSupport';
import { computeCornerPosition, DEFAULT_PHONE_HEIGHT_M } from '../geometry';
import { buildScannedPlan } from '../planBuilder';
import { useSensors } from '../sensors';
import { EV, Ingest, keyX, keyY, type Evidence } from './evidence';
import { reconstructRoom, type ScanResult } from './reconstruct';
import { practiceRoom, simulateScan } from './simulate';
import { guide, warning, type Guide } from './guide';
import { browserSpeaker } from './speak';
import { maxRecordedFrames, noArHere, noArText, startProblem } from './problems';
import { DEPTH_GRID, startXrCapture, type ScanFrame, type XrCapture } from './xr';
import { APP } from '../../constants';
import { downloadText } from '../../utils/download';
import { scanInfoFromRoom, scanVerdict, thisDevice } from '../scanInfo';
import { encodeRecording, RECORDING_FORMAT } from '../field/recording';
import { readFieldNames, writeFieldNames, fieldFileName } from '../field/names';

export type ScanSource = 'ar' | 'practice' | 'sweep';

/** About 40 minutes of scanning at the capture's frame rate: a recording longer than that is not a room scan. */
const MAX_RECORDED_FRAMES = maxRecordedFrames((typeof navigator !== 'undefined' ? (navigator as unknown as { deviceMemory?: number }).deviceMemory : undefined));
type Stage = 'intro' | 'capture' | 'review';

const SOURCE_NAME: Record<ScanSource, string> = { ar: 'AR room scan', practice: 'Practice scan (simulated room)', sweep: 'Trace from one spot' };

/** The evidence seen from above: open space pale, walls dark, low things in brass, the path walked, the room found so far. */
function drawEvidence(ctx: CanvasRenderingContext2D, w2s: (p: WorldPoint) => { x: number; y: number }, scale: number, ev: Evidence, res: ScanResult | null, pose: { x: number; y: number; heading?: number } | null, target?: WorldPoint): void {
  const f = Math.max(1, EV.freeCellM * scale);
  ctx.fillStyle = rgba(COLOURS.paperEdge, 0.9);
  for (const [k, n] of ev.free) {
    if (n < 2) continue;
    const s = w2s({ x: keyX(k) * EV.freeCellM, y: (keyY(k) + 1) * EV.freeCellM });
    ctx.fillRect(s.x, s.y, f + 0.5, f + 0.5);
  }
  const c = Math.max(1.2, EV.cellM * scale);
  ctx.fillStyle = rgba(COLOURS.brass, 0.75);
  for (const [k, n] of ev.low) {
    if (n < 0.5) continue;
    const s = w2s({ x: keyX(k) * EV.cellM, y: (keyY(k) + 1) * EV.cellM });
    ctx.fillRect(s.x, s.y, c, c);
  }
  ctx.fillStyle = COLOURS.ink;
  for (const [k, cell] of ev.wall) {
    if (cell.n < 0.3) continue;
    const s = w2s({ x: keyX(k) * EV.cellM, y: (keyY(k) + 1) * EV.cellM });
    ctx.fillRect(s.x, s.y, c, c);
  }
  if (ev.path.length > 1) {
    ctx.strokeStyle = rgba(COLOURS.inkFaint, 0.9);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ev.path.forEach((p, i) => { const s = w2s(p); if (i === 0) ctx.moveTo(s.x, s.y); else ctx.lineTo(s.x, s.y); });
    ctx.stroke();
  }
  if (res?.ok) {
    for (const e of res.edges) {
      const a = w2s(e.a);
      const b = w2s(e.b);
      ctx.strokeStyle = e.inferred ? COLOURS.vermillion : COLOURS.olive ?? '#0B7A3B';
      ctx.setLineDash(e.inferred ? [6, 5] : []);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }
  if (target) {
    // where to look next (SCAN-08)
    const t = w2s(target);
    ctx.strokeStyle = COLOURS.vermillion;
    ctx.lineWidth = 2.5;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.arc(t.x, t.y, 14, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (pose) {
    const s = w2s(pose);
    ctx.fillStyle = COLOURS.vermillion;
    ctx.beginPath();
    ctx.arc(s.x, s.y, 5, 0, Math.PI * 2);
    ctx.fill();
    if (pose.heading !== undefined) {
      ctx.strokeStyle = COLOURS.vermillion;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(s.x + Math.cos(pose.heading) * 16, s.y - Math.sin(pose.heading) * 16);
      ctx.stroke();
    }
  }
}

/**
 * Scan a room by showing it to the phone (V4), in three forms that share everything after the sensor:
 *  - AR: walk round the room; depth images (or AR rays) are collected the whole time;
 *  - one spot: any phone, including iPhones; hold the button and run the crosshair along the foot of the walls;
 *  - practice: a simulated room, to learn the screen or to demonstrate it without AR hardware.
 * The plan is then reviewed (which walls were measured, which guessed; doorways; furniture) before it is used.
 */
export function RoomScan({ source }: { source: ScanSource }) {
  const nav = useNavigate();
  const setPlan = useApp((s) => s.setPlan);
  const setSource = useApp((s) => s.setSource);
  const root = useRef<HTMLDivElement>(null);
  const mini = useRef<HTMLCanvasElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const ingest = useRef<Ingest>(new Ingest());
  const capture = useRef<XrCapture | null>(null);
  const sim = useRef<ReturnType<typeof simulateScan> | null>(null);
  const pose = useRef<{ x: number; y: number; heading?: number } | null>(null);
  const tracing = useRef(false);
  const liveRef = useRef<ScanResult | null>(null);
  const review = useRef<PlanCanvasHandle>(null);
  const { orient, motion, requestMotion, live: orientLive } = useSensors();

  const [stage, setStage] = useState<Stage>('intro');
  const [supported, setSupported] = useState<boolean | null>(source === 'ar' ? null : true);
  const [error, setError] = useState('');
  const [live, setLive] = useState<ScanResult | null>(null);
  const [stats, setStats] = useState({ samples: 0, source: '' as string, tracking: true, progress: 0 });
  const [squareUp, setSquareUp] = useState(true);
  const [doorOn, setDoorOn] = useState<boolean[]>([]);
  const [furniture, setFurniture] = useState(true);
  const [heightStr, setHeightStr] = useState(String(DEFAULT_PHONE_HEIGHT_M));
  const [holding, setHolding] = useState(false);
  // SCAN-01: a raw recording of the walk-round scan, for field tests of the scanner
  const frames = useRef<ScanFrame[]>([]);
  const startedAt = useRef('');
  const [record, setRecord] = useState(false);
  const [names, setNames] = useState(readFieldNames);
  const [recStatus, setRecStatus] = useState('');
  // SCAN-08: what to do next, from the last live fit; warnings that cannot wait are checked on every tick
  const advice = useRef<Guide | null>(null);
  const [guidance, setGuidance] = useState<Guide | null>(null);
  // the phone ended the AR session before Finish (the app went to the background, or another app took the camera)
  const [cutShort, setCutShort] = useState(false);
  // the prompts said aloud (on by default in AR, where the eyes are on the room)
  const [speak, setSpeak] = useState(() => { try { const v = localStorage.getItem('wayfarer.scan.speak'); return v === null ? source === 'ar' : v === '1'; } catch { return source === 'ar'; } });
  const voice = useMemo(browserSpeaker, []);
  useEffect(() => {
    if (stage !== 'capture' || !speak || !guidance) return;
    voice.say(guidance.text, guidance.tone !== 'info');
  }, [guidance, speak, stage, voice]);
  useEffect(() => { if (stage !== 'capture' || !speak) voice.stop(); }, [stage, speak, voice]);
  const phoneH = Number(heightStr);
  const heightOk = Number.isFinite(phoneH) && phoneH >= 0.5 && phoneH <= 2.5;

  useEffect(() => setSource('camera'), [setSource]);
  useEffect(() => {
    if (source !== 'ar') return;
    let alive = true;
    void arSupported().then((ok) => alive && setSupported(ok));
    return () => { alive = false; };
  }, [source]);

  const stopAll = useCallback(() => {
    capture.current?.stop();
    capture.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    ingest.current.settleFloor();
  }, []);
  useEffect(() => stopAll, [stopAll]);

  const begin = async () => {
    setError('');
    ingest.current = new Ingest(source === 'sweep' ? 1e9 : 1200);
    liveRef.current = null;
    setLive(null);
    try {
      if (source === 'ar') {
        frames.current = [];
        startedAt.current = new Date().toISOString();
        setRecStatus('');
        const keep = record ? (f: ScanFrame) => { if (frames.current.length < MAX_RECORDED_FRAMES) frames.current.push(f); } : undefined;
        setCutShort(false);
        capture.current = await startXrCapture(root.current!, ingest.current, () => setStage((s) => { if (s === 'capture') { setCutShort(true); return 'review'; } return s; }), keep);
      } else if (source === 'practice') {
        sim.current = simulateScan(practiceRoom(), ingest.current, { seed: 11 });
      } else {
        if (motion !== 'granted' && !(await requestMotion())) throw new Error('Motion sensors are blocked or missing on this device. Use "Type the size" or draw the room instead.');
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot open a camera.');
        const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        stream.current = s;
        // the one-spot trace measures from the floor under the phone: there is no floor to find in the data
        ingest.current.floorY = 0;
        ingest.current.evidence.visit(0, 0);
      }
      setStage('capture');
    } catch (e) {
      stopAll();
      setError(startProblem(e, source === 'ar' ? 'ar' : 'camera'));
    }
  };

  // attach the camera picture once the video element exists
  useEffect(() => {
    if (stage === 'capture' && source === 'sweep' && video.current && stream.current) {
      video.current.srcObject = stream.current;
      void video.current.play().catch(() => undefined);
    }
  }, [stage, source]);

  // ---- the capture loop: feed (practice / one spot), redraw the small plan, refit the room now and then ----
  useEffect(() => {
    if (stage !== 'capture') return;
    let lastFit = 0;
    const id = window.setInterval(() => {
      const ing = ingest.current;
      if (source === 'practice' && sim.current) {
        sim.current.step(6);
        pose.current = sim.current.pose();
      } else if (source === 'sweep') {
        pose.current = { x: 0, y: 0 };
        const o = orient.current;
        if (tracing.current && o.live && heightOk) {
          try {
            const p = computeCornerPosition({ beta: o.beta, headingDeg: o.heading, phoneHeightM: phoneH, videoWidth: 2, videoHeight: 2, tapX: 1, tapY: 1 });
            // the crosshair is on the line where the wall meets the floor: that point is wall evidence
            ing.evidence.add(0, 0, p.x, p.y, 'wall', 1);
          } catch { /* aimed at or above the horizon: nothing to file */ }
        }
      } else {
        const xp = capture.current?.status().pose;
        const last = ing.evidence.path[ing.evidence.path.length - 1];
        pose.current = xp ?? last ?? null;
      }
      const now = performance.now();
      if (now - lastFit > 1400 && ing.evidence.wall.size > 30) {
        lastFit = now;
        liveRef.current = reconstructRoom(ing.evidence, { squareUp: true, outlineOnly: true });
        setLive(liveRef.current);
        advice.current = guide({ live: liveRef.current, ev: ing.evidence, pose: source === 'sweep' ? null : pose.current, tracking: true });
      }
      const xs = capture.current?.status();
      const urgent = warning({ tracking: xs ? xs.tracking : true, speed: xs?.speed, paused: xs?.paused || document.visibilityState === 'hidden', light: xs?.light }, advice.current?.coverage ?? 0);
      setGuidance(urgent ?? advice.current);
      setStats({ samples: ing.evidence.samples, source: xs ? xs.source : source, tracking: xs ? xs.tracking : true, progress: sim.current ? sim.current.progress() : 0 });
      const c = mini.current;
      const ctx = c?.getContext('2d');
      if (c && ctx) {
        const ev = ing.evidence;
        ctx.clearRect(0, 0, c.width, c.height);
        ctx.fillStyle = 'rgba(244,235,220,0.94)';
        ctx.fillRect(0, 0, c.width, c.height);
        if (ev.samples > 0) {
          const pad = 0.6;
          const x0 = Math.min(ev.minX, pose.current?.x ?? ev.minX) - pad, x1 = Math.max(ev.maxX, pose.current?.x ?? ev.maxX) + pad;
          const y0 = Math.min(ev.minY, pose.current?.y ?? ev.minY) - pad, y1 = Math.max(ev.maxY, pose.current?.y ?? ev.maxY) + pad;
          const scale = Math.min(c.width / (x1 - x0), c.height / (y1 - y0));
          const ox = (c.width - (x1 - x0) * scale) / 2, oy = (c.height - (y1 - y0) * scale) / 2;
          drawEvidence(ctx, (p) => ({ x: ox + (p.x - x0) * scale, y: c.height - oy - (p.y - y0) * scale }), scale, ev, liveRef.current, pose.current, advice.current?.target);
        }
      }
    }, 100);
    return () => window.clearInterval(id);
  }, [stage, source, orient, heightOk, phoneH]);

  const finish = () => {
    stopAll();
    setStage('review');
  };

  const saveRecording = async () => {
    setRecStatus('Packing the recording…');
    try {
      const text = await encodeRecording({ format: RECORDING_FORMAT, version: 1, app: APP.version, method: SOURCE_NAME.ar, device: thisDevice() ?? 'unknown', phone: names.phone || undefined, startedAt: startedAt.current, grid: DEPTH_GRID, frames: frames.current });
      const file = `${fieldFileName(names.room, 'arscan', names.phone, startedAt.current)}.wfscan.json`;
      downloadText(file, text);
      setRecStatus(`Saved ${file} (${(text.length / 1e6).toFixed(1)} MB, ${frames.current.length} frames).`);
    } catch (e) {
      setRecStatus(`The recording could not be saved: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  // ---- review ----
  const result = useMemo(() => (stage === 'review' ? reconstructRoom(ingest.current.evidence, { squareUp }) : null), [stage, squareUp]);
  useEffect(() => {
    if (result?.ok) {
      setDoorOn(result.openings.map(() => true));
      window.setTimeout(() => review.current?.fit(result.polygon), 30);
    }
  }, [result]);

  const sensorNow = source === 'practice' ? 'simulated' : source === 'sweep' ? 'orientation' : stats.source === 'depth' ? 'depth' : 'rays';
  const verdict = useMemo(() => (result?.ok ? scanVerdict(scanInfoFromRoom(result, { method: SOURCE_NAME[source], sensor: sensorNow })) : null), [result, source, sensorNow]);

  const usePlan = () => {
    if (!result?.ok) return;
    setSource('camera');
    const sensor = source === 'practice' ? 'simulated' : source === 'sweep' ? 'orientation' : stats.source === 'depth' ? 'depth' : 'rays';
    setPlan(buildScannedPlan(result, { doors: doorOn, furniture, method: SOURCE_NAME[source], name: source === 'practice' ? 'Practice room (simulated scan)' : 'Scanned room', sensor, samples: stats.samples, evidence: serializeEvidence(ingest.current.evidence) }));
    // a one-spot trace is only as true to scale as the phone height that was typed: it goes through Calibrate first
    nav(source === 'sweep' ? '/calibrate' : '/draw');
  };

  const paintReview = (g: Gfx) => {
    const { ctx } = g;
    ctx.fillStyle = COLOURS.paper;
    ctx.fillRect(0, 0, g.width, g.height);
    drawEvidence(ctx, g.w2s, g.scale, ingest.current.evidence, result, null);
    if (result?.ok) {
      result.edges.forEach((e, i) => {
        const len = Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y);
        label(g, `${len.toFixed(2)} m${e.inferred ? ' ?' : ''}`, { x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 }, { colour: e.inferred ? COLOURS.vermillion : COLOURS.ink, size: 11 });
        void i;
      });
      result.openings.forEach((o, i) => {
        const a = g.w2s(o.a);
        const b = g.w2s(o.b);
        ctx.strokeStyle = doorOn[i] === false ? COLOURS.inkFaint : COLOURS.brass;
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      });
      if (furniture) for (const b of result.obstacles) { polyPath(g, b); ctx.strokeStyle = COLOURS.inkSoft; ctx.lineWidth = 2; ctx.stroke(); }
    }
    scaleBar(g);
  };

  // ---------------------------------------------------------------------------------------------------------------
  if (stage === 'intro') {
    return (
      <div className="screen" ref={root}>
        <header className="topbar">
          <Link to="/scan" className="btn small">← Back</Link>
          <h2>{SOURCE_NAME[source]}</h2>
        </header>
        <main className="page" aria-label={SOURCE_NAME[source]}>
          {source === 'ar' && supported === null ? <p>Checking this phone…</p> : null}
          {source === 'ar' && supported === false ? (
            <div className="panel" role="alert" data-testid="room-unsupported">
              <p className="danger" style={{ margin: 0 }} data-testid="room-unsupported-why">{noArText(noArHere())}</p>
              <p><Link className="btn primary" to="/scan/sweep">Trace from one spot instead</Link>{' '}<Link className="btn" to="/scan/practice">Try the practice scan</Link></p>
            </div>
          ) : null}
          {error ? <p className="danger" role="alert">{error}</p> : null}
          {source !== 'practice' ? <CameraPrivacy /> : null}
          {source === 'ar' && supported ? (
            <ol>
              <li>Press Start and allow the camera. Stand a couple of metres from a wall.</li>
              <li>Hold the phone upright and walk slowly round the room, keeping the camera on the walls. Tilt up and down now and then so it sees the walls <em>above the furniture</em> and the floor.</li>
              <li>The small plan fills in as you go: dark dots are walls, green lines are walls it is sure of, red dashes are guesses. Go back to anything red.</li>
              <li>Look through each doorway for a moment so it is recognised as a door. Then press Finish.</li>
            </ol>
          ) : null}
          {source === 'ar' && supported ? (
            <details className="panel" data-testid="room-record-panel">
              <summary>Field test of the scanner</summary>
              <label className="row"><input type="checkbox" checked={record} onChange={(e) => setRecord(e.target.checked)} data-testid="room-record" /> Keep a raw recording of this scan</label>
              <p className="muted" style={{ margin: '6px 0' }}>For measuring how accurate the scan is (the field protocol in the repository). The recording holds where the phone was and how far away the surfaces were, not the camera picture. It stays on this phone until you save it.</p>
              {record ? (
                <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
                  <label className="field"><span className="label">Room</span><input value={names.room} onChange={(e) => { const n = { ...names, room: e.target.value }; setNames(n); writeFieldNames(n); }} data-testid="room-record-room" /></label>
                  <label className="field"><span className="label">Phone model</span><input value={names.phone} onChange={(e) => { const n = { ...names, phone: e.target.value }; setNames(n); writeFieldNames(n); }} data-testid="room-record-phone" /></label>
                </div>
              ) : null}
            </details>
          ) : null}
          {source === 'practice' ? (
            <p>A simulated phone is carried round a simulated L-shaped classroom (9 × 7 m, one door, a cupboard and two tables). Everything after the sensor is the real thing: the same evidence, the same reconstruction, the same review. Use it to learn the screen, or to show how scanning works where there is no AR phone. <strong>The room and its measurement errors are made up; this says nothing about any real device.</strong></p>
          ) : null}
          {source === 'sweep' ? (
            <>
              <ol>
                <li>Stand in one spot from which you can see where most of the walls meet the floor. Do not move your feet until you finish.</li>
                <li>Type the height of the phone above the floor as you hold it.</li>
                <li>Put the crosshair on the line where a wall meets the floor, hold <em>Trace</em>, and run the crosshair slowly along that line, wall after wall. Let go to skip furniture that hides the line.</li>
                <li>Straight walls are fitted through everything you traced, so corners hidden behind furniture are still found. Press Finish.</li>
              </ol>
              <label className="field" style={{ maxWidth: 260 }}>
                <span className="label">Phone height above the floor (m)</span>
                <input value={heightStr} inputMode="decimal" onChange={(e) => setHeightStr(e.target.value)} aria-invalid={!heightOk} data-testid="sweep-height" />
              </label>
            </>
          ) : null}
          {supported ? <button className="btn primary" disabled={source === 'sweep' && !heightOk} onClick={() => void begin()} data-testid="room-start">Start</button> : null}
        </main>
      </div>
    );
  }

  if (stage === 'capture') {
    const hint = guidance && (live?.ok || guidance.tone === 'warn')
      ? guidance.text
      : live?.problem ?? (source === 'sweep' ? 'Hold Trace and run the crosshair along the foot of the walls.' : 'Point the camera at the walls and walk round the room.');
    const done = guidance?.tone === 'done';
    const coverage = Math.round((live?.ok ? live.quality.measuredShare : 0) * 100);
    return (
      <div className={`screen ${source === 'ar' ? 'ar-root' : 'scan'}`} ref={root} data-testid="room-capture">
        {source === 'sweep' ? (
          <div className="scan-stage">
            <video ref={video} playsInline muted autoPlay className="scan-video" />
            <div className="crosshair" aria-hidden="true"><span /><span /></div>
          </div>
        ) : source === 'practice' ? <div className="scan-stage" /> : null}
        <canvas ref={mini} width={520} height={520} className={`room-mini ${source === 'practice' ? 'big' : ''}`} aria-label="The room as seen so far, from above" data-testid="room-mini" />
        <div className={source === 'ar' ? 'ar-hud' : ''}>
          <div className={source === 'ar' ? 'ar-bar' : 'scan-bottom'}>
            <p className="num" aria-live="polite" data-testid="room-stats" style={{ margin: 0 }}>
              {stats.source === 'depth' ? 'Depth camera · ' : stats.source === 'rays' ? 'AR rays (no depth camera) · ' : source === 'practice' ? `Simulated · ${Math.round(stats.progress * 100)}% walked · ` : ''}
              {stats.samples.toLocaleString('en-IN')} measurements
              {live?.ok ? <> · {live.polygon.length} corners · {live.quality.areaM2.toFixed(1)} m² · {Math.round(live.quality.measuredShare * 100)}% of the outline measured</> : null}
            </p>
            <div className="coverage" data-testid="room-coverage" role="progressbar" aria-label="Share of the room's outline measured" aria-valuemin={0} aria-valuemax={100} aria-valuenow={coverage}>
              <span style={{ width: `${coverage}%` }} className={done ? 'done' : ''} />
            </div>
            <p className={`scan-help${guidance?.tone === 'warn' ? ' warn-text' : ''}`} style={{ margin: 0 }} aria-live="polite" data-testid="room-hint">{hint}</p>
            {source === 'sweep' && !orientLive ? <p className="warn-text" style={{ margin: 0 }}>Waiting for the motion sensors…</p> : null}
            <div className="scan-actions">
              {source === 'sweep' ? (
                <button
                  className={`btn primary${holding ? ' active' : ''}`}
                  data-testid="sweep-trace"
                  onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); tracing.current = true; setHolding(true); }}
                  onPointerUp={() => { tracing.current = false; setHolding(false); }}
                  onPointerCancel={() => { tracing.current = false; setHolding(false); }}
                >
                  {holding ? 'Tracing…' : 'Hold to trace'}
                </button>
              ) : null}
              <label className="row" style={{ gap: 4 }}><input type="checkbox" checked={speak} onChange={(e) => { setSpeak(e.target.checked); try { localStorage.setItem('wayfarer.scan.speak', e.target.checked ? '1' : '0'); } catch { /* private mode */ } }} data-testid="room-speak" /> Speak</label>
              <button className="btn small" onClick={() => { stopAll(); setStage('intro'); }}>Cancel</button>
              <button className={`btn primary${done ? ' ready' : ''}`} onClick={finish} data-testid="room-finish">{done ? 'Finish ✓' : 'Finish'}</button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // review
  return (
    <div className="screen" ref={root}>
      <header className="topbar">
        <button className="btn small" onClick={() => setStage('intro')}>← Scan again</button>
        <h2>Check the scan</h2>
        <button className="btn primary" disabled={!result?.ok} onClick={usePlan} data-testid="room-use">Use this plan</button>
      </header>
      <div className="editor">
        <div className="editor-col">
          <PlanCanvas ref={review} paint={paintReview} initialFit={result?.ok ? result.polygon : []} cursor="default" ariaLabel="Scanned room, from above" />
          {cutShort ? <p className="warn-text" role="status" style={{ margin: '6px 12px' }} data-testid="room-cut-short">The phone stopped the AR session before you pressed Finish (the app went to the background, the screen locked, or another app took the camera). What was measured up to then is below.</p> : null}
          <div className="validation" data-testid="room-review" aria-live="polite">
            {result?.ok ? (
              <>
                {verdict ? <span className={`row ${verdict.trust === 'good' ? '' : 'warn-text'}`} style={{ flexBasis: '100%' }} data-testid="room-verdict"><strong>{verdict.text}</strong></span> : null}
                <span className="row"><span className="ok">✓</span> {result.polygon.length} corners · {result.quality.areaM2.toFixed(1)} m²</span>
                <span className="row">
                  <span className={result.quality.measuredShare > 0.8 ? 'ok' : 'warn-text'}>{result.quality.measuredShare > 0.8 ? '✓' : '!'}</span> {Math.round(result.quality.measuredShare * 100)}% of the outline measured
                </span>
                {Number.isFinite(result.quality.rmsM) ? <span className="row" title="How far, on average, the wall measurements lie from the straight walls drawn through them. It is the spread of the data, not the error of the plan.">scatter of the wall points {(result.quality.rmsM * 100).toFixed(1)} cm</span> : null}
                <label className="row"><input type="checkbox" checked={squareUp} onChange={(e) => setSquareUp(e.target.checked)} data-testid="room-square" /> Square up corners</label>
                {result.obstacles.length > 0 ? (
                  <label className="row"><input type="checkbox" checked={furniture} onChange={(e) => setFurniture(e.target.checked)} data-testid="room-furniture" /> Keep {result.obstacles.length} piece{result.obstacles.length === 1 ? '' : 's'} of furniture</label>
                ) : null}
                {result.openings.map((o, i) => (
                  <label className="row" key={i}>
                    <input type="checkbox" checked={doorOn[i] !== false} onChange={(e) => setDoorOn((d) => result.openings.map((_, k) => (k === i ? e.target.checked : d[k] !== false)))} data-testid={`room-door-${i}`} /> Doorway {i + 1}: {o.widthM.toFixed(2)} m
                  </label>
                ))}
                {frames.current.length > 0 ? (
                  <span className="row" style={{ flexBasis: '100%' }}>
                    <button className="btn small" onClick={() => void saveRecording()} data-testid="room-save-recording">Save the raw recording</button>
                    <span className="muted" aria-live="polite" data-testid="room-recording-status">{recStatus || `${frames.current.length} frames recorded`}</span>
                  </span>
                ) : null}
                <span className="muted" style={{ flexBasis: '100%' }}>
                  Green walls are backed by measurements; red dashed walls (marked “?”) were not seen and are guesses. Lengths are in metres. You can correct everything on the next screen{source === 'sweep' ? ', after fixing the scale with one tape measurement' : ''}.
                  {source === 'practice' ? ' This room and its errors are simulated.' : ' How accurate a real phone is has not been measured: check one wall with a tape.'}
                </span>
              </>
            ) : (
              <span className="danger" role="alert">{result?.problem ?? 'Nothing was captured.'}</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
