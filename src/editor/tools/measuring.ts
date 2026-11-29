/** Measure (read a distance) and Calibrate (two points whose real distance you know; the whole plan is rescaled). */
import { COLOURS } from '../../draw/render';
import type { WorldPoint } from '../../types';
import { dist } from '../../utils/geo';
import { measuredLine } from '../paint';
import type { EditorTool } from '../types';

export function measureTool(): EditorTool {
  let pts: WorldPoint[] = [];
  return {
    id: 'measure', text: 'Measure', snap: 'wall',
    hint: () => 'Tap two points to read the distance between them. Nothing is added to the plan.',
    showsSnap: () => true,
    reset: () => { pts = []; },
    up: (ctx, e) => {
      const p = ctx.wallSnap(e.w, null);
      pts = pts.length >= 2 ? [p] : [...pts, p];
      ctx.redraw();
    },
    paint: (_ctx, g, hover) => {
      const a = pts[0];
      const b = pts[1] ?? hover;
      if (a && b) measuredLine(g, a, b, { colour: COLOURS.vermillion, width: 1.5 });
    },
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
