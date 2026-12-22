import { useState, type PointerEvent } from 'react';
import type { SimulationResult } from '../types';
import { niceTicks, timeTicks } from './charts';
import { useWidth } from './useWidth';

export interface HeroFact { text: string; tone?: 'good' | 'bad'; id?: string }

/** People out (or safe) over time: points of [seconds, people], rising. */
export interface Emptying {
  total: number;
  usual: [number, number][];
  worst?: [number, number][];
  /** a moment to mark on the time axis */
  mark?: { atS: number; label: string };
  hours?: boolean;
  /** what the people are by then: "out", "safe" */
  state: string;
}

const at = (line: [number, number][], t: number): number => {
  if (!line.length || t <= line[0]![0]) return line[0]?.[1] ?? 0;
  for (let i = 1; i < line.length; i++) { const [b, n] = line[i]!; if (t <= b) { const [a, m] = line[i - 1]!; return b > a ? m + ((n - m) * (t - a)) / (b - a) : n; } }
  return line[line.length - 1]![1];
};

/** The usual run, read off the curves of a building. */
export function emptyingOf(result: SimulationResult, targetS?: number): Emptying | null {
  const all = result.curves?.series.find((s) => s.id === 'all');
  if (!all || !Number.isFinite(result.p95) || !(all.meanTotal > 0)) return null;
  const bin = result.curves!.binS;
  const everyone = result.remaining + result.casualties === 0;
  const line = (a: ArrayLike<number>, end: number): [number, number][] => {
    const pts: [number, number][] = [[0, 0]];
    for (let b = 0; (b + 1) * bin < end; b++) pts.push([(b + 1) * bin, a[b] ?? 0]);
    pts.push([end, everyone ? all.meanTotal : Math.max(pts[pts.length - 1]![1], a[Math.min(a.length - 1, Math.ceil(end / bin))] ?? 0)]);
    return pts;
  };
  return { total: all.meanTotal, usual: line(all.p50, result.p50), worst: line(all.p05, result.p95), state: 'out', ...(targetS ? { mark: { atS: targetS, label: 'Target' } } : {}) };
}

/** A region's: `completionTimes` holds evenly spaced quantiles of when people are safe. */
export function regionEmptying(result: SimulationResult, dangerS?: number): Emptying | null {
  const q = result.completionTimes, safe = result.evacuated / Math.max(1, result.runs);
  if (q.length < 10 || !(safe > 0)) return null;
  const step = Math.max(1, Math.floor(q.length / 200));
  const usual: [number, number][] = [[0, 0]];
  // the last few in a thousand can take days; the headline is about 95 in 100, so the drawing stops soon after
  for (let i = 0; i < q.length * 0.985; i += step) if (Number.isFinite(q[i]!)) usual.push([q[i]!, ((i + 1) / q.length) * safe]);
  return { total: safe, usual, hours: true, state: 'safe', ...(dangerS ? { mark: { atS: dangerS, label: 'Danger arrives' } } : {}) };
}

