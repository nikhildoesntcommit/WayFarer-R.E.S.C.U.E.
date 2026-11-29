/** Door (Draw step) and Exit (Mark step): tap a wall to place one, tap one to edit it. Exits only go in the outer wall. */
import { nearestSegment, placeDoor } from '../../draw/tools';
import { isFinalExitDoor } from '../../utils/exits';
import { doorWallThickness } from '../../draw/walls';
import { hitTest } from '../hit';
import type { EditorTool } from '../types';

export function doorTool(asExit: boolean): EditorTool {
  return {
    id: asExit ? 'exit' : 'door', text: asExit ? 'Exit' : 'Door', snap: 'grid',
    hint: () => (asExit ? 'Tap the OUTER wall to place a final exit. Tap an exit to change its width.' : 'Tap a wall to place a door. Tap a door to edit it. Use Select to slide it along the wall.'),
    up: (ctx, e) => {
      const cur = ctx.plan();
      if (!cur) return;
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
