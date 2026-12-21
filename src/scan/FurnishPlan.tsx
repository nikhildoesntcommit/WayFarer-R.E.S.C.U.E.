import { forwardRef, useImperativeHandle, useMemo, useRef } from 'react';
import { BAR_PAD, PlanCanvas, type Gfx, type PlanCanvasHandle } from '../components/PlanCanvas';
import { movePoly } from '../draw/model';
import { renderPlan, scaleBar } from '../draw/render';
import { stepTurner } from '../editor/ContextMenu';
import type { Plan, WorldPoint } from '../types';
import { closestOnSegment, pointInPolygon } from '../utils/geo';
import { furnitureIndex, moveFurniture, turnFurniture, type Edit } from '../view3d/layout';

export interface FurnishPlanHandle { /** the plan point in the middle of the view */ centre: () => WorldPoint | null }

const cm5 = (v: number) => Math.round(v * 20) / 20;

/** The piece of furniture at a point, or the one a finger `tol` metres off was meant for. */
export function furnitureAt(plan: Plan, w: WorldPoint, tol: number): string | null {
  let best: { k: number; d: number } | null = null;
  plan.obstaclesWorld.forEach((o, k) => {
    if (o.length < 3) return;
    const d = pointInPolygon(w, o) ? 0 : Math.min(...o.map((a, i) => closestOnSegment(w, a, o[(i + 1) % o.length]!).d));
    if (d <= tol && (!best || d <= best.d)) best = { k, d };
  });
  const k = (best as { k: number } | null)?.k;
  return k === undefined ? null : plan.obstacleIds?.[k] ?? `obstacle-${k}`;
}

/** The room from above. Press a piece and drag it; a drag that starts on the floor moves the view, two fingers turn a piece. */
export const FurnishPlan = forwardRef<FurnishPlanHandle, {
  plan: Plan; picked: string | null; pick: (id: string | null) => void; run: (fn: (p: Plan) => Edit, label: string, key?: string) => void;
}>(function FurnishPlan({ plan, picked, pick, run }, ref) {
  const canvas = useRef<PlanCanvasHandle>(null);
  const view = useRef<Gfx | null>(null);
  const drag = useRef<{ id: string; from: WorldPoint; dx: number; dy: number } | null>(null);
  const twist = useMemo(() => stepTurner(15), []);
  useImperativeHandle(ref, () => ({ centre: () => (view.current ? view.current.s2w(view.current.width / 2, view.current.height / 2) : null) }), []);

  const paint = (g: Gfx) => {
    view.current = g;
    const d = drag.current, id = d?.id ?? picked, k = id ? furnitureIndex(plan, id) : -1;
    const shown = d ? { ...plan, obstaclesWorld: plan.obstaclesWorld.map((o, i) => (i === k ? movePoly(o, d.dx, d.dy) : o)) } : plan;
    renderPlan(g, shown, { clusters: false, hazards: false, dimensions: true, selectedId: k >= 0 ? `obstacle-${k}` : null });
    scaleBar(g);
  };
  const handlers = {
    onDown: (w: WorldPoint) => {
      const id = furnitureAt(plan, w, 10 / (view.current?.scale ?? 40));
      pick(id);
      if (!id) return false as const;
      drag.current = { id, from: w, dx: 0, dy: 0 };
      return undefined;
    },
    onMove: (w: WorldPoint) => {
      const d = drag.current;
      if (!d) return;
      d.dx = cm5(w.x - d.from.x);
      d.dy = cm5(w.y - d.from.y);
      canvas.current?.redraw();
    },
    onUp: () => {
      const d = drag.current;
      drag.current = null;
      if (d && (d.dx || d.dy)) run((p) => moveFurniture(p, d.id, d.dx, d.dy), 'Move furniture');
    },
    onCancel: () => { drag.current = null; },
    onTwist: (deg: number) => twist(deg, picked ? [picked] : [], ([id], step) => run((p) => turnFurniture(p, id!, step), 'Turn furniture', `turn:${id}`)),
  };
  return <PlanCanvas ref={canvas} paint={paint} handlers={handlers} initialFit={plan.buildingPerimeterWorld} fitPad={BAR_PAD} magnify={false} cursor="default" ariaLabel="The room from above. Press a piece of furniture to choose it, and drag it to move it." />;
});
