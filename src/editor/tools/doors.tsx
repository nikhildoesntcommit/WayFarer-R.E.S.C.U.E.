/** Door (Draw step) and Exit (Mark step): tap a wall to place one, tap one to edit it. Exits only go in the outer wall. */
import { nearestSegment, placeDoor, rebuildPlan } from '../../draw/tools';
import { placeWindow } from '../../draw/openings';
import { isFinalExitDoor } from '../../utils/exits';
import { doorWallThickness } from '../../draw/walls';
import { hitTest } from '../hit';
import type { EditorTool } from '../types';

export function doorTool(asExit: boolean): EditorTool {
  // EDIT-14: in the building layer the tool places doors or windows
  let what: 'door' | 'window' = 'door';
  return {
    id: asExit ? 'exit' : 'door', text: asExit ? 'Exit' : 'Door', snap: 'grid',
    hint: () => (asExit ? 'Tap the OUTER wall to place a final exit. Tap an exit to change its width.'
      : what === 'window' ? 'Tap a wall to put a 1.2 m window in it (people cannot pass a window). Select it to change its width or place.'
        : 'Tap a wall to place a door. Tap a door to edit it. Use Select to slide it along the wall or drag its ends.'),
    bar: asExit ? undefined : (ctx) => (
      <span className="seg" role="group" aria-label="Door or window">
        {(['door', 'window'] as const).map((k) => (
          <button key={k} className={`btn small${what === k ? ' active' : ''}`} data-testid={`opening-${k}`} onClick={() => { what = k; ctx.refresh(); }}>{k === 'door' ? 'Door' : 'Window'}</button>
        ))}
      </span>
    ),
    up: (ctx, e) => {
      const cur = ctx.plan();
      if (!cur) return;
      if (!asExit && what === 'window') {
        const nearW = nearestSegment(cur, e.w, Math.max(0.5, 18 / ctx.scale()));
        if (!nearW) { ctx.say('Tap on a wall to place a window.'); return; }
        ctx.edit((p) => rebuildPlan(placeWindow(p, nearW.segment.id, nearW.point)), 'Add window');
        return;
      }
      const onDoor = hitTest(cur, e.w, e.tol, false);
      if (onDoor?.type === 'door') { ctx.open({ k: 'doorEdit', id: onDoor.id }); return; }
      const near = nearestSegment(cur, e.w, Math.max(0.5, 18 / ctx.scale()));
      if (!near) { ctx.say('Tap on a wall to place a door.'); return; }
      if (asExit) {
        // final exits only exist in the outer wall: refuse a wall that has the building on both sides
        const probe = placeDoor(cur, near.segment.id, near.point, 1);
        if (!probe || !isFinalExitDoor(probe, cur.buildingPerimeterWorld, doorWallThickness(cur, near.segment.id))) {
          ctx.say(ctx.lastValidation()?.perimeterClosed
            ? 'That wall is inside the building. Final exits sit in the outer wall; doors between rooms belong in the Draw step.'
            : 'Close the outer wall first, then place the exit in it.');
          return;
        }
      }
      ctx.open({ k: 'door', segmentId: near.segment.id, at: near.point, exit: asExit });
    },
  };
}
