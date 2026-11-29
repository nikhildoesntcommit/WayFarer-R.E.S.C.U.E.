/** Tools that are a box dragged from one corner to the opposite one: room, furniture, stairs, hazard zone, assembly area. */
import { rectPoly } from '../../draw/model';
import { label as drawLabel } from '../../draw/render';
import type { WorldPoint, WorldPolygon } from '../../types';
import { dashed } from '../paint';
import type { EditorCtx, EditorTool, SnapKind, ToolId } from '../types';

export interface BoxSpec {
  id: ToolId;
  text: string;
  hint: EditorTool['hint'];
  snap: SnapKind;
  /** smallest side (m) a drag must have; anything smaller is a tap */
  minSide: number;
  /** a tap (or a box too small): explain, or open what was tapped */
  tap: (ctx: EditorCtx, w: WorldPoint) => void;
  made: (ctx: EditorCtx, box: WorldPolygon, a: WorldPoint, b: WorldPoint) => void;
}

export function boxTool(spec: BoxSpec): EditorTool {
  return {
    id: spec.id, text: spec.text, hint: spec.hint, snap: spec.snap,
    up: (ctx, e) => {
      const p = spec.snap === 'wall' ? ctx.wallSnap(e.w, null) : ctx.gridSnap(e.w);
      const a = e.start ?? p;
      if (Math.abs(p.x - a.x) < spec.minSide || Math.abs(p.y - a.y) < spec.minSide) { spec.tap(ctx, e.w); return; }
      spec.made(ctx, rectPoly(a, p), a, p);
    },
    paint: (_ctx, g, hover, start) => {
      if (!start || !hover) return;
      dashed(g, rectPoly(start, hover), true);
      drawLabel(g, `${Math.abs(hover.x - start.x).toFixed(1)} × ${Math.abs(hover.y - start.y).toFixed(1)} m`, { x: (start.x + hover.x) / 2, y: (start.y + hover.y) / 2 }, {});
    },
  };
}
