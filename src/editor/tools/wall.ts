/** Wall: drag to draw one, or tap points to chain walls; tapping the last point again stops the chain. */
import { addWalls } from '../../draw/model';
import { COLOURS } from '../../draw/render';
import { rebuildPlan, uid } from '../../draw/tools';
import type { WorldPoint } from '../../types';
import { dist } from '../../utils/geo';
import { measuredLine } from '../paint';
import type { EditorTool } from '../types';

const MIN_WALL_M = 0.3;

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
      const add = (a: WorldPoint, b: WorldPoint) => ctx.edit((pl) => rebuildPlan(addWalls(pl, [{ id: uid('wall'), a, b }])), 'Add wall');
      if (dist(start, p) >= MIN_WALL_M) { add(start, p); chain = p; }
      else if (!chain) chain = p;
      else if (dist(chain, p) < MIN_WALL_M) chain = null;
      else { add(chain, p); chain = p; }
      ctx.redraw();
    },
    paint: (ctx, g, hover, start) => {
      const from = start ?? chain;
      if (!from || !hover) return;
      measuredLine(g, from, hover, { colour: COLOURS.ink, alpha: 0.5, width: Math.max(2, 0.2 * g.scale), angleDeg: ctx.snapResult()?.angleDeg });
    },
  };
}
