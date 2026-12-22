/** What surrounds the canvas: the validation bar, and the numbers of the one selected object (EDIT-12). */
import { useEffect, useState } from 'react';
import type { Estimate } from '../ai/surrogate';
import { addObstacles, movePoly, moveVertex, setWallLength, splitWall } from '../draw/model';
import { boxOf, kindOf, rotate, transformSelection, translate } from '../draw/selection';
import { rebuildPlan, uid } from '../draw/tools';
import type { Validation } from '../marking/validation';
import type { Plan, WallKind, WallSegment } from '../types';
import { bendWall, curveOf, rebendCurve } from '../draw/junctions';
import { setDoorSpan, setWindowSpan, spanOf } from '../draw/openings';
import { roomInfoAt, setRoomInfo } from '../draw/rooms';
import { OCCUPANCY_PRESETS } from '../draw/model';
import { isRoomId, roomPoint } from './rooms';
import { thicknessOf } from '../draw/walls';
import { evalExpr } from '../utils/expr';
import type { EditorMode } from './types';

/** The typical time with its range, all in one unit. */
export function estimateText(e: Estimate): string {
  const min = e.p50High >= 120;
  const t = (s: number) => (min ? (s / 60).toFixed(1) : String(Math.round(s)));
  return `usually empty after about ${t(e.p50)} ${min ? 'min' : 's'} (between ${t(e.p50Low)} and ${t(e.p50High)})`;
}

