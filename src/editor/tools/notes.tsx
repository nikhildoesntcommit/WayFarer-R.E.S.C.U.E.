/**
 * EDIT-17. Notes on the drawing: a text label, a dimension line, an arrow, the title block, and where north is. They are
 * printed with the plan in the report and never read by the simulation.
 */
import { useState } from 'react';
import { uid } from '../../draw/tools';
import { COLOURS } from '../../draw/render';
import type { Annotation, WorldPoint } from '../../types';
import { evalExpr } from '../../utils/expr';
import { measuredLine } from '../paint';
import type { EditorCtx, EditorTool } from '../types';

type Mode = 'text' | 'dimension' | 'arrow' | 'title' | 'north';
const MODES: { k: Mode; t: string }[] = [{ k: 'text', t: 'Text' }, { k: 'dimension', t: 'Dimension' }, { k: 'arrow', t: 'Arrow' }, { k: 'title', t: 'Title block' }, { k: 'north', t: 'North' }];

function TextInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [v, setV] = useState(value);
  return <input value={v} maxLength={80} placeholder="text to place" aria-label="Text of the note" style={{ width: '12em' }} data-testid="note-input" onChange={(e) => { setV(e.target.value); onChange(e.target.value); }} />;
}

function NorthInput({ ctx }: { ctx: EditorCtx }) {
  const cur = ctx.plan()?.northDeg;
  const [v, setV] = useState(String(cur ?? 0));
  const set = () => { const d = evalExpr(v, 'none'); if (Number.isFinite(d)) ctx.edit((p) => ({ ...p, northDeg: ((d % 360) + 360) % 360 }), 'Set north'); };
  return (
    <span className="seg">
      <label className="muted num-field">North is <input value={v} inputMode="decimal" style={{ width: '4em' }} aria-label="Where north is, degrees anticlockwise from the top of the plan" data-testid="north-deg" onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && set()} />° from the top</label>
      <button className="btn small" onClick={set} data-testid="north-set">Show north arrow</button>
      {cur !== undefined ? <button className="btn small" onClick={() => ctx.edit((p) => ({ ...p, northDeg: undefined }), 'Remove north arrow')}>Remove</button> : null}
    </span>
  );
}

export function notesTool(): EditorTool {
  let mode: Mode = 'text';
  let text = '';
  let first: WorldPoint | null = null;
  const add = (ctx: EditorCtx, n: Omit<Annotation, 'id'>, label: string) => ctx.edit((p) => ({ ...p, annotations: [...(p.annotations ?? []), { id: uid('note'), ...n }] }), label);
  return {
    id: 'notes', text: 'Notes', snap: 'wall',
    hint: () => ({
      text: 'Type the text, then tap where it goes.', dimension: 'Tap the two ends: the line is written with its length.',
      arrow: 'Tap where the arrow starts, then where it points (the text, if any, is written at its start).', title: 'Tap where the title block goes (top left corner).',
      north: 'Say where north is; the arrow is drawn in the corner of the plan and printed with it.',
    })[mode],
    showsSnap: () => mode === 'dimension' || mode === 'arrow',
    reset: () => { first = null; },
    up: (ctx, e) => {
      const p = mode === 'dimension' || mode === 'arrow' ? ctx.wallSnap(e.w, first) : e.w;
      if (mode === 'text') { if (!text.trim()) { ctx.say('Type the text first.'); return; } add(ctx, { kind: 'text', a: p, text: text.trim() }, 'Add text'); return; }
      if (mode === 'title') { add(ctx, { kind: 'title', a: p, text: ctx.plan()?.name }, 'Add title block'); return; }
      if (mode === 'north') return;
      if (!first) { first = p; ctx.redraw(); return; }
      if (Math.hypot(p.x - first.x, p.y - first.y) < 0.1) { first = null; return; }
      add(ctx, { kind: mode, a: first, b: p, ...(mode === 'arrow' && text.trim() ? { text: text.trim() } : {}) }, mode === 'dimension' ? 'Add dimension' : 'Add arrow');
      first = null;
      ctx.redraw();
    },
    paint: (_ctx, g, hover) => { if (first && hover) measuredLine(g, first, hover, { colour: COLOURS.brass, width: 1.2 }); },
    bar: (ctx) => (
      <>
        <span className="choice" role="group" aria-label="Kind of note">
          {MODES.map(({ k, t }) => <button key={k} className={`btn small${mode === k ? ' active' : ''}`} data-testid={`note-${k}`} onClick={() => { mode = k; first = null; ctx.refresh(); }}>{t}</button>)}
        </span>
        {mode === 'text' || mode === 'arrow' ? <TextInput value={text} onChange={(v) => { text = v; }} /> : null}
        {mode === 'north' ? <NorthInput ctx={ctx} /> : null}
      </>
    ),
  };
}
