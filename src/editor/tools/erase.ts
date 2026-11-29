/** Eraser (Draw step: doors, walls, furniture, slow floor) and Erase (Mark step: exits' blocks, areas, hotspots, hazards). */
import { hitTest, objectName, withoutObject } from '../hit';
import type { EditorTool } from '../types';

export const erase: EditorTool = {
  id: 'erase', text: 'Eraser', snap: 'grid',
  hint: (ctx) => (ctx.mode === 'draw' ? 'Tap a door, a wall, furniture or stairs to remove it.' : 'Tap an exit, area, hotspot, fire or hazard zone to delete it. On a blocked exit the first tap removes the block.'),
  up: (ctx, e) => {
    const cur = ctx.plan();
    if (!cur) return;
    const h = hitTest(cur, e.w, e.tol, ctx.mode === 'draw', ctx.mode === 'mark');
    if (!h) return;
    // a blocked exit: the first tap of the eraser removes the block, not the exit
    const blockId = h.type === 'door' && ctx.mode === 'mark' ? cur.hazards.find((x) => x.kind === 'blocked_exit' && x.doorId === h.id)?.id : undefined;
    ctx.edit((pl) => withoutObject(pl, blockId ?? h.id), blockId ? 'Remove block' : `Erase ${objectName(cur, h.id)}`);
  },
};

/** The Mark step labels the same tool "Erase". */
export const eraseMark: EditorTool = { ...erase, text: 'Erase' };

export const pan: EditorTool = {
  id: 'pan', text: 'Pan', snap: 'none', cursor: 'grab',
  hint: () => 'Drag to move the view. Pinch or scroll to zoom.',
};
