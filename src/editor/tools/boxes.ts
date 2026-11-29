/** The box tools: Room, Furniture, Stairs (slow floor), Hazard zone and Assembly area. */
import { addWalls, rectangleWalls } from '../../draw/model';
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

export const furniture = boxTool({
  id: 'furniture', text: 'Furniture', snap: 'grid', minSide: 0.3,
  hint: () => 'Drag a box where furniture or a fixed object stands: one block, or rows of desks with aisles.',
  tap: (ctx) => ctx.say('Drag a box where the furniture stands.'),
  made: (ctx, box) => ctx.open({ k: 'furniture', poly: box }),
});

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
