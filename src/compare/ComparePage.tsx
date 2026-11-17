import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PlanCanvas, type Gfx, type PlanCanvasHandle } from '../components/PlanCanvas';
import { renderPlan, scaleBar } from '../draw/render';
import { getMeta, getResult } from '../persistence/library';
import type { StoredResult } from '../persistence/db';
import { LineBandChart } from '../results/charts';
import { resampleCurve } from '../engine/curves';
import { useApp } from '../store';
import { isCurrent } from '../uq/manifest';
import { pairedComparison } from '../uq/paired';
import { column, trialTable } from '../uq/table';
import { boundingBox } from '../utils/geo';
import { effectSentences, planChanges } from './planDiff';

const fmtT = (s: number) => (!Number.isFinite(s) ? '—' : s < 120 ? `${Math.round(s)} s` : `${(s / 60).toFixed(1)} min`);
const sign = (v: number, f: (x: number) => string) => {
  const t = f(Math.abs(v));
  return /^0(\.0+)?( |$)/.test(t) ? '±0' : `${v > 0 ? '+' : '−'}${t}`;
};

/** Trial outcome by trial index, so that trial k of A meets trial k of B (common random numbers). */
function byTrial(s: StoredResult): Map<number, number> {
  const t = trialTable(s.result);
  const out = new Map<number, number>();
  if (!t) return out;
  const idx = column(t, 'trial');
  const last = column(t, 'lastOut');
  idx.forEach((k, i) => out.set(k, last[i]!));
  return out;
}

/** RES-07: two stored results side by side, with paired differences, a difference map and what changed. */
export function ComparePage() {
  const [params] = useSearchParams();
  const hydrated = useApp((s) => s.hydrated);
  const [pair, setPair] = useState<{ a: StoredResult; b: StoredResult; names: [string, string] } | null | undefined>(undefined);

  useEffect(() => {
    if (!hydrated) return;
    const a = params.get('a');
    const b = params.get('b');
    if (!a || !b) { setPair(null); return; }
    Promise.all([getResult(a), getResult(b)]).then(async ([ra, rb]) => {
      if (!ra || !rb) { setPair(null); return; }
      const [ma, mb] = await Promise.all([getMeta(ra.plan), getMeta(rb.plan)]);
      setPair({ a: ra, b: rb, names: [ma.scenarioName, mb.scenarioName] });
    }, () => setPair(null));
  }, [hydrated, params]);

  const analysis = useMemo(() => {
    if (!pair) return null;
    const ta = byTrial(pair.a);
    const tb = byTrial(pair.b);
    const keys = [...ta.keys()].filter((k) => tb.has(k)).sort((x, y) => x - y);
    const paired = pair.a.plan.masterSeed === pair.b.plan.masterSeed && keys.length >= 2
      ? pairedComparison(keys.map((k) => ta.get(k)!), keys.map((k) => tb.get(k)!), pair.a.plan.masterSeed)
      : null;
    return { paired, changes: planChanges(pair.a.plan, pair.b.plan), effects: effectSentences(pair.a.result, pair.b.result, paired) };
  }, [pair]);

  if (pair === undefined) return <div className="page"><p className="muted" role="status">Loading the two results…</p></div>;
  if (pair === null || !analysis) return <div className="page"><p>These results are not in the library any more.</p><Link className="btn" to="/">Back to the library</Link></div>;

  const { a, b, names } = pair;
  const ra = a.result;
  const rb = b.result;
  const notOut = (r: typeof ra) => (r.casualties + r.remaining) / Math.max(1, r.runs);
  const rows: [string, number, number, (v: number) => string][] = [
    ['Last out, 95 of 100 trials', ra.p95, rb.p95, fmtT],
    ['Last out, median trial', ra.p50, rb.p50, fmtT],
    ['95 % of people out by', ra.t95People ?? NaN, rb.t95People ?? NaN, fmtT],
    ['People not out, per trial', notOut(ra), notOut(rb), (v) => v.toFixed(1)],
    ['Mean time lost waiting, per person', ra.timeSplit?.delayed ?? NaN, rb.timeSplit?.delayed ?? NaN, fmtT],
    ['People held at crush density, per trial', ra.crushPeople ?? NaN, rb.crushPeople ?? NaN, (v) => v.toFixed(1)],
    ['Trials', ra.runs, rb.runs, (v) => String(v)],
  ];
  const stale = (s: StoredResult) => !isCurrent(s.manifest, s.plan) ? <span className="warn-text"> (made on an older engine)</span> : null;
  const allA = ra.curves?.series.find((s) => s.id === 'all');
  const allB = rb.curves?.series.find((s) => s.id === 'all');
  // the two runs may have had different time limits, so B's curves are read on A's time grid
  const grid = ra.curves && rb.curves ? { binS: Math.min(ra.curves.binS, rb.curves.binS), bins: Math.ceil(Math.max(ra.curves.bins * ra.curves.binS, rb.curves.bins * rb.curves.binS) / Math.min(ra.curves.binS, rb.curves.binS)) } : null;
  const on = (c: ArrayLike<number>, binS: number) => resampleCurve(c, binS, grid!.binS, grid!.bins);

  return (
    <div className="screen">
      <header className="topbar">
        <Link className="btn small" to={`/project/${encodeURIComponent((pair.a.plan.id))}`} onClick={(e) => { e.preventDefault(); history.back(); }}>← Back</Link>
        <h2>Compare: {names[0]} and {names[1]}</h2>
      </header>
      <main className="page wide" data-testid="compare-page">
        <div className="compare-heads">
          <div><span className="tag-a">A</span> {names[0]}{stale(a)}<div className="muted small">run {new Date(a.createdAt).toLocaleString()}</div></div>
          <div><span className="tag-b">B</span> {names[1]}{stale(b)}<div className="muted small">run {new Date(b.createdAt).toLocaleString()}</div></div>
        </div>

        <section className="panel" aria-label="What changed and what it did">
          <h3>What changed from A to B</h3>
          {analysis.changes.length ? <ul data-testid="changes">{analysis.changes.map((c) => <li key={c}>{c}</li>)}</ul> : <p className="muted">Nothing in the plan differs.</p>}
          <h3>What it did</h3>
          <ul data-testid="effects">{analysis.effects.map((c) => <li key={c}>{c}</li>)}</ul>
        </section>

        <section className="panel" aria-label="Side by side">
          <table className="data">
            <thead><tr><th scope="col">Measure</th><th scope="col">A</th><th scope="col">B</th><th scope="col">B − A</th></tr></thead>
            <tbody>
              {rows.map(([label, x, y, f]) => (
                <tr key={label}><th scope="row">{label}</th><td className="n">{f(x)}</td><td className="n">{f(y)}</td><td className="n">{Number.isFinite(x) && Number.isFinite(y) ? sign(y - x, f) : '—'}</td></tr>
              ))}
              {analysis.paired ? (
                <tr><th scope="row">Paired difference in last-out time (mean, 95 % interval)</th><td colSpan={3} className="n" data-testid="paired">{sign(analysis.paired.meanDifference, fmtT)} ({sign(analysis.paired.ciLower, fmtT)} to {sign(analysis.paired.ciUpper, fmtT)}); B quicker in {analysis.paired.bQuicker} of {analysis.paired.pairs}</td></tr>
              ) : null}
            </tbody>
          </table>
        </section>

        {allA && allB && grid ? (
          <section className="panel">
            <LineBandChart
              title="People out over time, A and B" binS={grid.binS}
              xMaxS={Math.max(ra.p95, rb.p95) * 1.15 + 10} yLabel="people out"
              series={[
                { id: 'a', name: `A: ${names[0]}`, mid: on(allA.p50, ra.curves!.binS), lo: on(allA.p05, ra.curves!.binS), hi: on(allA.p95, ra.curves!.binS) },
                { id: 'b', name: `B: ${names[1]}`, mid: on(allB.p50, rb.curves!.binS), lo: on(allB.p05, rb.curves!.binS), hi: on(allB.p95, rb.curves!.binS) },
              ]}
              bandLabel="5 to 95 in 100 trials" testId="compare-chart"
            />
          </section>
        ) : null}

        <DifferenceMap a={a} b={b} />
      </main>
    </div>
  );
}

