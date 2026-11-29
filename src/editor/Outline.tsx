/**
 * EDIT-21. Accessible editing: the outline, a full alternative to the canvas for keyboard and screen-reader users
 * (rooms, walls, doors, people and hazards as lists; rooms, doors and people added by numbers; every item selectable,
 * editable and deletable, kept in step with the canvas selection), and spoken feedback for every change and selection.
 */
import { useEffect, useRef, useState } from 'react';
import { addDoorByNumbers, addRoomByNumbers, doorText, outlineRooms, wallText } from '../draw/outline';
import { idsInBox } from '../draw/selection';
import type { Plan } from '../types';
import { evalExpr } from '../utils/expr';
import { objectName } from './hit';
import type { EditorCtx, EditorMode } from './types';

/** What a selected object is, in words. */
export function describe(plan: Plan, id: string): string {
  const walls = plan.wallSegments ?? [];
  const wi = walls.findIndex((w) => w.id === id);
  if (wi >= 0) return wallText(plan, walls[wi]!, wi);
  const di = plan.doors.findIndex((d) => d.id === id);
  if (di >= 0) return doorText(plan, plan.doors[di]!, di);
  const c = plan.clusters.find((x) => x.id === id);
  if (c) return `${c.label}, ${c.people} people`;
  const h = (plan.hotspots ?? []).find((x) => x.id === id);
  if (h) return `${h.label}, ${h.people} people`;
  return objectName(plan, id);
}

/** `]` and `[`: the next or previous object of this layer, in a fixed order, so the canvas can be walked by keyboard. */
export function cycleFrom(plan: Plan, mode: EditorMode, current: string | null, dir: 1 | -1): string | null {
  const ids = idsInBox(plan, { x: -1e6, y: -1e6 }, { x: 1e6, y: 1e6 }, mode);
  if (!ids.length) return null;
  const i = current ? ids.indexOf(current) : -1;
  return ids[(i + dir + ids.length) % ids.length] ?? null;
}

const summary = (p: Plan) => {
  const people = p.clusters.reduce((s, c) => s + c.people, 0) + (p.hotspots ?? []).reduce((s, h) => s + h.people, 0);
  return `${(p.wallSegments ?? []).length} walls, ${p.doors.length} doors (${p.doors.filter((d) => d.isExit).length} to the outside), ${people} people.`;
};

