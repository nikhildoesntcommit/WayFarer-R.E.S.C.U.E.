/**
 * EDIT-16. The furniture form: pick an item from the library, and the box that was dragged is filled with it in rows,
 * in blocks separated by aisles, staggered if wanted. Rows and pieces per row default to as many as fit. A plain block
 * with rows and columns set works as before: that many pieces spread evenly over the box.
 */
import { useState } from 'react';
import { Modal } from '../components/Modal';
import { arrange, FURNITURE } from '../draw/furniture';
import { furnitureGrid } from '../draw/model';
import type { WorldPolygon } from '../types';
import { evalExpr } from '../utils/expr';

export interface FurnitureResult { label: string; pieces: WorldPolygon[]; stepOver: boolean }

const field = (id: string, label: string, value: string, set: (v: string) => void, extra: Record<string, unknown> = {}) => (
  <div className="field" style={{ flex: 1, minWidth: 90 }}>
    <label className="label" htmlFor={id}>{label}</label>
    <input id={id} inputMode="decimal" value={value} onChange={(e) => set(e.target.value)} data-testid={id} {...extra} />
  </div>
);

export function FurnitureForm({ box, onOk, onCancel }: { box: WorldPolygon; onOk: (r: FurnitureResult) => void; onCancel: () => void }) {
  const xs = box.map((p) => p.x);
  const ys = box.map((p) => p.y);
  const a = { x: Math.min(...xs), y: Math.min(...ys) };
  const b = { x: Math.max(...xs), y: Math.max(...ys) };
  const [itemId, setItemId] = useState('block');
  const item = FURNITURE.find((f) => f.id === itemId)!;
  const [label, setLabel] = useState('');
  const [rows, setRows] = useState('1');
  const [cols, setCols] = useState('1');
  const [iw, setIw] = useState(String(item.w));
  const [idp, setIdp] = useState(String(item.d));
  const [blocks, setBlocks] = useState('1');
  const [aisle, setAisle] = useState('1.2');
  const [stagger, setStagger] = useState(false);
  const pick = (id: string) => {
    const f = FURNITURE.find((x) => x.id === id)!;
    setItemId(id);
    setIw(String(f.w));
    setIdp(String(f.d));
    setRows(id === 'block' ? '1' : '');
    setCols(id === 'block' ? '1' : '');
    setBlocks(id === 'auditorium' ? '3' : '1');
  };
  const r = rows.trim() === '' ? undefined : evalExpr(rows, 'none');
  const c = cols.trim() === '' ? undefined : evalExpr(cols, 'none');
  const w = evalExpr(iw);
  const d = evalExpr(idp);
  let pieces: WorldPolygon[] = [];
  let summary = '';
  let ok = false;
  if (item.id === 'block' && ((r ?? 1) > 1 || (c ?? 1) > 1)) {
    // the form of version 4: that many pieces spread over the box
    pieces = Number.isInteger(r) && Number.isInteger(c) && w > 0.1 && d > 0.1 ? furnitureGrid(box, r!, c!, w, d) : [];
    ok = pieces.length > 0 && pieces.length <= 400;
    summary = ok ? `${pieces.length} pieces` : 'The pieces do not fit in the box (or there are more than 400).';
  } else {
    const L = arrange(a, b, { item, w, d, blocks: evalExpr(blocks, 'none'), aisleM: evalExpr(aisle), rows: r, perRow: c, stagger });
    pieces = L.pieces;
    ok = L.fits && L.count <= 5000 && w > 0.05 && d > 0.05;
    const what = item.holds ? `${item.holds}${L.count === 1 ? '' : 's'}` : (L.count === 1 ? 'piece' : 'pieces');
    summary = ok
      ? (item.id === 'block' ? 'One block as drawn' : `${L.rows} rows × ${L.perRow} per row${L.blocks > 1 ? ` × ${L.blocks} blocks` : ''} = ${L.count} ${what}`)
      : 'That does not fit in the box: fewer rows or blocks, a narrower aisle, or a bigger box.';
  }
  return (
    <Modal title="Furniture or fixed object" onClose={onCancel}>
      <p className="muted">The box you dragged is {(b.x - a.x).toFixed(1)} × {(b.y - a.y).toFixed(1)} m. Rows run across it; leave rows and pieces per row empty for as many as fit.</p>
      <div className="field">
        <label className="label" htmlFor="furn-item">What</label>
        <select id="furn-item" value={itemId} onChange={(e) => pick(e.target.value)} data-testid="furn-item">
          {FURNITURE.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
        </select>
      </div>
      <div className="field">
        <label className="label" htmlFor="furn-label">Name</label>
        <input id="furn-label" value={label} placeholder={item.id === 'block' ? 'e.g. Stage' : item.label} onChange={(e) => setLabel(e.target.value)} />
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {field('furn-rows', 'Rows', rows, setRows, { placeholder: 'as many as fit' })}
        {field('furn-cols', 'Columns', cols, setCols, { placeholder: 'as many as fit', 'aria-label': 'Columns (pieces per row in each block)' })}
        {item.id !== 'block' || (r ?? 1) * (c ?? 1) > 1 ? <>
          {field('furn-w', item.shape === 'circle' ? 'Diameter (m)' : 'Piece width (m)', iw, setIw)}
          {item.shape === 'circle' ? null : field('furn-d', 'Piece depth (m)', idp, setIdp)}
        </> : null}
        {item.id !== 'block' ? <>
          {field('furn-blocks', 'Blocks', blocks, setBlocks)}
          {field('furn-aisle', 'Aisle (m)', aisle, setAisle)}
        </> : null}
      </div>
      {item.id !== 'block' ? <label className="inline"><input type="checkbox" checked={stagger} onChange={(e) => setStagger(e.target.checked)} data-testid="furn-stagger" /> Stagger every other row</label> : null}
      {item.stepOver ? <p className="muted small">People step over these: they become slow floor (shuffling along rows), not obstacles.</p> : null}
      <p className={ok ? '' : 'danger'} data-testid="furn-total">{summary}</p>
      <div className="actions">
        <button className="btn" onClick={onCancel}>Cancel</button>
        <button className="btn primary" disabled={!ok} onClick={() => onOk({ label: label.trim() || (item.id === 'block' ? '' : item.label), pieces, stepOver: !!item.stepOver })}>OK</button>
      </div>
    </Modal>
  );
}
