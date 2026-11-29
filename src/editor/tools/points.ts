/** Tools that place something at a point or on an exit: Hotspot, Fire, Block exit. */
import { pointInPolygon } from '../../utils/geo';
import { hitTest } from '../hit';
import type { EditorTool } from '../types';

export const hotspot: EditorTool = {
  id: 'hotspot', text: 'Hotspot', snap: 'grid',
  hint: () => 'Tap a point where extra people gather, such as a food stall.',
  up: (ctx, e) => {
    const cur = ctx.plan();
    if (!cur) return;
    if (!cur.buildingPerimeterWorld.length || !pointInPolygon(e.w, cur.buildingPerimeterWorld)) { ctx.say('Place a hotspot on the floor inside the building.'); return; }
    const existing = hitTest(cur, e.w, e.tol, false);
    if (existing?.type === 'hotspot') { ctx.open({ k: 'hotspotEdit', id: existing.id }); return; }
    const p = ctx.gridSnap(e.w);
    if (cur.wallsWorld.some((wp) => pointInPolygon(p, wp))) { ctx.say('That point is on a wall. Choose open floor.'); return; }
    ctx.open({ k: 'hotspotNew', at: p });
  },
};

export const fire: EditorTool = {
  id: 'fire', text: 'Fire', snap: 'grid',
  hint: () => 'Tap where the fire starts. People will avoid it.',
  up: (ctx, e) => {
    const cur = ctx.plan();
    if (!cur) return;
    if (!cur.buildingPerimeterWorld.length || !pointInPolygon(e.w, cur.buildingPerimeterWorld)) { ctx.say('Place the fire inside the building.'); return; }
    const existing = hitTest(cur, e.w, e.tol, false);
    if (existing?.type === 'hazard') { ctx.open({ k: 'hazTime', hk: 'fire_origin', editId: existing.id }); return; }
    ctx.open({ k: 'hazTime', hk: 'fire_origin', poly: [ctx.gridSnap(e.w)] });
  },
};

export const block: EditorTool = {
  id: 'block', text: 'Block exit', snap: 'grid',
  hint: () => 'Tap a final exit to put it out of use from a time you choose. Tap it again to change or remove the block.',
  up: (ctx, e) => {
    const cur = ctx.plan();
    if (!cur) return;
    const hit = hitTest(cur, e.w, e.tol, false);
    const d = hit?.type === 'door' ? cur.doors.find((x) => x.id === hit.id) : undefined;
    if (!d || !d.isExit) { ctx.say('Tap a final exit to block it at a time you choose.'); return; }
    const existing = cur.hazards.find((x) => x.kind === 'blocked_exit' && x.doorId === d.id);
    ctx.open({ k: 'hazTime', hk: 'blocked_exit', doorId: d.id, editId: existing?.id });
  },
};