function EmptyingChart({ e }: { e: Emptying }) {
  const [ref, W] = useWidth<SVGSVGElement>();
  const [hover, setHover] = useState<number | null>(null);
  const H = W < 420 ? 190 : 230, L = 6, R = 14, T = 26, B = 28;
  const last = Math.max(e.usual[e.usual.length - 1]![0], e.worst?.[e.worst.length - 1]?.[0] ?? 0, e.mark ? Math.min(e.mark.atS, 1.6 * e.usual[e.usual.length - 1]![0]) : 0);
  const span = last * 1.03;
  const X = (t: number) => L + (t / span) * (W - L - R), Y = (n: number) => H - B - (Math.min(n, e.total) / e.total) * (H - T - B);
  const pts = (l: [number, number][]) => l.map(([t, n]) => `${X(t).toFixed(1)},${Y(n).toFixed(1)}`).join(' ');
  const ticks = e.hours ? { at: niceTicks(span / 3600, W < 420 ? 4 : 6).map((h) => h * 3600), label: (s: number) => `${Math.round(s / 360) / 10} h` } : timeTicks(span);
  const u = e.usual[e.usual.length - 1]!, w = e.worst?.[e.worst.length - 1];
  const say = (s: number) => (e.hours ? `${(s / 3600).toFixed(1)} h` : s < 120 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`);
  const move = (ev: PointerEvent<SVGSVGElement>) => { const b = ev.currentTarget.getBoundingClientRect(); setHover(Math.max(0, Math.min(span, ((ev.clientX - b.left - L) / (W - L - R)) * span))); };
  const n = (v: number) => Math.round(v).toLocaleString('en-IN');
  // the two end labels stand apart, or share the room there is
  const close = w && X(w[0]) - X(u[0]) < 100;
  const marked = e.mark && e.mark.atS <= span ? e.mark : null;
  return (
    <figure className="rh-figure">
      <svg ref={ref} className="rh-curve" height={H} role="img" aria-label={`People ${e.state} over time. Usually the last are ${e.state} after ${say(u[0])}${w ? `, in the worst case after ${say(w[0])}` : ''}.`} data-testid="hero-curve"
        onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)}>
        <line x1={L} x2={W - R} y1={Y(0)} y2={Y(0)} className="rh-axis" />
        {ticks.at.filter((t) => t > 0 && X(t) < W - 18).map((t) => <text key={t} x={X(t)} y={H - 8} textAnchor="middle">{ticks.label(t)}</text>)}
        {marked ? <g><line x1={X(marked.atS)} x2={X(marked.atS)} y1={T - 6} y2={Y(0)} className="rh-mark" /><text x={X(marked.atS) + (X(marked.atS) > W - 130 ? -6 : 6)} y={Y(e.total * 0.12)} textAnchor={X(marked.atS) > W - 130 ? 'end' : 'start'}>{marked.label}</text></g> : null}
        <polygon points={`${pts(e.usual)} ${X(u[0]).toFixed(1)},${Y(0)}`} className="rh-fill" />
        {e.worst ? <polyline points={pts(e.worst)} className="rh-worst" /> : null}
        <polyline points={pts(e.usual)} className="rh-usual" />
        <circle cx={X(u[0])} cy={Y(u[1])} r={5} className="rh-dot usual" />
        {w ? <circle cx={X(w[0])} cy={Y(w[1])} r={5} className="rh-dot worst" /> : null}
        {w ? <><text x={close ? Math.min(X(u[0]) + 4, W - 104) : X(u[0])} y={T - 11} textAnchor="end" className="rh-tag">Usual</text><text x={W - 2} y={T - 11} textAnchor="end" className="rh-tag">Worst case</text></> : null}
        {hover !== null ? <g className="rh-cross"><line x1={X(hover)} x2={X(hover)} y1={T} y2={Y(0)} /><circle cx={X(hover)} cy={Y(at(e.usual, hover))} r={4.5} /></g> : null}
      </svg>
      <figcaption className="rh-read" aria-live="off">{hover === null ? `People ${e.state} over time` : <><strong>{say(hover)}</strong> {n(at(e.usual, hover))} of {n(e.total)} {e.state}{e.worst ? `, ${n(at(e.worst, hover))} in the worst case` : ''}</>}</figcaption>
    </figure>
  );
}

/** The answer: one time, the worst case beside it, and what has to be known with them. */
export function ResultHero({ lead, usual, worst, worstLabel = 'Worst case', facts, emptying }: { lead: string; usual: string; worst: string; worstLabel?: string; facts: HeroFact[]; emptying: Emptying | null }) {
  return (
    <section className={`result-hero${emptying ? '' : ' plain'}`} aria-label="The answer" data-testid="result-hero">
      <div className="rh-main">
        <p className="rh-lead">{lead}</p>
        <p className="rh-big" data-testid="hero-typical">{usual}</p>
        <p className="rh-worst-line"><span>{worstLabel}</span> <strong data-testid="p95">{worst}</strong></p>
        <ul className="rh-facts">{facts.map((f) => <li key={f.text} className={f.tone} data-testid={f.id}>{f.text}</li>)}</ul>
      </div>
      {emptying ? <EmptyingChart e={emptying} /> : null}
    </section>
  );
}
