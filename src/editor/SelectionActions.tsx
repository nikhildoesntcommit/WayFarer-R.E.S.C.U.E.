/**
 * EDIT-10. What can be done to a selection of any mix of objects: duplicate, copy, paste, delete, turn, mirror, align,
 * distribute, select similar. Every action is one named command; the geometry is in draw/selection.ts.
 */
import { useState } from 'react';
import {
  align, copySelection, distribute, fragmentIsEmpty, mirror, pasteFragment, removeSelection, rotate, similarIds, type AlignEdge, type Fragment,
} from '../draw/selection';
import { rebuildPlan, uid } from '../draw/tools';
import type { Plan } from '../types';
import { isRoomId } from './rooms';

/** What was last copied: kept across both layers and every plan of this session, as a clipboard is. */
let clipboard: Fragment | null = null;
export const hasClipboard = (): boolean => !!clipboard && !fragmentIsEmpty(clipboard);

export interface SelectionApi {
  plan: () => Plan | null;
  ids: () => string[];
  edit: (fn: (p: Plan) => Plan, label: string) => void;
  setSelection: (ids: string[]) => void;
  say: (m: string) => void;
}

const OFFSET = 0.5;

export function selectionCommands(raw: SelectionApi) {
  // a room is not an object to copy, turn or delete like the others: it has its own inspector (EDIT-15)
  const api: SelectionApi = { ...raw, ids: () => raw.ids().filter((id) => !isRoomId(id)) };
  const n = () => api.ids().length;
  const count = () => `${n()} item${n() === 1 ? '' : 's'}`;
  const apply = (label: string, fn: (p: Plan, ids: string[]) => Plan) => { const ids = api.ids(); if (ids.length) api.edit((p) => rebuildPlan(fn(p, ids)), label); };
  const paste = (fragment: Fragment | null, label: string) => {
    const cur = api.plan();
    if (!cur || !fragment || fragmentIsEmpty(fragment)) { api.say('Nothing to paste: copy something first.'); return; }
    const made = pasteFragment(cur, fragment, OFFSET, -OFFSET, (pre) => uid(pre));
    api.edit(() => rebuildPlan(made.plan), label);
    api.setSelection(made.ids);
  };
  return {
    count,
    copy: () => { const cur = api.plan(); if (cur && n()) { clipboard = copySelection(cur, api.ids()); api.say(`Copied ${count()}.`); } },
    paste: () => paste(clipboard, 'Paste'),
    duplicate: () => { const cur = api.plan(); if (cur && n()) paste(copySelection(cur, api.ids()), 'Duplicate'); },
    remove: () => { apply(`Delete ${count()}`, removeSelection); api.setSelection([]); },
    turn: (deg: number) => apply(`Turn ${deg}°`, (p, ids) => rotate(p, ids, deg)),
    mirror: (axis: 'x' | 'y') => apply(axis === 'x' ? 'Mirror left to right' : 'Mirror top to bottom', (p, ids) => mirror(p, ids, axis)),
    align: (edge: AlignEdge) => apply(`Align ${edge}`, (p, ids) => align(p, ids, edge)),
    distribute: (axis: 'x' | 'y') => apply(axis === 'x' ? 'Distribute across' : 'Distribute up', (p, ids) => distribute(p, ids, axis)),
    similar: () => { const cur = api.plan(); const id = api.ids()[0]; if (cur && id) api.setSelection(similarIds(cur, id)); },
  };
}

const EDGES: { e: AlignEdge; t: string }[] = [
  { e: 'left', t: 'Left edges' }, { e: 'centre', t: 'Centres (across)' }, { e: 'right', t: 'Right edges' },
  { e: 'top', t: 'Top edges' }, { e: 'middle', t: 'Middles (up)' }, { e: 'bottom', t: 'Bottom edges' },
];

export function SelectionActions({ api }: { api: SelectionApi }) {
  const [deg, setDeg] = useState('15');
  const c = selectionCommands(api);
  const n = api.ids().filter((id) => !isRoomId(id)).length;
  if (n === 0) return hasClipboard() ? <span className="seg"><button className="btn small" onClick={c.paste} data-testid="sel-paste">Paste</button></span> : null;
  return (
    <span className="seg selection-actions" role="group" aria-label="Selection" data-testid="selection-actions">
      <span className="muted" data-testid="sel-count">{c.count()} selected</span>
      <button className="btn small" onClick={c.duplicate} data-testid="sel-duplicate">Duplicate</button>
      <button className="btn small" onClick={c.copy} data-testid="sel-copy">Copy</button>
      {hasClipboard() ? <button className="btn small" onClick={c.paste} data-testid="sel-paste">Paste</button> : null}
      <button className="btn small" onClick={() => c.turn(90)} data-testid="sel-rotate">Turn 90°</button>
      <label className="inline">
        <input value={deg} inputMode="decimal" style={{ width: '3.5em' }} aria-label="Angle to turn, in degrees" onChange={(e) => setDeg(e.target.value)} />°
        <button className="btn small" disabled={!Number.isFinite(Number(deg)) || Number(deg) === 0} onClick={() => c.turn(Number(deg))} data-testid="sel-turn">Turn</button>
      </label>
      <button className="btn small" onClick={() => c.mirror('x')} data-testid="sel-mirror-x" title="Mirror left to right">Mirror ↔</button>
      <button className="btn small" onClick={() => c.mirror('y')} data-testid="sel-mirror-y" title="Mirror top to bottom">Mirror ↕</button>
      {n >= 2 ? (
        <select aria-label="Align" value="" onChange={(e) => { if (e.target.value) c.align(e.target.value as AlignEdge); }} data-testid="sel-align">
          <option value="">Align…</option>
          {EDGES.map((x) => <option key={x.e} value={x.e}>{x.t}</option>)}
        </select>
      ) : null}
      {n >= 3 ? <>
        <button className="btn small" onClick={() => c.distribute('x')} data-testid="sel-distribute-x">Space evenly ↔</button>
        <button className="btn small" onClick={() => c.distribute('y')} data-testid="sel-distribute-y">Space evenly ↕</button>
      </> : null}
      <button className="btn small" onClick={c.similar} data-testid="sel-similar">Select similar</button>
      <button className="btn small danger" onClick={c.remove} data-testid="sel-delete">Delete</button>
    </span>
  );
}