/** Where time is lost to waiting, B minus A, on B's plan: orange where B loses more, blue where it loses less. */
function DifferenceMap({ a, b }: { a: StoredResult; b: StoredResult }) {
  const canvas = useRef<PlanCanvasHandle>(null);
  const da = a.result.maps?.delayS;
  const db = b.result.maps?.delayS;
  const same = !!da && !!db && a.result.heatmapRows === b.result.heatmapRows && a.result.heatmapCols === b.result.heatmapCols
    && JSON.stringify(boundingBox(a.plan.buildingPerimeterWorld)) === JSON.stringify(boundingBox(b.plan.buildingPerimeterWorld)) && a.plan.metresPerCell === b.plan.metresPerCell;
  const diff = useMemo(() => {
    if (!same) return null;
    const d = new Float32Array(da!.length);
    let max = 0;
    for (let i = 0; i < d.length; i++) { d[i] = db![i]! - da![i]!; max = Math.max(max, Math.abs(d[i]!)); }
    return { d, max };
  }, [same, da, db]);
  if (!same || !diff || diff.max <= 0) {
    return <p className="muted small">{same ? 'No difference in where time is lost.' : 'The two plans do not share an outline, so a difference map cannot be drawn; compare the numbers above.'}</p>;
  }
  const paint = (g: Gfx) => {
    renderPlan(g, b.plan, { clusters: false, labels: false });
    const bb = boundingBox(b.plan.buildingPerimeterWorld);
    const m = b.plan.metresPerCell;
    const cols = b.result.heatmapCols;
    for (let i = 0; i < diff.d.length; i++) {
      const v = diff.d[i]! / diff.max;
      if (Math.abs(v) < 0.04) continue;
      const r = (i / cols) | 0;
      const c = i % cols;
      const p = g.w2s({ x: bb.minX + c * m, y: bb.minY + (r + 1) * m });
      g.ctx.fillStyle = v > 0 ? `rgba(235, 104, 52, ${Math.min(0.85, 0.15 + Math.abs(v))})` : `rgba(42, 120, 214, ${Math.min(0.85, 0.15 + Math.abs(v))})`;
      g.ctx.fillRect(p.x, p.y, m * g.scale + 0.5, m * g.scale + 0.5);
    }
    scaleBar(g);
  };
  return (
    <section className="panel" aria-label="Difference map">
      <h3>Where time is lost to waiting: B minus A</h3>
      <p className="muted small"><span className="swatch-inline" style={{ background: '#eb6834' }} /> more in B · <span className="swatch-inline" style={{ background: '#2a78d6' }} /> less in B · strongest colour = {Math.round(diff.max)} person-seconds per square</p>
      <div className="replay-canvas"><PlanCanvas ref={canvas} paint={paint} initialFit={b.plan.buildingPerimeterWorld} cursor="default" ariaLabel="Difference in time lost, B minus A" /></div>
    </section>
  );
}
