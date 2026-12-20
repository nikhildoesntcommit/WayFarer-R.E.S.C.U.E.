import type { SimulationResult } from '../types';

export interface HeroFact { text: string; tone?: 'good' | 'bad'; id?: string }

/** How the building empties: the usual run as a filled curve, the worst case as a dashed one. */
function Emptying({ result }: { result: SimulationResult }) {
  const all = result.curves?.series.find((s) => s.id === 'all');
  if (!all || !Number.isFinite(result.p95) || !(all.meanTotal > 0)) return null;
  const W = 560, H = 230, L = 8, R = 14, T = 34, B = 26;
  const bin = result.curves!.binS;
  const span = result.p95 * 1.04;
  const X = (t: number) => L + (t / span) * (W - L - R);
  const Y = (n: number) => H - B - (Math.min(n, all.meanTotal) / all.meanTotal) * (H - T - B);
  const at = (a: ArrayLike<number>, t: number) => { const k = t / bin; const i = Math.floor(k); const p = i > 0 ? a[Math.min(a.length, i) - 1]! : 0, q = a[Math.min(a.length - 1, i)]!; return p + (q - p) * (k - i); };
  const line = (a: ArrayLike<number>, end: number) => {
    const pts = [`${X(0)},${Y(0)}`];
    for (let b = 0; (b + 1) * bin < end; b++) pts.push(`${X((b + 1) * bin).toFixed(1)},${Y(a[b] ?? 0).toFixed(1)}`);
    pts.push(`${X(end).toFixed(1)},${Y(Math.max(at(a, end), result.remaining + result.casualties > 0 ? 0 : all.meanTotal)).toFixed(1)}`);
    return pts;
  };
  const usual = line(all.p50, result.p50), worst = line(all.p05, result.p95);
  const end = (p: string[]) => p[p.length - 1]!.split(',').map(Number) as [number, number];
  const [ux, uy] = end(usual), [wx, wy] = end(worst);
  const ticks = [0.25, 0.5, 0.75].map((f) => Math.round((result.p95 * f) / 5) * 5);
  return (
    <svg className="rh-curve" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`People out over time. Usually all are out after ${Math.round(result.p50)} seconds, in the worst case after ${Math.round(result.p95)}.`} data-testid="hero-curve">
      <line x1={L} x2={W - R} y1={Y(0)} y2={Y(0)} className="rh-axis" />
      {[...new Set(ticks)].filter((t) => t > 0).map((t) => <text key={t} x={X(t)} y={H - 8} textAnchor="middle">{t} s</text>)}
      <polygon points={`${usual.join(' ')} ${ux},${Y(0)}`} className="rh-fill" />
      <polyline points={worst.join(' ')} className="rh-worst" />
      <polyline points={usual.join(' ')} className="rh-usual" />
      <circle cx={ux} cy={uy} r={5} className="rh-dot usual" />
      <circle cx={wx} cy={wy} r={5} className="rh-dot worst" />
      <text x={Math.min(ux + 22, W - 124)} y={Math.min(uy, wy) - 14} textAnchor="end" className="rh-tag">Usual</text>
      <text x={W - 4} y={Math.min(uy, wy) - 14} textAnchor="end" className="rh-tag">Worst case</text>
    </svg>
  );
}

/** The answer: one time, the worst case beside it, and what has to be known with them. */
export function ResultHero({ lead, usual, worst, facts, result }: { lead: string; usual: string; worst: string; facts: HeroFact[]; result: SimulationResult }) {
  return (
    <section className="result-hero" aria-label="The answer" data-testid="result-hero">
      <div className="rh-main">
        <p className="rh-lead">{lead}</p>
        <p className="rh-big" data-testid="hero-typical">{usual}</p>
        <p className="rh-worst-line"><span>Worst case</span> <strong data-testid="p95">{worst}</strong></p>
        <ul className="rh-facts">{facts.map((f) => <li key={f.text} className={f.tone} data-testid={f.id}>{f.text}</li>)}</ul>
      </div>
      <Emptying result={result} />
    </section>
  );
}
