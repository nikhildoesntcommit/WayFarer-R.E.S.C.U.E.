/**
 * Small SVG charts for the results workspace (RES-01, RES-02, RES-03). No chart library: the app works offline and the
 * charts are few. Every chart has a legend when it has two or more series, a crosshair with the values under the
 * pointer (or under the keyboard focus), and the same numbers as a table for screen readers and for print.
 */
import { useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

export const SERIES_COLORS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)', 'var(--series-6)', 'var(--series-7)', 'var(--series-8)'];

const W = 640;
const H = 260;
const M = { l: 48, r: 16, t: 12, b: 36 };
const PW = W - M.l - M.r;
const PH = H - M.t - M.b;

/** Round axis ticks: 1, 2 or 5 times a power of ten. */
export function niceTicks(max: number, target = 5): number[] {
  if (!(max > 0)) return [0];
  const raw = max / target;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow;
  const out: number[] = [];
  for (let v = 0; v <= max + 1e-9; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

const fmtT = (s: number): string => (s < 120 ? `${Math.round(s)} s` : `${(s / 60).toFixed(1)} min`);

/** Time ticks in one unit: seconds for short spans, whole or half minutes for long ones. */
export function timeTicks(spanS: number): { at: number[]; label: (s: number) => string } {
  if (spanS <= 180) return { at: niceTicks(spanS), label: (s) => `${Math.round(s)} s` };
  const mins = niceTicks(spanS / 60);
  return { at: mins.map((m) => m * 60), label: (s) => `${Math.round((s / 60) * 10) / 10} min` };
}

/** Spread label positions apart (in pixels) so that none overlap; keeps them in order and inside [lo, hi]. */
export function spreadLabels(ys: number[], gap: number, lo: number, hi: number): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  const out = new Array<number>(ys.length);
  let prev = -Infinity;
  for (const o of order) { const y = Math.max(o.y, prev + gap); out[o.i] = y; prev = y; }
  const over = prev - hi;
  if (over > 0) for (let k = 0; k < ys.length; k++) out[k] = Math.max(lo, out[k]! - over);
  return out;
}
const fmtV = (v: number, digits = 0): string => (Number.isFinite(v) ? v.toFixed(digits) : '—');

export interface LineSeries {
  id: string;
  name: string;
  /** y value at the end of each bin */
  mid: ArrayLike<number>;
  lo?: ArrayLike<number>;
  hi?: ArrayLike<number>;
}

export function LineBandChart(props: {
  title: string;
  series: LineSeries[];
  binS: number;
  xMaxS: number;
  yLabel: string;
  yDigits?: number;
  /** a horizontal reference line, e.g. a door's capacity */
  reference?: { value: number; label: string };
  bandLabel?: string;
  testId?: string;
}) {
  const { series, binS, xMaxS, reference } = props;
  const uid = useId();
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const bins = Math.max(1, Math.min(series[0]?.mid.length ?? 0, Math.ceil(xMaxS / binS)));
  const yMax = useMemo(() => {
    let m = reference ? reference.value : 0;
    for (const s of series) for (let b = 0; b < bins; b++) m = Math.max(m, s.hi?.[b] ?? 0, s.mid[b] ?? 0);
    return m > 0 ? m * 1.05 : 1;
  }, [series, bins, reference]);
  const xTicks = timeTicks(bins * binS);
  const yTicks = niceTicks(yMax, 4);
  const x = (t: number) => M.l + (t / (bins * binS)) * PW;
  const y = (v: number) => M.t + PH - (v / yMax) * PH;
  const path = (a: ArrayLike<number>) => {
    let d = `M${x(0).toFixed(1)},${y(0).toFixed(1)}`;
    for (let b = 0; b < bins; b++) d += `L${x((b + 1) * binS).toFixed(1)},${y(a[b] ?? 0).toFixed(1)}`;
    return d;
  };
  const band = (lo: ArrayLike<number>, hi: ArrayLike<number>) => {
    let d = `M${x(0).toFixed(1)},${y(0).toFixed(1)}`;
    for (let b = 0; b < bins; b++) d += `L${x((b + 1) * binS).toFixed(1)},${y(hi[b] ?? 0).toFixed(1)}`;
    for (let b = bins - 1; b >= 0; b--) d += `L${x((b + 1) * binS).toFixed(1)},${y(lo[b] ?? 0).toFixed(1)}`;
    return `${d}Z`;
  };
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const box = svgRef.current?.getBoundingClientRect();
    if (!box) return;
    const px = ((e.clientX - box.left) / box.width) * W;
    const b = Math.round(((px - M.l) / PW) * bins) - 1;
    setHover(Math.max(0, Math.min(bins - 1, b)));
  };
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === 'ArrowRight') setHover((h) => Math.min(bins - 1, (h ?? -1) + 1));
    else if (e.key === 'ArrowLeft') setHover((h) => Math.max(0, (h ?? 1) - 1));
    else return;
    e.preventDefault();
  };
  const direct = series.length <= 4;
  // a table at a readable resolution: about 20 rows
  const step = Math.max(1, Math.round(bins / 20));
  const rowsAt = Array.from({ length: Math.ceil(bins / step) }, (_, k) => Math.min(bins - 1, (k + 1) * step - 1));

  return (
    <figure className="chart" data-testid={props.testId}>
      <figcaption className="chart-title">{props.title}</figcaption>
      {series.length >= 2 ? (
        <ul className="chart-legend" aria-label="Legend">
          {series.map((s, i) => (
            <li key={s.id}><span className="swatch" style={{ background: SERIES_COLORS[i % 8] }} aria-hidden="true" />{s.name}</li>
          ))}
          {props.bandLabel ? <li className="muted"><span className="swatch band" aria-hidden="true" />{props.bandLabel}</li> : null}
        </ul>
      ) : props.bandLabel ? <p className="chart-note muted">Line: median. Shaded: {props.bandLabel}.</p> : null}
      <svg
        ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="chart-svg" role="img" tabIndex={0}
        aria-labelledby={`${uid}-desc`} onPointerMove={onMove} onPointerLeave={() => setHover(null)} onKeyDown={onKey} onBlur={() => setHover(null)}
      >
        <desc id={`${uid}-desc`}>{props.title}. The same values are in the table below the chart. Use the left and right arrow keys to read values.</desc>
        {yTicks.map((v) => (
          <g key={`y${v}`}>
            <line x1={M.l} x2={W - M.r} y1={y(v)} y2={y(v)} className="grid" />
            <text x={M.l - 6} y={y(v) + 4} className="tick" textAnchor="end">{fmtV(v, v < 10 && yMax < 10 ? 1 : 0)}</text>
          </g>
        ))}
        {xTicks.at.map((t) => (
          <text key={`x${t}`} x={x(t)} y={H - M.b + 16} className="tick" textAnchor="middle">{xTicks.label(t)}</text>
        ))}
        <text x={M.l + PW / 2} y={H - 4} className="axis-label" textAnchor="middle">time from the alarm</text>
        <text x={12} y={M.t + PH / 2} className="axis-label" textAnchor="middle" transform={`rotate(-90 12 ${M.t + PH / 2})`}>{props.yLabel}</text>
        <line x1={M.l} x2={W - M.r} y1={y(0)} y2={y(0)} className="axis" />
        {series.map((s, i) => (s.lo && s.hi ? <path key={`b${s.id}`} d={band(s.lo, s.hi)} fill={SERIES_COLORS[i % 8]} className="band" /> : null))}
        {reference ? (
          <g>
            <line x1={M.l} x2={W - M.r} y1={y(reference.value)} y2={y(reference.value)} className="reference" />
            <text x={W - M.r} y={y(reference.value) - 4} className="tick" textAnchor="end">{reference.label}</text>
          </g>
        ) : null}
        {series.map((s, i) => <path key={`l${s.id}`} d={path(s.mid)} stroke={SERIES_COLORS[i % 8]} className="line" />)}
        {direct && series.length >= 2 ? (() => {
          const ly = spreadLabels(series.map((s) => y(s.mid[bins - 1] ?? 0) - 5), 13, M.t + 10, M.t + PH - 2);
          return series.map((s, i) => <text key={`d${s.id}`} x={x(bins * binS) - 4} y={ly[i]} className="direct" textAnchor="end">{s.name}</text>);
        })() : null}
        {hover !== null ? (
          <g className="crosshair">
            <line x1={x((hover + 1) * binS)} x2={x((hover + 1) * binS)} y1={M.t} y2={M.t + PH} />
            {series.map((s, i) => <circle key={s.id} cx={x((hover + 1) * binS)} cy={y(s.mid[hover] ?? 0)} r={4} fill={SERIES_COLORS[i % 8]} />)}
          </g>
        ) : null}
      </svg>
      {hover !== null ? (
        <div className="chart-tip" role="status" data-testid={props.testId ? `${props.testId}-tip` : undefined}>
          <strong>{fmtT((hover + 1) * binS)}</strong>
          {series.map((s) => (
            <span key={s.id}>
              {s.name}: {fmtV(s.mid[hover] ?? NaN, props.yDigits ?? 0)}
              {s.lo && s.hi ? <span className="muted"> ({fmtV(s.lo[hover] ?? NaN, props.yDigits ?? 0)} to {fmtV(s.hi[hover] ?? NaN, props.yDigits ?? 0)})</span> : null}
            </span>
          ))}
        </div>
      ) : null}
      <details className="chart-table">
        <summary>Show as a table</summary>
        <table className="data">
          <thead>
            <tr><th scope="col">Time</th>{series.map((s) => <th key={s.id} scope="col">{s.name}{s.lo ? ' (range)' : ''}</th>)}</tr>
          </thead>
          <tbody>
            {rowsAt.map((b) => (
              <tr key={b}>
                <th scope="row">{fmtT((b + 1) * binS)}</th>
                {series.map((s) => (
                  <td key={s.id} className="n">{fmtV(s.mid[b] ?? NaN, props.yDigits ?? 0)}{s.lo && s.hi ? ` (${fmtV(s.lo[b] ?? NaN, props.yDigits ?? 0)}–${fmtV(s.hi[b] ?? NaN, props.yDigits ?? 0)})` : ''}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

/** Histogram with percentile markers (RES-02). */
export function Histogram(props: { title: string; values: ArrayLike<number>; xLabel: string; markers: { label: string; value: number }[]; testId?: string }) {
  const { values } = props;
  const uid = useId();
  const [hover, setHover] = useState<number | null>(null);
  const { bins, binW, maxCount } = useMemo(() => {
    let max = 0;
    for (let i = 0; i < values.length; i++) if (Number.isFinite(values[i]!) && values[i]! > max) max = values[i]!;
    const n = Math.max(5, Math.min(30, Math.ceil(Math.sqrt(values.length))));
    const ticks = niceTicks(max, n);
    const w = ticks.length > 1 ? ticks[1]! - ticks[0]! : Math.max(1, max);
    const count = new Array<number>(Math.max(1, Math.ceil((max + 1e-9) / w))).fill(0);
    for (let i = 0; i < values.length; i++) { const v = values[i]!; if (Number.isFinite(v)) count[Math.min(count.length - 1, Math.floor(v / w))]!++; }
    return { bins: count, binW: w, maxCount: Math.max(1, ...count) };
  }, [values]);
  const xMax = bins.length * binW;
  const x = (t: number) => M.l + (t / xMax) * PW;
  const y = (v: number) => M.t + PH - (v / (maxCount * 1.1)) * PH;
  const total = Math.max(1, values.length);
  return (
    <figure className="chart" data-testid={props.testId}>
      <figcaption className="chart-title">{props.title}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="chart-svg" role="img" aria-labelledby={`${uid}-d`} onPointerLeave={() => setHover(null)}>
        <desc id={`${uid}-d`}>{props.title}. The counts are in the table below the chart.</desc>
        {niceTicks(maxCount * 1.1, 4).map((v) => (
          <g key={v}>
            <line x1={M.l} x2={W - M.r} y1={y(v)} y2={y(v)} className="grid" />
            <text x={M.l - 6} y={y(v) + 4} className="tick" textAnchor="end">{v}</text>
          </g>
        ))}
        {(() => { const tt = timeTicks(xMax); return tt.at.map((t) => <text key={t} x={x(t)} y={H - M.b + 16} className="tick" textAnchor="middle">{tt.label(t)}</text>); })()}
        <text x={M.l + PW / 2} y={H - 4} className="axis-label" textAnchor="middle">{props.xLabel}</text>
        {bins.map((c, i) => (
          <rect
            key={i} x={x(i * binW) + 1} width={Math.max(1, x(binW) - x(0) - 2)} y={y(c)} height={Math.max(0, y(0) - y(c))} rx={2}
            className={`hbar${hover === i ? ' on' : ''}`} onPointerEnter={() => setHover(i)}
          />
        ))}
        <line x1={M.l} x2={W - M.r} y1={y(0)} y2={y(0)} className="axis" />
        {props.markers.filter((m) => Number.isFinite(m.value)).map((m, i) => (
          <g key={m.label} className="marker">
            <line x1={x(m.value)} x2={x(m.value)} y1={M.t} y2={y(0)} />
            <text x={x(m.value) > W - 120 ? x(m.value) - 3 : x(m.value) + 3} y={M.t + 10 + i * 12} className="tick" textAnchor={x(m.value) > W - 120 ? 'end' : 'start'}>{m.label} {fmtT(m.value)}</text>
          </g>
        ))}
      </svg>
      {hover !== null ? (
        <div className="chart-tip" role="status">
          <strong>{fmtT(hover * binW)} to {fmtT((hover + 1) * binW)}</strong>
          <span>{bins[hover]} ({Math.round((bins[hover]! / total) * 100)} %)</span>
        </div>
      ) : null}
      <details className="chart-table">
        <summary>Show as a table</summary>
        <table className="data">
          <thead><tr><th scope="col">From</th><th scope="col">To</th><th scope="col">Count</th><th scope="col">Share</th></tr></thead>
          <tbody>
            {bins.map((c, i) => (
              <tr key={i}><td className="n">{fmtT(i * binW)}</td><td className="n">{fmtT((i + 1) * binW)}</td><td className="n">{c}</td><td className="n">{Math.round((c / total) * 100)} %</td></tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
