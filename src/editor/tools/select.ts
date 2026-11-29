/**
 * Select: tap to select (and open the inspector of things that have one); drag a corner, a wall, a door, furniture, a slow
 * zone, an area or one of its corners, a hotspot or a fire. Every move is computed from the plan as it was when the drag
 * began, so a drag never accumulates rounding, and the whole drag is one undo step.
 */
import { movePoly, moveVertex, moveWall, rectPoly, roomAt, slideDoor, snapPoint } from '../../draw/model';
import { roomId } from '../rooms';
import { idsInBox, translate } from '../../draw/selection';
import { dragDoorEnd, setWindowSpan, spanOf } from '../../draw/openings';
import { COLOURS } from '../../draw/render';
import { quickGeometry, rebuildPlan } from '../../draw/tools';
import { checkNewArea } from '../../marking/areas';
import type { Plan, WorldPoint } from '../../types';
import { dist } from '../../utils/geo';
import { hitTest } from '../hit';
import { dashed, handle } from '../paint';
import type { EditorCtx, EditorTool } from '../types';

type Drag =
  | { k: 'vertex'; from: WorldPoint }
  | { k: 'wall'; id: string }
  | { k: 'door'; id: string }
  | { k: 'obstacle'; index: number }
  | { k: 'zone'; id: string }
  | { k: 'area'; id: string }
  | { k: 'areaVertex'; id: string; index: number }
  | { k: 'hotspot'; id: string }
  | { k: 'fire'; id: string }
  /** EDIT-10: a press on one of several selected objects moves them all */
  | { k: 'group'; ids: string[] }
  /** EDIT-14: an end of the selected door, to resize it; a window, to slide it */
  | { k: 'doorEnd'; id: string; end: 'start' | 'end' }
  | { k: 'window'; id: string };

/** The name of each kind of drag as a command in the history (EDIT-03). */
const DRAG_NAMES: Record<Drag['k'], string> = {
  vertex: 'Move corner', wall: 'Move wall', door: 'Slide door', obstacle: 'Move furniture', zone: 'Move slow floor',
  area: 'Move people area', areaVertex: 'Reshape people area', hotspot: 'Move hotspot', fire: 'Move fire', group: 'Move selection',
  doorEnd: 'Resize door', window: 'Slide window',
};

/** What a press at `w` would grab. */
function grab(ctx: EditorCtx, cur: Plan, w: WorldPoint, tol: number): Drag | null {
  const many = ctx.selectedIds();
  if (many.length > 1) {
    const h = hitTest(cur, w, tol, ctx.mode === 'draw', ctx.mode === 'mark');
    if (h && many.includes(h.id)) return { k: 'group', ids: many };
  }
  const selDoor = cur.doors.find((d) => d.id === ctx.selectedId());
  if (selDoor) {
    if (dist(selDoor.startWorld, w) <= tol) return { k: 'doorEnd', id: selDoor.id, end: 'start' };
    if (dist(selDoor.endWorld, w) <= tol) return { k: 'doorEnd', id: selDoor.id, end: 'end' };
  }
  if (ctx.mode === 'draw') {
    for (const s of cur.wallSegments ?? []) for (const e of [s.a, s.b]) if (dist(e, w) <= tol) return { k: 'vertex', from: { ...e } };
  } else {
    const c = cur.clusters.find((x) => x.id === ctx.selectedId());
    if (c) for (let i = 0; i < c.polygonWorld.length; i++) if (dist(c.polygonWorld[i]!, w) <= tol) return { k: 'areaVertex', id: c.id, index: i };
  }
  const h = hitTest(cur, w, tol, ctx.mode === 'draw', ctx.mode === 'mark');
  if (!h) return null;
  switch (h.type) {
    case 'door': return { k: 'door', id: h.id };
    case 'window': return { k: 'window', id: h.id };
    case 'wall': return { k: 'wall', id: h.id };
    case 'obstacle': return { k: 'obstacle', index: Number(h.id.slice(9)) };
    case 'slow': return { k: 'zone', id: h.id };
    case 'zone': return { k: 'area', id: h.id };
    case 'hotspot': return { k: 'hotspot', id: h.id };
    default: return cur.hazards.find((x) => x.id === h.id)?.kind === 'fire_origin' ? { k: 'fire', id: h.id } : null;
  }
}

