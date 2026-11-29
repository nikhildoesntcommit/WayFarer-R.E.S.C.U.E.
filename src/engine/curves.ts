/**
 * Results over time (RES-01, RES-03). Each trial records how many people reached the outside in each time bin, for
 * everyone, per exit, per kind of person, per people area and per room people start in, and how many passed each door. Here the trials are
 * combined: the cumulative "people out" curve of every series with its band across trials, and the mean flow through
 * every door against its capacity.
 */
import { CURVES } from '../constants';
import { KINDS } from './sampling';

export type CurveGroup = 'all' | 'exit' | 'kind' | 'area' | 'room';

export interface CurveSeries {
  /** 'all', 'exit:<door id>', 'kind:<kind>', 'area:<area id>' or 'room:<space index>' */
  id: string;
  group: CurveGroup;
  key: string;
  /** mean number of people per trial that this series ends with */
  meanTotal: number;
  /** cumulative people out at the END of each bin: mean over trials and the 5th, 50th and 95th percentile across trials */
  mean: Float32Array;
  p05: Float32Array;
  p50: Float32Array;
  p95: Float32Array;
}

export interface DoorFlow {
  id: string;
  /** the handbook capacity of the door (persons/s) */
  capacity: number;
  /** mean passages per second in each bin (either direction), over trials */
  flow: Float32Array;
  /** highest value of `flow` */
  peak: number;
}

export interface ResultCurves {
  binS: number;
  bins: number;
  series: CurveSeries[];
  doors: DoorFlow[];
}

export function seriesIds(exitIds: string[], clusterIds: string[], roomCount = 0): { id: string; group: CurveGroup; key: string }[] {
  return [
    { id: 'all', group: 'all', key: 'all' },
    ...exitIds.map((k) => ({ id: `exit:${k}`, group: 'exit' as const, key: k })),
    ...KINDS.map((k) => ({ id: `kind:${k}`, group: 'kind' as const, key: k })),
    ...clusterIds.map((k) => ({ id: `area:${k}`, group: 'area' as const, key: k })),
    ...Array.from({ length: roomCount }, (_, s) => ({ id: `room:${s}`, group: 'room' as const, key: String(s) })),
  ];
}

function quantile(sorted: Float64Array, q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(sorted.length - 1, lo + 1);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

/** Combine per-trial histograms (one Uint32Array of series × bins per trial) into cumulative curves with bands. */
export function combineCurves(
  perTrial: Uint32Array[], doorSum: Float64Array, meta: { exitIds: string[]; clusterIds: string[]; roomCount?: number; doorIds: string[]; doorCapacities: number[]; timeLimitS: number },
): ResultCurves {
  const B = CURVES.bins;
  const binS = meta.timeLimitS / B;
  const runs = perTrial.length;
  const ids = seriesIds(meta.exitIds, meta.clusterIds, meta.roomCount ?? 0);
  const series: CurveSeries[] = [];
  const col = new Float64Array(runs);
  ids.forEach((s, k) => {
    // cumulative per trial
    const cum = perTrial.map((h) => { const c = new Float64Array(B); let acc = 0; for (let b = 0; b < B; b++) { acc += h[k * B + b]!; c[b] = acc; } return c; });
    const total = runs > 0 ? cum.reduce((a, c) => a + c[B - 1]!, 0) / runs : 0;
    if (k > 0 && total === 0) return; // a kind that is absent, an exit nobody used, an area with no people
    const mean = new Float32Array(B); const p05 = new Float32Array(B); const p50 = new Float32Array(B); const p95 = new Float32Array(B);
    for (let b = 0; b < B; b++) {
      let sum = 0;
      for (let r = 0; r < runs; r++) { col[r] = cum[r]![b]!; sum += col[r]!; }
      const sorted = col.slice(0, runs).sort();
      mean[b] = runs > 0 ? sum / runs : 0;
      p05[b] = quantile(sorted, 0.05);
      p50[b] = quantile(sorted, 0.5);
      p95[b] = quantile(sorted, 0.95);
    }
    series.push({ ...s, meanTotal: total, mean, p05, p50, p95 });
  });
  const doors: DoorFlow[] = meta.doorIds.map((id, d) => {
    const flow = new Float32Array(B);
    let peak = 0;
    for (let b = 0; b < B; b++) { flow[b] = runs > 0 ? doorSum[d * B + b]! / runs / binS : 0; if (flow[b]! > peak) peak = flow[b]!; }
    return { id, capacity: meta.doorCapacities[d] ?? 0, flow, peak };
  });
  return { binS, bins: B, series, doors };
}

/** The time at which a cumulative curve first reaches `count` people (linear within a bin); Infinity if it never does. */
export function timeToReach(curve: Float32Array, count: number, binS: number): number {
  let prev = 0;
  for (let b = 0; b < curve.length; b++) {
    const v = curve[b]!;
    if (v >= count) return (b + (v > prev ? (count - prev) / (v - prev) : 1)) * binS;
    prev = v;
  }
  return Infinity;
}

/** A cumulative curve on bins of `fromS` seconds, read at the ends of bins of `toS` seconds (linear in between; flat after its end). */
export function resampleCurve(curve: ArrayLike<number>, fromS: number, toS: number, bins: number): Float32Array {
  const out = new Float32Array(bins);
  for (let k = 0; k < bins; k++) {
    const t = (k + 1) * toS;
    const pos = t / fromS - 1; // index of the bin whose end is at t
    if (pos <= -1) { out[k] = 0; continue; }
    if (pos < 0) { out[k] = (curve[0] ?? 0) * (pos + 1); continue; }
    const lo = Math.min(curve.length - 1, Math.floor(pos));
    const hi = Math.min(curve.length - 1, lo + 1);
    out[k] = (curve[lo] ?? 0) + ((curve[hi] ?? 0) - (curve[lo] ?? 0)) * Math.min(1, pos - lo);
  }
  return out;
}
