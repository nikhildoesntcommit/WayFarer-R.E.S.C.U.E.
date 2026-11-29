/** The box tools: Room, Furniture, Stairs (slow floor), Hazard zone and Assembly area. */
import { addObstacles, addWalls, rectangleWalls } from '../../draw/model';
import { polygonArea } from '../../utils/geo';
import type { WorldPoint } from '../../types';
import { dashed } from '../paint';
import type { EditorCtx, EditorTool } from '../types';
import { splitAtJunctions } from '../../draw/junctions';
import { rebuildPlan, uid } from '../../draw/tools';
import { pointInPolygon } from '../../utils/geo';
import { boxTool } from './box';

export const room = boxTool({
  id: 'room', text: 'Room', snap: 'wall', minSide: 1,
  hint: () => 'Drag from one corner of a room to the opposite corner: four walls at once. Rooms can share walls.',
  tap: (ctx) => ctx.say('Drag from one corner of the room to the opposite corner (at least 1 m each way).'),
  made: (ctx, _box, a, b) => ctx.edit((pl) => rebuildPlan(splitAtJunctions(addWalls(pl, rectangleWalls(a, b, () => uid('wall'))), () => uid('wall'))), 'Add room'),
});

const furnitureBox = boxTool({
  id: 'furniture', text: 'Furniture', snap: 'grid', minSide: 0.3,
  hint: () => 'Drag a box where furniture or a fixed object stands: one block, or rows of desks, seats or benches from the library.',
  tap: (ctx) => ctx.say('Drag a box where the furniture stands.'),
  made: (ctx, box) => ctx.open({ k: 'furniture', poly: box }),
});

/** EDIT-16: furniture as a dragged box (filled from the library), or as a polygon of any shape tapped corner by corner. */
export function furnitureTool(): EditorTool {
  let mode: 'box' | 'poly' = 'box';
  let pts: WorldPoint[] = [];
  const finish = (ctx: EditorCtx) => {
    if (pts.length >= 3 && Math.abs(polygonArea(pts)) > 0.01) {
      const poly = pts;
      ctx.edit((p) => addObstacles(p, [poly], 'Fixture', () => uid('obstacle')), 'Add furniture');
    }
    pts = [];
    ctx.refresh();
    ctx.redraw();
  };
  return {
    ...furnitureBox,
    hint: (ctx) => (mode === 'box' ? furnitureBox.hint(ctx) : 'Tap the corners of the object, then tap the first corner again (or Finish).'),
    reset: () => { pts = []; },
    up: (ctx, e) => {
      if (mode === 'box') { furnitureBox.up!(ctx, e); return; }
      const p = ctx.gridSnap(e.w);
      if (pts.length >= 3 && Math.hypot(pts[0]!.x - p.x, pts[0]!.y - p.y) < Math.max(0.3, 12 / ctx.scale())) { finish(ctx); return; }
      pts = [...pts, p];
      ctx.refresh();
      ctx.redraw();
    },
    paint: (ctx, g, hover, start) => {
      if (mode === 'box') { furnitureBox.paint?.(ctx, g, hover, start); return; }
      if (pts.length) dashed(g, hover ? [...pts, hover] : pts, false);
    },
    bar: (ctx) => (
      <>
        <span className="seg" role="group" aria-label="Shape of the furniture">
          {(['box', 'poly'] as const).map((k) => (
            <button key={k} className={`btn small${mode === k ? ' active' : ''}`} data-testid={`furn-mode-${k}`} onClick={() => { mode = k; pts = []; ctx.refresh(); ctx.redraw(); }}>{k === 'box' ? 'Box or rows' : 'Polygon'}</button>
          ))}
        </span>
        {mode === 'poly' && pts.length > 0 ? <button className="btn small primary" disabled={pts.length < 3} onClick={() => finish(ctx)} data-testid="furn-finish">Finish</button> : null}
      </>
    ),
  };
}

export const stairs = boxTool({
  id: 'stairs', text: 'Stairs', snap: 'grid', minSide: 0.3,
  hint: () => 'Drag a box over stairs, a ramp or rows of fixed seats. People cross it more slowly.',
  tap: (ctx) => ctx.say('Drag a box over the stairs or slow floor.'),
  made: (ctx, box) => ctx.open({ k: 'zoneNew', poly: box }),
});

export const nogo = boxTool({
  id: 'nogo', text: 'Hazard zone', snap: 'grid', minSide: 0.3,
  hint: () => 'Drag a box over floor that closes, slows people or becomes dangerous at a time you choose. Tap a zone to edit it.',
  // a tap on an existing zone edits it
  tap: (ctx, w) => {
    const hz = ctx.plan()?.hazards.find((x) => x.kind === 'no_go_zone' && x.polygonWorld && pointInPolygon(w, x.polygonWorld));
    if (hz) ctx.open({ k: 'zoneHaz', editId: hz.id });
    else ctx.say('Drag a box over the floor that closes, slows people or becomes dangerous.');
  },
  made: (ctx, box) => ctx.open({ k: 'zoneHaz', poly: box }),
});

export const assembly = boxTool({
  id: 'assembly', text: 'Assembly', snap: 'grid', minSide: 0.5,
  hint: () => 'Drag a box outside the building where people gather once they are out. Tap one to rename it, set its capacity or remove it.',
  tap: (ctx, w) => {
    const a = (ctx.plan()?.assemblyAreas ?? []).find((x) => pointInPolygon(w, x.polygonWorld));
    if (a) ctx.open({ k: 'assembly', editId: a.id });
    else ctx.say('Drag a box outside the building where people gather.');
  },
  made: (ctx, box) => ctx.open({ k: 'assembly', poly: box }),
});