export function ValidationBar({ shown, nextOk, quick, mode, blank }: { shown: Validation; nextOk: boolean; quick: Estimate | null; mode: EditorMode; /** nothing is drawn yet, so nothing can be wrong yet */ blank?: boolean }) {
  if (blank) return <div className="validation" data-testid="validation"><span className="muted">Draw the outer walls first. This line then says what is still missing.</span></div>;
  const firstProblem = shown.checks.find((c) => !c.ok)?.detail;
  return (
    <div className="validation" data-testid="validation" aria-live="polite">
      {/* on a phone the list is one line until something is wrong */}
      {shown.checks.every((c) => c.ok) ? <span className="row all-ok"><span className="ok">✓</span>&nbsp;Ready to run</span> : null}
      {shown.checks.map((c) => (
        <span className={`row${c.ok ? ' is-ok' : ''}`} key={c.id} title={c.detail}>
          <span className={c.ok ? 'ok' : c.blocking ? 'danger' : 'warn-text'}>{c.ok ? '✓' : c.blocking ? '✗' : '!'}</span> {c.label}
        </span>
      ))}
      {nextOk && quick ? (
        <span className="muted" data-testid="quick-estimate" title="An estimate. Run the simulation for the full answer.">
          {quick.outOfRange.length > 0 ? 'No quick estimate: this building is unlike those it was made from. Run the simulation.' : `Quick estimate: ${estimateText(quick)}`}
        </span>
      ) : null}
      {!nextOk ? <span className="muted">{shown.checks.find((c) => c.blocking && !c.ok)?.detail}</span> : firstProblem ? <span className="warn-text">{firstProblem}</span> : null}
      {mode === 'mark' && shown.warnings.length > 0 ? (
        <ul className="warnings" data-testid="warnings" style={{ flexBasis: '100%', margin: '2px 0 0', paddingLeft: 18 }}>
          {shown.warnings.map((w) => <li key={w.id} className={w.level === 'severe' ? 'danger' : 'warn-text'}>{w.text}</li>)}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * A number the user can type, as a plain value or an expression (`3.6+0.9`, `450 cm`). It is applied on Enter or when
 * the field is left, and goes back to the object's value if what was typed is not a number in range.
 */
export function NumberField({ label, value, unit, digits = 2, min = -1e6, max = 1e6, onSet, testId }: {
  label: string; value: number; unit?: string; digits?: number; min?: number; max?: number; onSet: (v: number) => void; testId?: string;
}) {
  const shown = value.toFixed(digits);
  const [text, setText] = useState(shown);
  useEffect(() => { setText(shown); }, [shown]);
  const commit = () => {
    const v = evalExpr(text, unit === 'm' ? 'm' : 'none');
    if (Number.isFinite(v) && v >= min && v <= max && v.toFixed(digits) !== shown) onSet(v);
    else setText(shown);
  };
  return (
    <label className="muted num-field">
      {label}
      <input value={text} inputMode="decimal" style={{ width: '5.5em' }} aria-label={`${label}${unit ? ` (${unit})` : ''}`} data-testid={testId}
        onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setText(shown); }} />
      {unit ? <span className="unit">{unit}</span> : null}
    </label>
  );
}

type Edit = (fn: (p: Plan) => Plan, label: string, key?: string) => void;

const KINDS: { k: WallKind; t: string }[] = [
  { k: 'solid', t: 'Solid wall' }, { k: 'barrier', t: 'Half-height barrier' }, { k: 'glazed', t: 'Glazed' },
  { k: 'partition', t: 'Movable partition' }, { k: 'fence', t: 'Fence' },
];

/**
 * The numbers of a selected wall: length, angle and where it starts (or, for a piece of a curved wall, the curve's
 * radius), its thickness and kind (EDIT-11); bend, straighten, split and delete.
 */
function WallNumbers({ plan, id, edit, remove }: { plan: Plan; id: string; edit: Edit; remove: () => void }) {
  const wall = (plan.wallSegments ?? []).find((s) => s.id === id)!;
  const len = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
  const ang = (((Math.atan2(wall.b.y - wall.a.y, wall.b.x - wall.a.x) * 180) / Math.PI) + 360) % 360;
  const curve = wall.curve ? curveOf(plan, id) : null;
  const setAngle = (deg: number) => {
    const r = (deg * Math.PI) / 180;
    edit((p) => rebuildPlan(moveVertex(p, wall.b, { x: wall.a.x + len * Math.cos(r), y: wall.a.y + len * Math.sin(r) })), 'Turn wall', `angle:${id}`);
  };
  // every piece of a curved wall changes together
  const ids = curve ? curve.ids : [id];
  const setProps = (props: Partial<WallSegment>, label: string) =>
    edit((p) => rebuildPlan({ ...p, wallSegments: (p.wallSegments ?? []).map((s) => (ids.includes(s.id) ? { ...s, ...props } : s)) }), label, `${label}:${id}`);
  const hasDoors = plan.doors.some((d) => d.wallId === id);
  return (
    <span className="seg" data-testid="wall-inspector">
      {curve ? <>
        <NumberField label="Radius" unit="m" value={curve.radiusM} min={0.2} max={10000} testId="wall-radius" onSet={(R) => {
          const c = Math.hypot(curve.b.x - curve.a.x, curve.b.y - curve.a.y);
          if (R < c / 2) return;
          const sag = Math.sign(curve.sagittaM || 1) * (R - Math.sqrt(R * R - (c * c) / 4));
          edit((p) => rebuildPlan(rebendCurve(p, id, sag, () => uid('wall'))), 'Change curve');
        }} />
        <button className="btn small" data-testid="wall-straighten" onClick={() => edit((p) => rebuildPlan(rebendCurve(p, id, 0, () => uid('wall'))), 'Straighten wall')}>Straighten</button>
      </> : <>
        <NumberField label="Length" unit="m" value={len} min={0.1} max={1000} testId="wall-length" onSet={(v) => edit((p) => rebuildPlan(setWallLength(p, id, v)), 'Set wall length', `length:${id}`)} />
        <NumberField label="Angle" unit="°" value={ang} digits={1} min={-360} max={720} testId="wall-angle" onSet={setAngle} />
        <NumberField label="Start x" unit="m" value={wall.a.x} testId="wall-x" onSet={(v) => edit((p) => rebuildPlan(moveVertex(p, wall.a, { x: v, y: wall.a.y })), 'Move corner')} />
        <NumberField label="y" unit="m" value={wall.a.y} testId="wall-y" onSet={(v) => edit((p) => rebuildPlan(moveVertex(p, wall.a, { x: wall.a.x, y: v })), 'Move corner')} />
        {hasDoors ? null : <NumberField label="Bend by" unit="m" value={0} testId="wall-bend" min={-len / 2} max={len / 2} onSet={(v) => edit((p) => rebuildPlan(bendWall(p, id, v, () => uid('wall'))), 'Bend wall')} />}
      </>}
      <NumberField label="Thickness" unit="m" value={thicknessOf(wall)} min={0.02} max={2} testId="wall-thickness" onSet={(v) => setProps({ thicknessM: v }, 'Wall thickness')} />
      <select aria-label="Kind of wall" value={wall.kind ?? 'solid'} data-testid="wall-kind" onChange={(e) => setProps({ kind: e.target.value === 'solid' ? undefined : (e.target.value as WallKind) }, 'Kind of wall')}>
        {KINDS.map((k) => <option key={k.k} value={k.k}>{k.t}</option>)}
      </select>
      {curve ? null : <button className="btn small" onClick={() => edit((p) => rebuildPlan(splitWall(p, id, { x: (wall.a.x + wall.b.x) / 2, y: (wall.a.y + wall.b.y) / 2 }, uid('wall'))), 'Split wall')}>Split in two</button>}
      <button className="btn small danger" onClick={remove}>Delete wall</button>
    </span>
  );
}

/** Position, size and turn of a selected piece of furniture, slow floor, area, hazard zone or assembly area. */
function ShapeNumbers({ plan, id, edit, remove }: { plan: Plan; id: string; edit: Edit; remove: () => void }) {
  const b = boxOf(plan, [id]);
  const kind = kindOf(plan, id);
  if (!b || !kind || kind === 'door') return null;
  const w = b.maxX - b.minX;
  const d = b.maxY - b.minY;
  const resize = (sx: number, sy: number) =>
    edit((p) => rebuildPlan(transformSelection(p, [id], (q) => ({ x: b.minX + (q.x - b.minX) * sx, y: b.minY + (q.y - b.minY) * sy }))), 'Resize', `resize:${id}`);
  const k = id.startsWith('obstacle-') ? Number(id.slice(9)) : -1;
  return (
    <span className="seg" data-testid="shape-inspector">
      <NumberField label="x" unit="m" value={b.minX} testId="shape-x" onSet={(v) => edit((p) => rebuildPlan(translate(p, [id], v - b.minX, 0)), 'Move', `move:${id}`)} />
      <NumberField label="y" unit="m" value={b.minY} testId="shape-y" onSet={(v) => edit((p) => rebuildPlan(translate(p, [id], 0, v - b.minY)), 'Move', `move:${id}`)} />
      {kind !== 'hotspot' ? <>
        <NumberField label="Width" unit="m" value={w} min={0.05} max={1000} testId="shape-w" onSet={(v) => resize(v / Math.max(1e-9, w), 1)} />
        <NumberField label="Depth" unit="m" value={d} min={0.05} max={1000} testId="shape-d" onSet={(v) => resize(1, v / Math.max(1e-9, d))} />
        <NumberField label="Turn by" unit="°" value={0} digits={0} min={-360} max={360} testId="shape-turn" onSet={(v) => edit((p) => rebuildPlan(rotate(p, [id], v)), `Turn ${Math.round(v)}°`)} />
      </> : null}
      {k >= 0 ? <button className="btn small own-action" onClick={() => edit((p) => addObstacles(p, [movePoly(p.obstaclesWorld[k]!, 0.5, -0.5)], p.obstacleLabels?.[k] ?? '', () => uid('obstacle')), 'Duplicate furniture')}>Duplicate</button> : null}
      <button className="btn small danger own-action" onClick={remove}>Delete</button>
    </span>
  );
}

/** EDIT-14: where a door or window starts along its wall, and its width (and a window's sill). */
function OpeningNumbers({ plan, id, edit, remove }: { plan: Plan; id: string; edit: Edit; remove: () => void }) {
  const door = plan.doors.find((d) => d.id === id);
  const win = (plan.windows ?? []).find((x) => x.id === id);
  const o = door ?? win;
  const sp = o ? spanOf(plan, o) : null;
  if (!o || !sp) return null;
  const set = (offset: number, width: number) => edit((p) => rebuildPlan(door ? setDoorSpan(p, id, offset, width) : setWindowSpan(p, id, offset, width)), door ? 'Move door' : 'Move window', `span:${id}`);
  return (
    <span className="seg" data-testid="opening-inspector">
      <NumberField label="From the wall's start" unit="m" value={sp.offsetM} min={0} max={sp.wallM} testId="opening-offset" onSet={(v) => set(v, sp.widthM)} />
      <NumberField label="Width" unit="m" value={sp.widthM} min={door ? 0.3 : 0.1} max={sp.wallM} testId="opening-width" onSet={(v) => set(Math.min(sp.offsetM, sp.wallM - v), v)} />
      {win ? <NumberField label="Sill" unit="m" value={win.sillM ?? 0.9} min={0} max={5} testId="window-sill"
        onSet={(v) => edit((p) => ({ ...p, windows: (p.windows ?? []).map((x) => (x.id === id ? { ...x, sillM: v } : x)) }), 'Window sill', `sill:${id}`)} /> : null}
      {win ? <button className="btn small danger" onClick={remove}>Delete window</button> : null}
    </span>
  );
}

/** A text field applied on Enter or when left. */
function TextField({ label, value, onSet, testId }: { label: string; value: string; onSet: (v: string) => void; testId?: string }) {
  const [text, setText] = useState(value);
  useEffect(() => { setText(value); }, [value]);
  const commit = () => { const v = text.trim(); if (v && v !== value) onSet(v); else setText(value); };
  return (
    <label className="muted num-field">{label}
      <input value={text} maxLength={80} style={{ width: '10em' }} aria-label={label} data-testid={testId} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setText(value); }} />
    </label>
  );
}

