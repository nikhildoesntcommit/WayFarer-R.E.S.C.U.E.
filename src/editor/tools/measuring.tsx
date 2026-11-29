/** Measure (read a distance) and Calibrate (two points whose real distance you know; the whole plan is rescaled). */
import { COLOURS } from '../../draw/render';
import type { WorldPoint } from '../../types';
import { dist, polygonArea } from '../../utils/geo';
import { WEIDMANN } from '../../constants';
import { toNearestExit, walkingRoute } from '../measure';
import { dashed, measuredLine } from '../paint';
import type { EditorTool } from '../types';

type MeasureMode = 'line' | 'route' | 'area' | 'exit';
const MODES: { k: MeasureMode; text: string }[] = [
  { k: 'line', text: 'Straight' }, { k: 'route', text: 'Walking route' }, { k: 'area', text: 'Area' }, { k: 'exit', text: 'To nearest exit' },
];

/**
 * Measure (EDIT-23): a straight distance, the walking route between two points (round walls and furniture, from the
 * engine's grid), an area, or the walk from any point to the nearest exit (the engine's own routing field). Nothing is
 * added to the plan.
 */
export function measureTool(): EditorTool {
  let mode: MeasureMode = 'line';
  let pts: WorldPoint[] = [];
  let readout = '';
  const reset = () => { pts = []; readout = ''; };
  return {
    id: 'measure', text: 'Measure', snap: 'wall',
    hint: () => (mode === 'line' ? 'Tap two points to read the straight distance between them.'
      : mode === 'route' ? 'Tap two points to read how far a person walks between them, round walls and furniture.'
        : mode === 'area' ? 'Tap the corners of an area, then the first corner again.'
          : 'Tap any point of the floor: the walk to the nearest exit, as the simulation routes it.'),
    showsSnap: () => mode === 'line' || mode === 'area',
    reset,
    up: (ctx, e) => {
      const cur = ctx.plan();
      // walking measurements start on open floor: the grid only; a straight line or an area snaps to walls and corners
      const p = mode === 'exit' || mode === 'route' ? ctx.gridSnap(e.w) : ctx.wallSnap(e.w, null);
      if (mode === 'exit') {
        const r = cur ? toNearestExit(cur, p) : null;
        pts = [p];
        readout = r ? `${r.metres.toFixed(1)} m to ${r.exit} (${r.seconds.toFixed(1)} s at ${WEIDMANN.v0} m/s, the walk alone)` : 'No exit can be reached from here.';
      } else if (mode === 'area') {
        if (pts.length >= 3 && dist(pts[0]!, p) < Math.max(0.3, 12 / ctx.scale())) {
          readout = `${polygonArea(pts).toFixed(1)} m², perimeter ${pts.reduce((s, q, i) => s + dist(q, pts[(i + 1) % pts.length]!), 0).toFixed(1)} m`;
          pts = [...pts, pts[0]!];
        } else {
          if (pts.length > 3 && dist(pts[0]!, pts[pts.length - 1]!) < 1e-9) pts = []; // the last area was closed: start a new one
          pts = [...pts, p];
          readout = pts.length >= 3 ? `${polygonArea(pts).toFixed(1)} m² so far` : '';
        }
      } else {
        pts = pts.length >= 2 ? [p] : [...pts, p];
        if (pts.length === 2) {
          const [a, b] = pts as [WorldPoint, WorldPoint];
          if (mode === 'line') readout = `${dist(a, b).toFixed(2)} m in a straight line`;
          else { const r = cur ? walkingRoute(cur, a, b) : null; readout = r === null ? 'No walking route joins these two points.' : `${r.toFixed(2)} m walking (straight line ${dist(a, b).toFixed(2)} m)`; }
        } else readout = '';
      }
      ctx.refresh();
      ctx.redraw();
    },
    paint: (_ctx, g, hover) => {
      if (mode === 'area') {
        const closed = pts.length > 3 && dist(pts[0]!, pts[pts.length - 1]!) < 1e-9;
        if (pts.length) dashed(g, closed || !hover ? pts : [...pts, hover], false);
        return;
      }
      if (mode === 'exit') { if (pts[0]) { const s = g.w2s(pts[0]); g.ctx.strokeStyle = COLOURS.vermillion; g.ctx.beginPath(); g.ctx.arc(s.x, s.y, 6, 0, Math.PI * 2); g.ctx.stroke(); } return; }
      const a = pts[0];
      const b = pts[1] ?? hover;
      if (a && b) measuredLine(g, a, b, { colour: COLOURS.vermillion, width: 1.5 });
    },
    bar: (ctx) => (
      <>
        <span className="seg" role="group" aria-label="What to measure">
          {MODES.map(({ k, text }) => (
            <button key={k} className={`btn small${mode === k ? ' active' : ''}`} data-testid={`measure-${k}`} onClick={() => { mode = k; reset(); ctx.refresh(); ctx.redraw(); }}>{text}</button>
          ))}
        </span>
        {readout ? <strong role="status" data-testid="measure-readout">{readout}</strong> : null}
      </>
    ),
  };
}

export function calibrateTool(): EditorTool {
  let pts: WorldPoint[] = [];
  return {
    id: 'calibrate', text: 'Calibrate', snap: 'wall',
    hint: () => 'Tap two points whose real distance you know.',
    showsSnap: () => true,
    reset: () => { pts = []; },
    up: (ctx, e) => {
      pts = [...pts, ctx.wallSnap(e.w, null)];
      if (pts.length === 2) {
        const measured = dist(pts[0]!, pts[1]!);
        pts = [];
        if (measured < 0.2) ctx.say('The two points are too close together.');
        else ctx.open({ k: 'calibrate', measured, factor: (real) => real / measured });
      }
      ctx.redraw();
    },
    paint: (_ctx, g) => {
      for (const q of pts) {
        const s = g.w2s(q);
        g.ctx.strokeStyle = COLOURS.vermillion;
        g.ctx.beginPath();
        g.ctx.arc(s.x, s.y, 6, 0, Math.PI * 2);
        g.ctx.stroke();
      }
    },
  };
}
