import type { Places } from '../insights/places';
import { midOf } from '../insights/places';
import type { Door, Plan, WorldPoint } from '../types';
import { peopleSources } from '../utils/sources';

/** A small plan with the names the advice uses, and where the app would put one more exit. */
export function PlanSketch({ plan, places, extra }: { plan: Plan; places: Places; extra?: Door }) {
  const pts = [...plan.buildingPerimeterWorld, ...plan.wallsWorld.flat()];
  const x0 = Math.min(...pts.map((p) => p.x)), x1 = Math.max(...pts.map((p) => p.x)), y0 = Math.min(...pts.map((p) => p.y)), y1 = Math.max(...pts.map((p) => p.y));
  const W = 600, pad = 34;
  const s = Math.min((W - 2 * pad) / Math.max(1, x1 - x0), 300 / Math.max(1, y1 - y0));
  const w = (x1 - x0) * s + 2 * pad, h = (y1 - y0) * s + 2 * pad;
  const X = (p: WorldPoint) => pad + (p.x - x0) * s, Y = (p: WorldPoint) => pad + (y1 - p.y) * s;
  const poly = (v: WorldPoint[]) => v.map((p) => `${X(p).toFixed(1)},${Y(p).toFixed(1)}`).join(' ');
  const centre = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  const tag = (d: Pick<Door, 'startWorld' | 'endWorld'>, text: string, cls: string) => {
    const m = midOf(d);
    const upright = Math.abs(d.endWorld.x - d.startWorld.x) < Math.abs(d.endWorld.y - d.startWorld.y);
    const x = X(m) + (upright ? (m.x < centre.x ? -14 : 14) : 0), y = Y(m) + (upright ? 0 : m.y < centre.y ? 16 : -16);
    return <text x={x} y={y} className={cls} textAnchor="middle" dominantBaseline="central" transform={upright ? `rotate(-90 ${x} ${y})` : undefined}>{text}</text>;
  };
  const bar = (d: Pick<Door, 'startWorld' | 'endWorld'>, cls: string) => <line x1={X(d.startWorld)} y1={Y(d.startWorld)} x2={X(d.endWorld)} y2={Y(d.endWorld)} className={cls} />;
  const exits = plan.doors.filter((d) => d.isExit);
  return (
    <svg className="plan-sketch" viewBox={`0 0 ${w.toFixed(0)} ${h.toFixed(0)}`} role="img" aria-label={`Plan with ${exits.map((d) => places.full(d.id)).join(', ')}${extra ? `, and the place for a new exit ${places.where(extra)}` : ''}`} data-testid="plan-sketch">
      {plan.obstaclesWorld.map((o, k) => <polygon key={k} points={poly(o)} className="ps-thing" />)}
      {plan.wallsWorld.map((o, k) => <polygon key={k} points={poly(o)} className="ps-wall" />)}
      {plan.doors.filter((d) => !d.isExit).map((d) => <g key={d.id}>{bar(d, 'ps-gap')}</g>)}
      {exits.map((d) => <g key={d.id}>{bar(d, 'ps-gap')}{bar(d, 'ps-exit')}{tag(d, places.exit[d.id] ?? 'Exit', 'ps-exit-name')}</g>)}
      {extra ? <g>{bar(extra, 'ps-gap')}{bar(extra, 'ps-new')}{tag(extra, 'New exit?', 'ps-new-name')}</g> : null}
      {peopleSources(plan).filter((a) => a.people > 0).map((a) => {
        const c = { x: a.polygonWorld.reduce((t, p) => t + p.x, 0) / a.polygonWorld.length, y: a.polygonWorld.reduce((t, p) => t + p.y, 0) / a.polygonWorld.length };
        return <text key={a.id} x={X(c)} y={Y(c)} className="ps-area" textAnchor="middle" dominantBaseline="central">{a.label}</text>;
      })}
    </svg>
  );
}