/** EDIT-15: the room under the pointer: its name, use and height, with its floor area and perimeter. */
function RoomNumbers({ plan, id, edit }: { plan: Plan; id: string; edit: Edit }) {
  const p = roomPoint(id);
  const r = roomInfoAt(plan, p);
  if (!r) return null;
  const set = (patch: Parameters<typeof setRoomInfo>[2], label: string) => edit((q) => setRoomInfo(q, p, patch), label, `${label}:${id}`);
  return (
    <span className="seg" data-testid="room-inspector">
      <TextField label="Room" value={r.info?.label ?? ''} testId="room-name" onSet={(v) => set({ label: v }, 'Name room')} />
      <select aria-label="Use of the room" value={r.info?.use ?? ''} data-testid="room-use" onChange={(e) => set({ use: e.target.value || undefined, ...(r.info ? {} : { label: OCCUPANCY_PRESETS.find((o) => o.id === e.target.value)?.label ?? 'Room' }) }, 'Use of room')}>
        <option value="">Use…</option>
        {OCCUPANCY_PRESETS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        <option value="other">Other</option>
      </select>
      <NumberField label="Height" unit="m" value={r.info?.heightM ?? 3} min={1} max={100} testId="room-height" onSet={(v) => set({ heightM: v }, 'Room height')} />
      <span className="muted" data-testid="room-size">{r.areaM2.toFixed(1)} m², perimeter {r.perimeterM.toFixed(1)} m</span>
    </span>
  );
}

/** EDIT-12: every geometric property of the one selected object, as a number that can be typed. */
export function SelectionBar({ plan, selectedId, edit, remove }: { plan: Plan; selectedId: string | null; mode: EditorMode; edit: Edit; remove: () => void }) {
  if (!selectedId) return null;
  if (isRoomId(selectedId)) return <RoomNumbers plan={plan} id={selectedId} edit={edit} />;
  const note = (plan.annotations ?? []).find((n) => n.id === selectedId);
  if (note) {
    return (
      <span className="seg" data-testid="note-inspector">
        <TextField label={note.kind === 'dimension' ? 'Text (empty: the length)' : 'Text'} value={note.text ?? ''} testId="note-edit"
          onSet={(v) => edit((p) => ({ ...p, annotations: (p.annotations ?? []).map((n) => (n.id === note.id ? { ...n, text: v } : n)) }), 'Change note', `note:${note.id}`)} />
        <button className="btn small danger" onClick={remove}>Delete note</button>
      </span>
    );
  }
  if (plan.doors.some((d) => d.id === selectedId) || (plan.windows ?? []).some((x) => x.id === selectedId)) return <OpeningNumbers plan={plan} id={selectedId} edit={edit} remove={remove} />;
  if ((plan.wallSegments ?? []).some((s) => s.id === selectedId)) return <WallNumbers plan={plan} id={selectedId} edit={edit} remove={remove} />;
  return <ShapeNumbers plan={plan} id={selectedId} edit={edit} remove={remove} />;
}
