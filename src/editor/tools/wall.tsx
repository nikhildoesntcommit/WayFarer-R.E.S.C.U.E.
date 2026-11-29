/** Wall: drag to draw one, or tap points to chain walls; tapping the last point again stops the chain. */
import { addWalls } from '../../draw/model';
import { splitAtJunctions } from '../../draw/junctions';
import { COLOURS } from '../../draw/render';
import { rebuildPlan, uid } from '../../draw/tools';
import type { WorldPoint } from '../../types';
import { dist } from '../../utils/geo';
import { measuredLine } from '../paint';
import { useState } from 'react';
import { evalExpr } from '../../utils/expr';

import type { EditorTool } from '../types';

const MIN_WALL_M = 0.3;

/** The next wall of a chain, typed: a length (an expression is fine) and an angle in degrees. */
function TypedWall({ onAdd }: { onAdd: (len: number, deg: number) => void }) {
  const [len, setLen] = useState('');
  const [ang, setAng] = useState('0');
  const l = evalExpr(len);
  const a = evalExpr(ang, 'none');
  const ok = l >= MIN_WALL_M && l <= 1000 && Number.isFinite(a);
  const go = () => { if (ok) { onAdd(l, a); setLen(''); } };
  return (
    <span className="seg" data-testid="typed-wall">
      <label className="muted num-field">Next wall <input value={len} placeholder="length" inputMode="decimal" style={{ width: '6em' }} aria-label="Length of the next wall (m)" data-testid="typed-length" onChange={(e) => setLen(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} /> m</label>
      <label className="muted num-field">at <input value={ang} inputMode="decimal" style={{ width: '4em' }} aria-label="Angle of the next wall (degrees, anticlockwise from east)" data-testid="typed-angle" onChange={(e) => setAng(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} />°</label>
      <button className="btn small" disabled={!ok} onClick={go} data-testid="typed-add">Add</button>
    </span>
  );
}

export function wallTool(): EditorTool {
  let chain: WorldPoint | null = null;
  return {
    id: 'wall', text: 'Wall', snap: 'wall',
    hint: () => 'Drag to draw a wall, or tap points to chain walls. Tap the last point again to stop. Walls snap to corners, wall middles, round angles and each other.',
    showsSnap: () => true,
    reset: () => { chain = null; },
    snapAt: (ctx, w, start) => ctx.wallSnap(w, start ?? chain),
    up: (ctx, e) => {
      const start = e.start ?? ctx.wallSnap(e.w, chain);
      const p = ctx.wallSnap(e.w, e.start && dist(e.start, e.w) >= MIN_WALL_M ? e.start : chain);
      const add = (a: WorldPoint, b: WorldPoint) => ctx.edit((pl) => rebuildPlan(splitAtJunctions(addWalls(pl, [{ id: uid('wall'), a, b }]), () => uid('wall'))), 'Add wall');
      if (dist(start, p) >= MIN_WALL_M) { add(start, p); chain = p; }
      else if (!chain) chain = p;
      else if (dist(chain, p) < MIN_WALL_M) chain = null;
      else { add(chain, p); chain = p; }
      ctx.refresh();
      ctx.redraw();
    },
    // EDIT-12: once a chain is under way, the next wall can be typed: its length, and its angle (anticlockwise from east)
    bar: (ctx) => (chain ? <TypedWall key={`${chain.x},${chain.y}`} onAdd={(len, deg) => {
      const from = chain!;
      const r = (deg * Math.PI) / 180;
      const to = { x: from.x + len * Math.cos(r), y: from.y + len * Math.sin(r) };
      ctx.edit((pl) => rebuildPlan(splitAtJunctions(addWalls(pl, [{ id: uid('wall'), a: from, b: to }]), () => uid('wall'))), 'Add wall');
      chain = to;
      ctx.refresh();
      ctx.redraw();
    }} /> : null),
    paint: (ctx, g, hover, start) => {
      const from = start ?? chain;
      if (!from || !hover) return;
      measuredLine(g, from, hover, { colour: COLOURS.ink, alpha: 0.5, width: Math.max(2, 0.2 * g.scale), angleDeg: ctx.snapResult()?.angleDeg });
    },
  };
}