/** The plan as it would be with the drag applied to the plan the drag started from. */
function applyDrag(ctx: EditorCtx, what: Drag, o: Plan, start: WorldPoint, w: WorldPoint): Plan {
  const dx = w.x - start.x;
  const dy = w.y - start.y;
  const step = ctx.gridStep();
  const g = (v: number) => (step > 0 ? Math.round(v / step) * step : v);
  switch (what.k) {
    case 'vertex': {
      const joined = new Set((o.wallSegments ?? []).filter((s) => dist(s.a, what.from) < 0.02 || dist(s.b, what.from) < 0.02).map((s) => s.id));
      const r = snapPoint(o, w, { scale: ctx.scale(), grid: step, angle: false, ignorePoint: what.from, ignore: joined });
      ctx.setSnap(r);
      return moveVertex(o, what.from, r.p);
    }
    case 'wall': return moveWall(o, what.id, g(dx), g(dy));
    case 'door': return slideDoor(o, what.id, w);
    case 'obstacle': return { ...o, obstaclesWorld: o.obstaclesWorld.map((q, i) => (i === what.index ? movePoly(q, g(dx), g(dy)) : q)) };
    case 'zone': return { ...o, zones: (o.zones ?? []).map((z) => (z.id === what.id ? { ...z, polygonWorld: movePoly(z.polygonWorld, g(dx), g(dy)) } : z)) };
    case 'area': return { ...o, clusters: o.clusters.map((c) => (c.id === what.id ? { ...c, polygonWorld: movePoly(c.polygonWorld, g(dx), g(dy)) } : c)) };
    case 'areaVertex': return { ...o, clusters: o.clusters.map((c) => (c.id === what.id ? { ...c, polygonWorld: c.polygonWorld.map((q, i) => (i === what.index ? ctx.gridSnap(w) : q)) } : c)) };
    case 'hotspot': return { ...o, hotspots: (o.hotspots ?? []).map((h) => (h.id === what.id ? { ...h, at: { x: h.at.x + dx, y: h.at.y + dy } } : h)) };
    case 'fire': return { ...o, hazards: o.hazards.map((h) => (h.id === what.id && h.polygonWorld?.[0] ? { ...h, polygonWorld: [{ x: h.polygonWorld[0].x + dx, y: h.polygonWorld[0].y + dy }] } : h)) };
    case 'group': return translate(o, what.ids, g(dx), g(dy));
    case 'doorEnd': return dragDoorEnd(o, what.id, what.end, w);
    case 'window': {
      const win = (o.windows ?? []).find((x) => x.id === what.id);
      const sp = win ? spanOf(o, win) : null;
      if (!win || !sp) return o;
      const wall = (o.wallSegments ?? []).find((s) => s.id === win.wallId)!;
      const t = ((w.x - wall.a.x) * (wall.b.x - wall.a.x) + (w.y - wall.a.y) * (wall.b.y - wall.a.y)) / (sp.wallM || 1);
      return setWindowSpan(o, win.id, g(t - sp.widthM / 2), sp.widthM);
    }
  }
}

/** A tap: select, and open the inspector of things that have one. With Shift, add the object to the selection or take it out. */
function tap(ctx: EditorCtx, cur: Plan, w: WorldPoint, tol: number, shift: boolean): void {
  const h = hitTest(cur, w, tol, ctx.mode === 'draw', ctx.mode === 'mark');
  if (shift) {
    if (!h) return;
    const ids = ctx.selectedIds();
    ctx.setSelection(ids.includes(h.id) ? ids.filter((x) => x !== h.id) : [...ids, h.id]);
    return;
  }
  if (!h && ctx.mode === 'draw' && roomAt(cur, w)) { ctx.select(roomId(w)); return; } // EDIT-15: the room under the pointer
  ctx.select(h?.id ?? null);
  if (!h) return;
  if (h.type === 'wall') {
    const s = (cur.wallSegments ?? []).find((x) => x.id === h.id);
    if (s) ctx.setLength(dist(s.a, s.b).toFixed(2));
  } else if (h.type === 'door') ctx.open({ k: 'doorEdit', id: h.id });
  else if (h.type === 'zone') { if (ctx.mode === 'mark') ctx.open({ k: 'areaEdit', id: h.id }); }
  else if (h.type === 'hotspot') ctx.open({ k: 'hotspotEdit', id: h.id });
  else if (h.type === 'slow') ctx.open({ k: 'zoneEdit', id: h.id });
  else if (h.type === 'hazard') {
    const hz = cur.hazards.find((x) => x.id === h.id);
    if (hz) ctx.open(hz.kind === 'no_go_zone' ? { k: 'zoneHaz', editId: hz.id } : { k: 'hazTime', hk: hz.kind, editId: hz.id });
  }
}