/** A polite live region: each command as it is done or undone, and each selection. */
export function Announcer({ plan, undoCount, undoLabel, selection }: { plan: Plan | null; undoCount: number; undoLabel: string | null; selection: string[] }) {
  const [text, setText] = useState('');
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (plan) setText(`${undoLabel ?? 'Back to the start'}. ${summary(plan)}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- spoken when the history moves, not on every plan change
  }, [undoCount, undoLabel]);
  const sel = selection.join(',');
  useEffect(() => {
    if (!plan || !selection.length) return;
    setText(selection.length === 1 ? `Selected: ${describe(plan, selection[0]!)}` : `${selection.length} things selected`);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- spoken when the selection changes
  }, [sel]);
  return <div className="sr-only" aria-live="polite" role="status" data-testid="announce">{text}</div>;
}

function Num({ id, label, value, set }: { id: string; label: string; value: string; set: (v: string) => void }) {
  return (
    <span className="field-inline">
      <label htmlFor={id}>{label}</label>
      <input id={id} inputMode="decimal" size={6} value={value} onChange={(e) => set(e.target.value)} />
    </span>
  );
}

function Item({ text, selected, onSelect, onEdit, onDelete }: { text: string; selected: boolean; onSelect: () => void; onEdit?: () => void; onDelete: () => void }) {
  return (
    <li aria-current={selected ? 'true' : undefined} className={selected ? 'current' : undefined}>
      <span>{text}</span>{' '}
      <button className="btn small" onClick={onSelect} aria-label={`Select ${text}`}>Select</button>
      {onEdit ? <button className="btn small" onClick={onEdit} aria-label={`Edit ${text}`}>Edit</button> : null}
      <button className="btn small danger" onClick={onDelete} aria-label={`Delete ${text}`}>Delete</button>
    </li>
  );
}

export function Outline({ ctx, plan, mode, selection, openForm, remove, close }: {
  ctx: EditorCtx; plan: Plan; mode: EditorMode; selection: string[]; openForm: (id: string) => void; remove: (id: string) => void; close: () => void;
}) {
  const [room, setRoom] = useState({ x: '0', y: '0', w: '10', d: '8' });
  const walls = plan.wallSegments ?? [];
  const [door, setDoor] = useState({ wall: '', along: '', width: '0.9' });
  const [msg, setMsg] = useState('');
  const rooms = outlineRooms(plan);
  const [peopleRoom, setPeopleRoom] = useState(0);
  const sel = new Set(selection);
  const apply = (r: Plan | string, label: string) => {
    if (typeof r === 'string') { setMsg(r); return; }
    setMsg('');
    ctx.edit(() => r, label);
  };
  const wallId = door.wall || walls[0]?.id || '';
  const item = (id: string, text: string, editable: boolean) => (
    <Item key={id} text={text} selected={sel.has(id)} onSelect={() => ctx.setSelection([id])} onEdit={editable ? () => openForm(id) : undefined} onDelete={() => remove(id)} />
  );
  return (
    <aside className="outline-panel" aria-label="Plan outline" data-testid="outline">
      <div className="outline-head">
        <h2>Outline</h2>
        <button className="btn small" onClick={close} aria-label="Close the outline">Close</button>
      </div>
      <p className="muted small">Everything on the plan as lists. Changes here and on the drawing are the same changes; undo works for both.</p>
      {msg ? <p className="danger" role="alert">{msg}</p> : null}
      <section aria-labelledby="ol-rooms">
        <h3 id="ol-rooms">Rooms ({rooms.length})</h3>
        <ul>{rooms.map((r) => <li key={r.key}>{r.name}, {r.areaM2.toFixed(0)} m², {r.doors} door{r.doors === 1 ? '' : 's'}</li>)}</ul>
        {mode === 'draw' ? (
          <form onSubmit={(e) => { e.preventDefault(); apply(addRoomByNumbers(plan, evalExpr(room.x), evalExpr(room.y), evalExpr(room.w), evalExpr(room.d)), 'Add room'); }} aria-label="Add a rectangular room">
            <Num id="ol-room-x" label="Left edge x (m)" value={room.x} set={(x) => setRoom({ ...room, x })} />
            <Num id="ol-room-y" label="Bottom edge y (m)" value={room.y} set={(y) => setRoom({ ...room, y })} />
            <Num id="ol-room-w" label="Width (m)" value={room.w} set={(w) => setRoom({ ...room, w })} />
            <Num id="ol-room-d" label="Depth (m)" value={room.d} set={(d) => setRoom({ ...room, d })} />
            <button className="btn small primary" type="submit">Add room</button>
          </form>
        ) : null}
      </section>
      {mode === 'draw' ? <>
        <section aria-labelledby="ol-walls">
          <h3 id="ol-walls">Walls ({walls.length})</h3>
          <ul>{walls.map((w, i) => item(w.id, wallText(plan, w, i), false))}</ul>
        </section>
        <section aria-labelledby="ol-doors">
          <h3 id="ol-doors">Doors ({plan.doors.length})</h3>
          <ul>{plan.doors.map((d, i) => item(d.id, doorText(plan, d, i), true))}</ul>
          {walls.length ? (
            <form onSubmit={(e) => { e.preventDefault(); const w = walls.find((x) => x.id === wallId); const L = w ? Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) : 0; apply(addDoorByNumbers(plan, wallId, door.along.trim() ? evalExpr(door.along) : L / 2, evalExpr(door.width)), 'Add door'); }} aria-label="Add a door">
              <span className="field-inline">
                <label htmlFor="ol-door-wall">In wall</label>
                <select id="ol-door-wall" value={wallId} onChange={(e) => setDoor({ ...door, wall: e.target.value })}>
                  {walls.map((w, i) => <option key={w.id} value={w.id}>{wallText(plan, w, i)}</option>)}
                </select>
              </span>
              <Num id="ol-door-along" label="Middle, from the wall's start (m; empty for the middle)" value={door.along} set={(along) => setDoor({ ...door, along })} />
              <Num id="ol-door-width" label="Width (m)" value={door.width} set={(width) => setDoor({ ...door, width })} />
              <button className="btn small primary" type="submit">Add door</button>
            </form>
          ) : null}
        </section>
      </> : <>
        <section aria-labelledby="ol-people">
          <h3 id="ol-people">People ({plan.clusters.length + (plan.hotspots ?? []).length} groups)</h3>
          <ul>
            {plan.clusters.map((c) => item(c.id, `${c.label}, ${c.people} people`, true))}
            {(plan.hotspots ?? []).map((h) => item(h.id, `${h.label}, ${h.people} people`, true))}
          </ul>
          {rooms.length ? (
            <form onSubmit={(e) => { e.preventDefault(); const r = rooms[peopleRoom]; if (r) ctx.submitArea(r.polygon, r.areaM2, r.at); }} aria-label="Put people in a room">
              <span className="field-inline">
                <label htmlFor="ol-people-room">Room</label>
                <select id="ol-people-room" value={peopleRoom} onChange={(e) => setPeopleRoom(Number(e.target.value))}>
                  {rooms.map((r, i) => <option key={r.key} value={i}>{r.name}, {r.areaM2.toFixed(0)} m²</option>)}
                </select>
              </span>
              <button className="btn small primary" type="submit">Put people in this room…</button>
            </form>
          ) : null}
        </section>
        <section aria-labelledby="ol-hazards">
          <h3 id="ol-hazards">Hazards ({plan.hazards.length})</h3>
          <ul>{plan.hazards.map((h) => item(h.id, objectName(plan, h.id), true))}</ul>
        </section>
        <section aria-labelledby="ol-exits">
          <h3 id="ol-exits">Ways out ({plan.doors.filter((d) => d.isExit).length})</h3>
          <ul>{plan.doors.map((d, i) => (d.isExit ? <li key={d.id}>{doorText(plan, d, i)}</li> : null))}</ul>
        </section>
      </>}
    </aside>
  );
}
