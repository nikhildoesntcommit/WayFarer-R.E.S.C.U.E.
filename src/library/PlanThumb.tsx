import { useMemo } from 'react';
import type { Plan } from '../types';

/** A small drawing of a plan's walls and exits for the library (no canvas, so a long list stays cheap). */
export function PlanThumb({ plan, size = 96 }: { plan: Plan; size?: number }) {
  const view = useMemo(() => {
    const segs = (plan.wallSegments ?? []).map((s) => [s.a.x, s.a.y, s.b.x, s.b.y] as const);
    const pts = segs.length ? segs.flatMap((s) => [[s[0], s[1]], [s[2], s[3]]]) : plan.buildingPerimeterWorld.map((p) => [p.x, p.y]);
    if (pts.length === 0) return null;
    const xs = pts.map((p) => p[0]!); const ys = pts.map((p) => p[1]!);
    const x0 = Math.min(...xs); const y0 = Math.min(...ys);
    const w = Math.max(1, Math.max(...xs) - x0); const h = Math.max(1, Math.max(...ys) - y0);
    const k = (size - 8) / Math.max(w, h);
    const X = (x: number) => 4 + (x - x0) * k + ((size - 8) - w * k) / 2;
    const Y = (y: number) => size - 4 - (y - y0) * k - ((size - 8) - h * k) / 2;
    const walls = segs.length
      ? segs.map((s) => `M${X(s[0]).toFixed(1)},${Y(s[1]).toFixed(1)}L${X(s[2]).toFixed(1)},${Y(s[3]).toFixed(1)}`).join('')
      : `M${plan.buildingPerimeterWorld.map((p) => `${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join('L')}Z`;
    const exits = plan.doors.filter((d) => d.isExit).map((d) => `M${X(d.startWorld.x).toFixed(1)},${Y(d.startWorld.y).toFixed(1)}L${X(d.endWorld.x).toFixed(1)},${Y(d.endWorld.y).toFixed(1)}`).join('');
    return { walls, exits };
  }, [plan, size]);
  return (
    <svg className="plan-thumb" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      {view ? <><path d={view.walls} className="thumb-wall" /><path d={view.exits} className="thumb-exit" /></> : <text x={size / 2} y={size / 2} textAnchor="middle" className="thumb-empty">empty</text>}
    </svg>
  );
}
