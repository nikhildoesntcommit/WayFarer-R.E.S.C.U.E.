/** Area: where people are when the alarm sounds, as a rectangle, a polygon, or a whole room in one tap. */
import { rectPoly, roomAt } from '../../draw/model';
import { COLOURS, label as drawLabel } from '../../draw/render';
import { dist } from '../../utils/geo';
import { dashed } from '../paint';
import type { AreaShape, EditorTool } from '../types';

const SHAPES: { k: AreaShape; text: string }[] = [{ k: 'rect', text: 'Rectangle' }, { k: 'poly', text: 'Polygon' }, { k: 'room', text: 'Whole room' }];

export const area: EditorTool = {
  id: 'area', text: 'Area', snap: 'grid',
  hint: (ctx) => {
    const s = ctx.areaShape();
    return s === 'rect' ? 'Drag a rectangle over the floor where people are when the alarm sounds. Areas must not overlap.'
      : s === 'room' ? 'Tap inside a room: the whole room becomes a people area, and the app suggests how many people fit.'
        : 'Tap the corners of the area, then tap the first corner again (or Finish). Edges must not cross.';
  },
  up: (ctx, e) => {
    const cur = ctx.plan();
    if (!cur) return;
    const shape = ctx.areaShape();
    if (shape === 'room') {
      const room = roomAt(cur, e.w);
      if (!room) ctx.say('Tap on open floor inside a room.');
      else ctx.submitArea(room.polygon, room.areaM2, e.w);
      return;
    }
    const p = ctx.gridSnap(e.w);
    if (shape === 'rect') {
      // drag a rectangle; a plain tap does nothing but explain
      const a = e.start ?? p;
      if (Math.abs(p.x - a.x) < 0.5 || Math.abs(p.y - a.y) < 0.5) {
        ctx.say('Drag from one corner to the opposite corner. Switch to Polygon for other shapes, or Whole room to fill a room with one tap.');
        return;
      }
      ctx.submitArea(rectPoly(a, p));
      return;
    }
    const poly = ctx.poly();
    if (poly.length >= 3 && dist(poly[0]!, p) < Math.max(0.4, 14 / ctx.scale())) { ctx.submitArea(poly); return; }
    ctx.setPoly((q) => [...q, p]);
  },
  paint: (ctx, g, hover, start) => {
    const shape = ctx.areaShape();
    if (shape === 'rect' && start && hover) {
      dashed(g, rectPoly(start, hover), true);
      drawLabel(g, `${Math.abs(hover.x - start.x).toFixed(1)} × ${Math.abs(hover.y - start.y).toFixed(1)} m`, { x: (start.x + hover.x) / 2, y: (start.y + hover.y) / 2 }, {});
    }
    const poly = ctx.poly();
    if (shape === 'poly' && poly.length > 0) {
      dashed(g, hover ? [...poly, hover] : poly, false);
      poly.forEach((q, i) => {
        const s = g.w2s(q);
        g.ctx.fillStyle = i === 0 ? COLOURS.ink : COLOURS.brass;
        g.ctx.fillRect(s.x - 3, s.y - 3, 6, 6);
      });
    }
  },
  bar: (ctx) => {
    const poly = ctx.poly();
    const clear = () => { ctx.setPoly(() => []); ctx.redraw(); };
    return (
      <>
        <span className="seg" role="group" aria-label="Area shape">
          {SHAPES.map(({ k, text }) => (
            <button key={k} className={`btn small${ctx.areaShape() === k ? ' active' : ''}`} onClick={() => { clear(); ctx.setAreaShape(k); }} data-testid={`shape-${k}`}>{text}</button>
          ))}
        </span>
        {ctx.areaShape() === 'poly' && poly.length > 0 ? (
          <span className="seg">
            <button className="btn small primary" disabled={poly.length < 3} onClick={() => ctx.submitArea(poly)} data-testid="finish-poly">Finish</button>
            <button className="btn small" onClick={clear}>Cancel</button>
          </span>
        ) : null}
      </>
    );
  },
};
