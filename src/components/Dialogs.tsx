import { useState } from 'react';
import { ASSEMBLY, DOOR } from '../constants';
import { DOOR_WIDTH_CHOICES_M } from '../draw/tools';
import { OCCUPANCY_PRESETS } from '../draw/model';
import { RESPONSE_PRESETS, SPEED_ZONES, type ResponsePreset, type SpeedZoneKind } from '../constants';
import type { CapacityBasis, Door, DoorType, GroupMix } from '../types';
import { CAPACITY_BASES, DOOR_TYPES, doorCapacityOf } from '../engine/doors';
import { Modal } from './Modal';
import { evalExpr } from '../utils/expr';

export type DoorProps = Pick<Door, 'doorType' | 'leaves' | 'swing' | 'lockedFromS' | 'selfClosing' | 'capacityBasis' | 'capacityPps' | 'capacitySource'>;

export function DoorDialog({
  initialWidth = 1.0,
  initial = {},
  title = 'Door',
  hint,
  onOk,
  onCancel,
  onDelete,
}: {
  initialWidth?: number;
  initial?: DoorProps;
  title?: string;
  hint?: string;
  onOk: (widthM: number, props: DoorProps) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [width, setWidth] = useState(String(initialWidth));
  const [type, setType] = useState<DoorType>(initial.doorType ?? 'opening');
  const [leaves, setLeaves] = useState<1 | 2>(initial.leaves ?? (initial.doorType === 'double' ? 2 : 1));
  const [swing, setSwing] = useState<'left' | 'right' | 'none'>(initial.swing ?? 'none');
  const [locked, setLocked] = useState(initial.lockedFromS !== undefined ? String(initial.lockedFromS) : '');
  const [selfClosing, setSelfClosing] = useState(!!initial.selfClosing);
  const [basis, setBasis] = useState<CapacityBasis>(initial.capacityBasis ?? 'sfpe');
  const [pps, setPps] = useState(initial.capacityPps !== undefined ? String(initial.capacityPps) : '');
  const [source, setSource] = useState(initial.capacitySource ?? '');
  const w = evalExpr(width);
  const lockN = locked.trim() === '' ? undefined : evalExpr(locked, 'none');
  const ppsN = pps.trim() === '' ? undefined : evalExpr(pps, 'none');
  const needsValue = basis === 'measured' || basis === 'code';
  const valid = Number.isFinite(w) && w >= DOOR.minUsableWidthM && w <= 10
    && (lockN === undefined || (Number.isFinite(lockN) && lockN >= 0 && lockN <= 86_400))
    && (!needsValue || (ppsN !== undefined && Number.isFinite(ppsN) && ppsN > 0 && ppsN <= 100));
  const props: DoorProps = {
    ...(type !== 'opening' ? { doorType: type } : {}), ...(type !== 'opening' ? { leaves } : {}), ...(swing !== 'none' ? { swing } : {}),
    ...(lockN !== undefined ? { lockedFromS: lockN } : {}), ...(selfClosing ? { selfClosing } : {}),
    ...(basis !== 'sfpe' ? { capacityBasis: basis } : {}), ...(needsValue && ppsN !== undefined ? { capacityPps: ppsN } : {}),
    ...(needsValue && source.trim() ? { capacitySource: source.trim().slice(0, 120) } : {}),
  };
  let cap: ReturnType<typeof doorCapacityOf> | null = null;
  try { cap = valid || Number.isFinite(w) ? doorCapacityOf({ id: 'preview', widthM: w, ...props }) : null; } catch { cap = null; }
  return (
    <Modal title={title} onClose={onCancel}>
      <div className="field">
        <label className="label" htmlFor="door-width">Clear width (m)</label>
        <input id="door-width" list="door-widths" inputMode="decimal" value={width} onChange={(e) => setWidth(e.target.value)} aria-invalid={!(Number.isFinite(w) && w >= DOOR.minUsableWidthM && w <= 10)} />
        <datalist id="door-widths">
          {DOOR_WIDTH_CHOICES_M.map((v) => <option key={v} value={v} />)}
        </datalist>
        {!(Number.isFinite(w) && w >= DOOR.minUsableWidthM && w <= 10) ? <span className="danger">Enter a width between {DOOR.minUsableWidthM} and 10 m.</span> : null}
      </div>
      <details className="field door-more" open={type !== 'opening' || basis !== 'sfpe' || lockN !== undefined}>
        <summary>Kind of door, lock and capacity</summary>
        <div className="field">
          <label className="label" htmlFor="door-type">Kind</label>
          <select id="door-type" value={type} onChange={(e) => { const t = e.target.value as DoorType; setType(t); if (t === 'double') setLeaves(2); }} data-testid="door-type">
            {(Object.keys(DOOR_TYPES) as DoorType[]).map((k) => <option key={k} value={k}>{DOOR_TYPES[k].label}</option>)}
          </select>
        </div>
        {type !== 'opening' ? (
          <div className="field row-fields">
            <label>Leaves <select value={leaves} onChange={(e) => setLeaves(Number(e.target.value) as 1 | 2)}><option value={1}>1</option><option value={2}>2</option></select></label>
            <label>Swings to the <select value={swing} onChange={(e) => setSwing(e.target.value as 'left' | 'right' | 'none')}><option value="none">not shown</option><option value="left">left</option><option value="right">right</option></select></label>
            <label><input type="checkbox" checked={selfClosing} onChange={(e) => setSelfClosing(e.target.checked)} /> Self-closing</label>
          </div>
        ) : null}
        <div className="field">
          <label className="label" htmlFor="door-locked">Locked or shut from (seconds after the start)</label>
          <input id="door-locked" inputMode="numeric" placeholder="never" value={locked} onChange={(e) => setLocked(e.target.value)} data-testid="door-locked" />
          <span className="muted">Nobody passes the door from that moment; people inside reroute if they can.</span>
        </div>
        <div className="field">
          <label className="label" htmlFor="door-basis">Capacity from</label>
          <select id="door-basis" value={basis} onChange={(e) => setBasis(e.target.value as CapacityBasis)} data-testid="door-basis">
            {(Object.keys(CAPACITY_BASES) as CapacityBasis[]).map((k) => <option key={k} value={k}>{CAPACITY_BASES[k]}</option>)}
          </select>
          {needsValue ? (
            <div className="row-fields">
              <label>People per second <input inputMode="decimal" value={pps} onChange={(e) => setPps(e.target.value)} style={{ width: '6em' }} data-testid="door-pps" /></label>
              <label>Source <input value={source} onChange={(e) => setSource(e.target.value)} placeholder={basis === 'code' ? 'clause and edition' : 'drill and date'} /></label>
            </div>
          ) : null}
        </div>
      </details>
      {cap ? (
        <p className={`door-capacity ${cap.assumed ? 'warn-text' : ''}`} data-testid="door-capacity">
          Capacity: <strong>{cap.pps >= 1e6 ? 'not limited' : `${cap.pps.toFixed(2)} people per second`}</strong>. {cap.source}
        </p>
      ) : null}
      <p className="muted">{hint ?? 'A door in the outer wall is a final exit; a door between rooms is just a passage. The app works this out from where you put it.'}</p>
      <div className="actions">
        {onDelete ? <button className="btn danger" onClick={onDelete}>Delete</button> : null}
        <button className="btn" onClick={onCancel}>Cancel</button>
        <button className="btn primary" disabled={!valid} onClick={() => onOk(w, props)}>OK</button>
      </div>
    </Modal>
  );
}

export const DEFAULT_MIX: GroupMix = { adult: 0.8, child: 0.1, elderly: 0.08, wheelchair: 0.02 };

export interface PeopleValues {
  label: string;
  people: number;
  mix: GroupMix;
  radiusM: number;
}

/** One dialog for both kinds of people source: an area (spread evenly over floor) and a hotspot (bunched at a point). */
export function PeopleDialog({
  kind,
  title,
  initialLabel = '',
  initialPeople = 30,
  initialMix = DEFAULT_MIX,
  initialRadius = 2,
  areaM2,
  onOk,
  onCancel,
  onDelete,
}: {
  /** floor area of the area being filled: enables the "how many fit" suggestions */
  areaM2?: number;
  kind: 'area' | 'hotspot';
  title?: string;
  initialLabel?: string;
  initialPeople?: number;
  initialMix?: GroupMix;
  initialRadius?: number;
  onOk: (v: PeopleValues) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [label, setLabel] = useState(initialLabel);
  const [people, setPeople] = useState(String(initialPeople));
  const [radius, setRadius] = useState(String(initialRadius));
  const pct = (v: number) => String(Math.round(v * 100));
  const [adult, setAdult] = useState(pct(initialMix.adult));
  const [child, setChild] = useState(pct(initialMix.child));
  const [elderly, setElderly] = useState(pct(initialMix.elderly));
  const [wheelchair, setWheelchair] = useState(pct(initialMix.wheelchair));
  const n = evalExpr(people, 'none');
  const r = evalExpr(radius);
  const mix = [adult, child, elderly, wheelchair].map((v) => Math.max(0, Number(v) || 0));
  const sum = mix.reduce((a, b) => a + b, 0);
  const validPeople = Number.isInteger(n) && n >= 0 && n <= 5000;
  const validRadius = kind === 'area' || (Number.isFinite(r) && r >= 0.5 && r <= 15);
  const validMix = sum > 0;
  const row = (id: string, text: string, v: string, set: (s: string) => void) => (
    <div className="field" style={{ flex: 1, minWidth: 90 }} key={id}>
      <label className="label" htmlFor={id}>{text} %</label>
      <input id={id} inputMode="numeric" value={v} onChange={(e) => set(e.target.value)} />
    </div>
  );
  return (
    <Modal title={title ?? (kind === 'area' ? 'People area' : 'Hotspot')} onClose={onCancel}>
      <p className="muted">
        {kind === 'area'
          ? 'People are spread evenly over this floor space when the alarm sounds. It does not need walls around it.'
          : 'A single place where extra people gather, such as a food stall. They bunch around the point and are added to anyone already standing there.'}
      </p>
      <div className="field">
        <label className="label" htmlFor="zone-label">Name</label>
        <input id="zone-label" value={label} placeholder={kind === 'area' ? 'e.g. Playground' : 'e.g. Food stall'} onChange={(e) => setLabel(e.target.value)} />
      </div>
      <div className="field">
        <label className="label" htmlFor="zone-people">People {kind === 'area' ? 'in this area' : 'gathered here'}</label>
        <input id="zone-people" inputMode="numeric" value={people} onChange={(e) => setPeople(e.target.value)} aria-invalid={!validPeople} />
        {!validPeople ? <span className="danger">Whole number from 0 to 5000.</span> : null}
        {kind === 'area' && areaM2 && areaM2 > 0 ? (
          <div style={{ marginTop: 6 }} data-testid="occupancy-presets">
            <span className="muted">This area is {areaM2.toFixed(0)} m²{validPeople && n > 0 ? <> ({(n / areaM2).toFixed(2)} people per m²)</> : null}. Fill it as a:</span>
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 4 }}>
              {OCCUPANCY_PRESETS.map((o) => (
                <button key={o.id} type="button" className="btn small" title={`${o.m2PerPerson} m² per person (rule of thumb; your building code has the figure that applies)`} onClick={() => setPeople(String(Math.min(5000, Math.max(1, Math.round(areaM2 / o.m2PerPerson)))))}>
                  {o.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
      {kind === 'hotspot' ? (
        <div className="field">
          <label className="label" htmlFor="hotspot-radius">Spread (m): how far from the point they stand</label>
          <input id="hotspot-radius" inputMode="decimal" value={radius} onChange={(e) => setRadius(e.target.value)} aria-invalid={!validRadius} />
          {!validRadius ? <span className="danger">0.5 to 15 m.</span> : null}
        </div>
      ) : null}
      <span className="label">Group mix (shares are normalised)</span>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
        {row('mix-adult', 'Adult', adult, setAdult)}
        {row('mix-child', 'Child', child, setChild)}
        {row('mix-elderly', 'Elderly', elderly, setElderly)}
        {row('mix-wheelchair', 'Wheelchair', wheelchair, setWheelchair)}
      </div>
      {!validMix ? <span className="danger">At least one share must be above zero.</span> : null}
      <div className="actions">
        {onDelete ? <button className="btn danger" onClick={onDelete}>Delete</button> : null}
        <button className="btn" onClick={onCancel}>Cancel</button>
        <button
          className="btn primary"
          disabled={!validPeople || !validMix || !validRadius}
          onClick={() =>
            onOk({
              label: label.trim(),
              people: n,
              radiusM: kind === 'hotspot' ? r : 0,
              mix: { adult: mix[0]! / sum, child: mix[1]! / sum, elderly: mix[2]! / sum, wheelchair: mix[3]! / sum },
            })
          }
        >
          OK
        </button>
      </div>
    </Modal>
  );
}

export function TimeDialog({
  title,
  help,
  initial = 30,
  onOk,
  onCancel,
  onDelete,
}: {
  title: string;
  help?: string;
  initial?: number;
  onOk: (activeAtSeconds: number) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [t, setT] = useState(String(initial));
  const v = evalExpr(t, 'none');
  const valid = Number.isFinite(v) && v >= 0 && v <= 1200;
  return (
    <Modal title={title} onClose={onCancel}>
      {help ? <p className="muted">{help}</p> : null}
      <div className="field">
        <label className="label" htmlFor="haz-time">Active from (seconds after the alarm)</label>
        <input id="haz-time" inputMode="numeric" value={t} onChange={(e) => setT(e.target.value)} aria-invalid={!valid} />
        {!valid ? <span className="danger">0 to 1200 seconds.</span> : null}
      </div>
      <div className="actions">
        {onDelete ? <button className="btn danger" onClick={onDelete}>Delete</button> : null}
        <button className="btn" onClick={onCancel}>Cancel</button>
        <button className="btn primary" disabled={!valid} onClick={() => onOk(v)}>OK</button>
      </div>
    </Modal>
  );
}

export function DistanceDialog({ measured, onOk, onCancel }: { measured: number; onOk: (realM: number) => void; onCancel: () => void }) {
  const [d, setD] = useState('');
  const v = evalExpr(d);
  const valid = Number.isFinite(v) && v > 0.1 && v < 1000;
  return (
    <Modal title="Calibrate" onClose={onCancel}>
      <p>
        The two points you tapped are <span className="num">{measured.toFixed(2)}<span className="unit">m</span></span> apart in the drawing.
        How far apart are they in reality?
      </p>
      <div className="field">
        <label className="label" htmlFor="real-d">Real distance (m)</label>
        <input id="real-d" inputMode="decimal" autoFocus value={d} onChange={(e) => setD(e.target.value)} />
      </div>
      <div className="actions">
        <button className="btn" onClick={onCancel}>Cancel</button>
        <button className="btn primary" disabled={!valid} onClick={() => onOk(v)}>Rescale plan</button>
      </div>
    </Modal>
  );
}

/** Stairs, ramps and other floor where people walk more slowly. */
export function ZoneDialog({ initialKind = 'stairs', initialFactor, onOk, onCancel, onDelete }: {
  initialKind?: SpeedZoneKind; initialFactor?: number; onOk: (kind: SpeedZoneKind, factor: number) => void; onCancel: () => void; onDelete?: () => void;
}) {
  const [kind, setKind] = useState<SpeedZoneKind>(initialKind);
  const [factor, setFactor] = useState(String(initialFactor ?? SPEED_ZONES[initialKind].factor));
  const f = evalExpr(factor, 'none');
  const valid = Number.isFinite(f) && f >= 0.2 && f <= 1;
  return (
    <Modal title="Slow floor" onClose={onCancel}>
      <p className="muted">People cross this floor more slowly than open level floor. The plan stays one level: stairs here are the stairs people walk over on their way out, not a link to another storey.</p>
      <div className="field">
        <label className="label" htmlFor="zone-kind">Kind</label>
        <select id="zone-kind" value={kind} data-testid="zone-kind" onChange={(e) => { const k = e.target.value as SpeedZoneKind; setKind(k); setFactor(String(SPEED_ZONES[k].factor)); }}>
          {(Object.keys(SPEED_ZONES) as SpeedZoneKind[]).map((k) => <option key={k} value={k}>{SPEED_ZONES[k].label}</option>)}
        </select>
      </div>
      <div className="field">
        <label className="label" htmlFor="zone-factor">Walking speed here, as a share of normal (0.2 to 1)</label>
        <input id="zone-factor" inputMode="decimal" value={factor} onChange={(e) => setFactor(e.target.value)} aria-invalid={!valid} />
      </div>
      <div className="actions">
        {onDelete ? <button className="btn danger" onClick={onDelete}>Delete</button> : null}
        <button className="btn" onClick={onCancel}>Cancel</button>
        <button className="btn primary" disabled={!valid} onClick={() => onOk(kind, f)}>OK</button>
      </div>
    </Modal>
  );
}

/** A block of furniture: one piece, or rows of equal pieces with aisles between them. */
export function FurnitureDialog({ widthM, depthM, onOk, onCancel }: {
  widthM: number; depthM: number; onOk: (v: { label: string; rows: number; cols: number; itemW: number; itemD: number }) => void; onCancel: () => void;
}) {
  const [label, setLabel] = useState('');
  const [rows, setRows] = useState('1');
  const [cols, setCols] = useState('1');
  const [iw, setIw] = useState('1.2');
  const [id, setId] = useState('0.6');
  const r = evalExpr(rows, 'none');
  const c = evalExpr(cols, 'none');
  const w = evalExpr(iw);
  const d = evalExpr(id);
  const single = r === 1 && c === 1;
  const valid = Number.isInteger(r) && Number.isInteger(c) && r >= 1 && c >= 1 && r * c <= 400 && (single || (w > 0.1 && d > 0.1 && c * w <= widthM + 1e-6 && r * d <= depthM + 1e-6));
  return (
    <Modal title="Furniture or fixed object" onClose={onCancel}>
      <p className="muted">People walk round it. The box you dragged is {widthM.toFixed(1)} × {depthM.toFixed(1)} m. Leave rows and columns at 1 for a single block (a stage, a pillar, a counter), or fill the box with rows of desks or benches.</p>
      <div className="field">
        <label className="label" htmlFor="furn-label">Name</label>
        <input id="furn-label" value={label} placeholder="e.g. Desks" onChange={(e) => setLabel(e.target.value)} />
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <div className="field" style={{ flex: 1, minWidth: 90 }}><label className="label" htmlFor="furn-rows">Rows</label><input id="furn-rows" inputMode="numeric" value={rows} onChange={(e) => setRows(e.target.value)} /></div>
        <div className="field" style={{ flex: 1, minWidth: 90 }}><label className="label" htmlFor="furn-cols">Columns</label><input id="furn-cols" inputMode="numeric" value={cols} onChange={(e) => setCols(e.target.value)} /></div>
        {!single ? (
          <>
            <div className="field" style={{ flex: 1, minWidth: 90 }}><label className="label" htmlFor="furn-w">Piece width (m)</label><input id="furn-w" inputMode="decimal" value={iw} onChange={(e) => setIw(e.target.value)} /></div>
            <div className="field" style={{ flex: 1, minWidth: 90 }}><label className="label" htmlFor="furn-d">Piece depth (m)</label><input id="furn-d" inputMode="decimal" value={id} onChange={(e) => setId(e.target.value)} /></div>
          </>
        ) : null}
      </div>
      {!valid ? <span className="danger">The pieces do not fit in the box (or there are more than 400).</span> : null}
      <div className="actions">
        <button className="btn" onClick={onCancel}>Cancel</button>
        <button className="btn primary" disabled={!valid} onClick={() => onOk({ label: label.trim(), rows: r, cols: c, itemW: single ? widthM : w, itemD: single ? depthM : d })}>OK</button>
      </div>
    </Modal>
  );
}

/** When the alarm sounds and how quickly people respond to it. */
export function ScenarioDialog({ alarmS, response, maxTimeS, targetS, targetSource, onOk, onCancel }: {
  alarmS: number; response: ResponsePreset; maxTimeS?: number; targetS?: number; targetSource?: string;
  onOk: (alarmS: number, response: ResponsePreset, maxTimeS: number | undefined, target: { s?: number; source?: string }) => void; onCancel: () => void;
}) {
  const [tgt, setTgt] = useState(targetS ? String(Math.round(targetS / 6) / 10) : '');
  const [tgtSrc, setTgtSrc] = useState(targetSource ?? '');
  const tgtS = tgt.trim() === '' ? undefined : evalExpr(tgt, 'none') * 60;
  const tgtOk = tgtS === undefined || (Number.isFinite(tgtS) && tgtS > 0 && tgtS <= 8 * 3600);
  const [a, setA] = useState(String(alarmS));
  const [r, setR] = useState<ResponsePreset>(response);
  const [limit, setLimit] = useState(maxTimeS ? String(Math.round(maxTimeS / 60)) : '');
  const v = evalExpr(a, 'none');
  const lim = limit.trim() === '' ? undefined : evalExpr(limit, 'none') * 60;
  const valid = tgtOk && Number.isFinite(v) && v >= 0 && v <= 600 && (lim === undefined || (Number.isFinite(lim) && lim >= 60 && lim <= 8 * 3600));
  return (
    <Modal title="Alarm and response" onClose={onCancel}>
      <div className="field">
        <label className="label" htmlFor="alarm-s">Alarm sounds after (seconds)</label>
        <input id="alarm-s" inputMode="numeric" value={a} onChange={(e) => setA(e.target.value)} aria-invalid={!valid} />
        <span className="muted">Hazards are timed from zero; the alarm can come later than the fire.</span>
      </div>
      <div className="field">
        <span className="label">How quickly people start to move</span>
        {(Object.keys(RESPONSE_PRESETS) as ResponsePreset[]).map((k) => (
          <label key={k} style={{ display: 'block', margin: '4px 0' }}>
            <input type="radio" name="response" checked={r === k} onChange={() => setR(k)} data-testid={`response-${k}`} /> {RESPONSE_PRESETS[k].label} <span className="muted">(half have started after {RESPONSE_PRESETS[k].median} s)</span>
          </label>
        ))}
        <span className="muted">These are assumed scenario values, not measurements of this building. In small buildings this choice changes the result more than anything else on the plan.</span>
      </div>
      <div className="field">
        <label className="label" htmlFor="target-time">Target: everyone out within (minutes)</label>
        <input id="target-time" inputMode="decimal" value={tgt} placeholder="no target" onChange={(e) => setTgt(e.target.value)} data-testid="target-time" />
        <input aria-label="Where the target comes from" value={tgtSrc} placeholder="where it comes from (a clause, a guide, your decision)" onChange={(e) => setTgtSrc(e.target.value)} data-testid="target-source" style={{ marginTop: 4 }} />
        <span className="muted">The result is judged against it, with its interval. The app supplies no target of its own: there is no single right one.</span>
      </div>
      <div className="field">
        <label className="label" htmlFor="time-limit">Stop each run after (minutes)</label>
        <input id="time-limit" inputMode="numeric" value={limit} placeholder="automatic" onChange={(e) => setLimit(e.target.value)} data-testid="time-limit" />
        <span className="muted">Leave empty and the limit is chosen from the size of the building and the crowd (never under 20 minutes). People still walking at the limit are reported as “not finished”, separately from people who are trapped.</span>
      </div>
      <div className="actions">
        <button className="btn" onClick={onCancel}>Cancel</button>
        <button className="btn primary" disabled={!valid} onClick={() => onOk(v, r, lim, { s: tgtS, source: tgtSrc.trim() ? tgtSrc.trim().slice(0, 120) : undefined })}>OK</button>
      </div>
    </Modal>
  );
}

export type ZoneEffect = 'closed' | 'slow' | 'lethal';
const ZONE_EFFECTS: { id: ZoneEffect; label: string; text: string }[] = [
  { id: 'closed', label: 'Closed', text: 'Nobody may enter. People already inside walk out by the shortest way that still leads to an exit.' },
  { id: 'slow', label: 'Slow going', text: 'Passable, but slowly: debris, water on the floor, a crowd of onlookers.' },
  { id: 'lethal', label: 'Deadly', text: 'Closed to entry, and anyone who stays inside too long is counted as a casualty.' },
];

/** A zone hazard: floor that closes, slows people or harms them from a given time. */
export function ZoneHazardDialog({ initial, onOk, onCancel, onDelete }: {
  initial?: { activeAtSeconds: number; effect: ZoneEffect; speedFactor: number; lethalAfterS: number };
  onOk: (v: { activeAtSeconds: number; effect: ZoneEffect; speedFactor: number; lethalAfterS: number }) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [t, setT] = useState(String(initial?.activeAtSeconds ?? 30));
  const [effect, setEffect] = useState<ZoneEffect>(initial?.effect ?? 'closed');
  const [factor, setFactor] = useState(String(initial?.speedFactor ?? 0.5));
  const [after, setAfter] = useState(String(initial?.lethalAfterS ?? 30));
  const tv = evalExpr(t, 'none');
  const fv = evalExpr(factor, 'none');
  const av = evalExpr(after, 'none');
  const valid = Number.isFinite(tv) && tv >= 0 && tv <= 14400 && (effect !== 'slow' || (fv >= 0.1 && fv <= 1)) && (effect !== 'lethal' || (av >= 0 && av <= 3600));
  return (
    <Modal title="Hazard zone" onClose={onCancel}>
      <div className="field">
        <label className="label" htmlFor="zone-time">In force from (seconds after the start)</label>
        <input id="zone-time" inputMode="numeric" value={t} onChange={(e) => setT(e.target.value)} />
      </div>
      <div className="field">
        <span className="label">What it does</span>
        {ZONE_EFFECTS.map((z) => (
          <label key={z.id} style={{ display: 'block', margin: '4px 0' }}>
            <input type="radio" name="zone-effect" checked={effect === z.id} onChange={() => setEffect(z.id)} data-testid={`zone-effect-${z.id}`} /> <strong>{z.label}.</strong> <span className="muted">{z.text}</span>
          </label>
        ))}
      </div>
      {effect === 'slow' ? (
        <div className="field">
          <label className="label" htmlFor="zone-slow">Walking speed inside, as a share of normal (0.1 to 1)</label>
          <input id="zone-slow" inputMode="decimal" value={factor} onChange={(e) => setFactor(e.target.value)} />
        </div>
      ) : null}
      {effect === 'lethal' ? (
        <div className="field">
          <label className="label" htmlFor="zone-lethal">Seconds inside before a person is lost (0 = at once)</label>
          <input id="zone-lethal" inputMode="numeric" value={after} onChange={(e) => setAfter(e.target.value)} />
          <span className="muted">This is a number you choose for the scenario, not a prediction of harm.</span>
        </div>
      ) : null}
      {!valid ? <span className="danger">Check the numbers.</span> : null}
      <div className="actions">
        {onDelete ? <button className="btn danger" onClick={onDelete}>Delete</button> : null}
        <button className="btn" onClick={onCancel}>Cancel</button>
        <button className="btn primary" disabled={!valid} onClick={() => onOk({ activeAtSeconds: tv, effect, speedFactor: fv, lethalAfterS: av })}>OK</button>
      </div>
    </Modal>
  );
}

/** ENG-10: an assembly area outside the building: its name and how many people it holds. */
export function AssemblyDialog({ initial, onOk, onCancel, onDelete }: {
  initial?: { label: string; capacity?: number; polygonWorld?: { x: number; y: number }[] };
  onOk: (label: string, capacity: number | undefined) => void; onCancel: () => void; onDelete?: () => void;
}) {
  const [label, setLabel] = useState(initial?.label ?? 'Assembly point');
  const [cap, setCap] = useState(initial?.capacity !== undefined ? String(initial.capacity) : '');
  const capN = cap.trim() === '' ? undefined : evalExpr(cap, 'none');
  const valid = label.trim().length > 0 && (capN === undefined || (Number.isInteger(capN) && capN >= 0 && capN <= 1_000_000));
  return (
    <Modal title="Assembly area" onClose={onCancel}>
      <div className="field">
        <label className="label" htmlFor="asm-label">Name</label>
        <input id="asm-label" value={label} onChange={(e) => setLabel(e.target.value)} data-testid="assembly-label" />
      </div>
      <div className="field">
        <label className="label" htmlFor="asm-cap">People it holds</label>
        <input id="asm-cap" inputMode="numeric" placeholder={`from its area at ${ASSEMBLY.standingDensity} per m²`} value={cap} onChange={(e) => setCap(e.target.value)} data-testid="assembly-capacity" />
        <span className="muted">Leave empty to work it out from the area at {ASSEMBLY.standingDensity} people per m² (an assumed planning figure).</span>
      </div>
      <p className="muted">People walk from the exit they used to the nearest assembly area in a straight line at their own pace. Paths, gates and crowding outside are not modelled yet.</p>
      <div className="actions">
        {onDelete ? <button className="btn danger" onClick={onDelete}>Delete</button> : null}
        <button className="btn" onClick={onCancel}>Cancel</button>
        <button className="btn primary" disabled={!valid} onClick={() => onOk(label.trim().slice(0, 120), capN)}>OK</button>
      </div>
    </Modal>
  );
}