export function selectTool(): EditorTool {
  let drag: { what: Drag; origin: Plan; start: WorldPoint; moved: boolean } | null = null;
  // EDIT-10: a drag that starts on empty floor draws a box; what lies wholly inside it is selected
  let box: { a: WorldPoint; b: WorldPoint; shift: boolean; moved: boolean } | null = null;
  return {
    id: 'select', text: 'Select', snap: 'none', cursor: 'default',
    hint: (ctx) => (ctx.mode === 'draw'
      ? 'Drag a corner to reshape, a wall to move it, a door to slide it, furniture to shift it. Tap to select; Delete removes.'
      : 'Drag an area, hotspot or fire to move it; drag the corners of a selected area to reshape it. Tap to edit.'),
    reset: () => { drag = null; box = null; },
    showsSnap: () => drag?.what.k === 'vertex',
    down: (ctx, e) => {
      const cur = ctx.plan();
      if (!cur) return;
      const what = grab(ctx, cur, e.w, Math.max(0.25, 12 / ctx.scale()));
      drag = what ? { what, origin: cur, start: e.w, moved: false } : null;
      box = what ? null : { a: e.w, b: e.w, shift: !!e.shift, moved: false };
    },
    move: (ctx, e) => {
      if (box) {
        box.b = e.w;
        if (dist(box.a, box.b) * ctx.scale() >= 6) box.moved = true;
        ctx.redraw();
        return true;
      }
      const d = drag;
      if (d) {
        if (!d.moved && dist(e.w, d.start) * ctx.scale() < 4) return true;
        if (!d.moved) { d.moved = true; ctx.pushUndo(d.origin, DRAG_NAMES[d.what.k]); }
        // cheap geometry while dragging; the full rebuild (outline, exits) happens on release
        ctx.preview(quickGeometry(applyDrag(ctx, d.what, d.origin, d.start, e.w)));
      }
      ctx.redraw();
      return true;
    },
    cancel: (ctx) => {
      if (drag?.moved) ctx.setPlan(drag.origin);
      drag = null;
      box = null;
    },
    up: (ctx, e) => {
      const cur = ctx.plan();
      const d = drag;
      const b = box;
      drag = null;
      box = null;
      ctx.setSnap(null);
      if (!cur) return;
      if (b?.moved) {
        const inside = idsInBox(cur, b.a, e.w, ctx.mode);
        ctx.setSelection(b.shift ? [...new Set([...ctx.selectedIds(), ...inside])] : inside);
        return;
      }
      if (!d?.moved) { tap(ctx, cur, e.w, e.tol, !!e.shift); return; }
      const next = applyDrag(ctx, d.what, d.origin, d.start, e.w);
      // an area dragged onto another one, or off the floor, goes back where it was
      if (d.what.k === 'area' || d.what.k === 'areaVertex') {
        const id = d.what.id;
        const moved = next.clusters.find((c) => c.id === id);
        const verdict = moved ? checkNewArea({ ...next, clusters: next.clusters.filter((c) => c.id !== id) }, moved.polygonWorld) : { ok: true as const };
        if (!verdict.ok) { ctx.say(verdict.reason); ctx.setPlan(d.origin); ctx.popUndo(); return; }
      }
      ctx.patchPlan(() => rebuildPlan(next));
    },
    // handles: every corner in the building editor, the corners of the selected area when marking
    paint: (ctx, g) => {
      const cur = ctx.plan();
      if (!cur) return;
      if (ctx.mode === 'draw' && g.scale > 6) for (const s of cur.wallSegments ?? []) { handle(g, s.a, COLOURS.inkSoft, 3); handle(g, s.b, COLOURS.inkSoft, 3); }
      const c = cur.clusters.find((x) => x.id === ctx.selectedId());
      if (c && ctx.mode === 'mark') for (const q of c.polygonWorld) handle(g, q, COLOURS.brass);
      const door = cur.doors.find((x) => x.id === ctx.selectedId());
      if (door) { handle(g, door.startWorld, COLOURS.brass, 5); handle(g, door.endWorld, COLOURS.brass, 5); }
      if (box?.moved) dashed(g, rectPoly(box.a, box.b), true);
    },
  };
}
