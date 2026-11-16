/**
 * UQ-06. Comparing two scenarios that were run with common random numbers: trial k of one and trial k of the other have
 * the same people in the same places with the same reactions, so the difference between them is caused by the change,
 * not by luck. That makes the difference far easier to pin down than the two answers are separately.
 */
import { MONTE_CARLO } from '../constants';
import { SeededRandom } from '../utils/seeds';

export interface PairedComparison {
  pairs: number;
  /** mean of (B - A), seconds: negative means B is quicker */
  meanDifference: number;
  /** 95 % interval on that mean (bootstrap over pairs) */
  ciLower: number;
  ciUpper: number;
  /** in how many pairs B was quicker, slower, or the same within `tieS` */
  bQuicker: number;
  bSlower: number;
  same: number;
  /** bQuicker / pairs */
  probabilityBQuicker: number;
  /** the same comparison for the 95th percentile of each set (B - A), with its interval */
  p95Difference: number;
  p95CiLower: number;
  p95CiUpper: number;
}

const pctl = (sorted: Float64Array, q: number): number => {
  const pos = (q / 100) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! * (1 - (pos - lo)) + sorted[hi]! * (pos - lo);
};

/** `a[k]` and `b[k]` are the outcome (for instance the time the last person leaves) of trial k of each scenario. */
export function pairedComparison(a: ArrayLike<number>, b: ArrayLike<number>, seed: number, tieS = 0.5): PairedComparison | null {
  const idx: number[] = [];
  for (let k = 0; k < Math.min(a.length, b.length); k++) if (Number.isFinite(a[k]!) && Number.isFinite(b[k]!)) idx.push(k);
  const n = idx.length;
  if (n < 2) return null;
  const d = idx.map((k) => b[k]! - a[k]!);
  const mean = d.reduce((s, v) => s + v, 0) / n;
  let quicker = 0;
  let slower = 0;
  for (const v of d) { if (v < -tieS) quicker++; else if (v > tieS) slower++; }
  const rng = new SeededRandom(seed ^ 0x51ed270b);
  const B = MONTE_CARLO.bootstrapIterations;
  const means = new Float64Array(B);
  const p95s = new Float64Array(B);
  const bufA = new Float64Array(n);
  const bufB = new Float64Array(n);
  for (let it = 0; it < B; it++) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = idx[rng.int(n)]!;
      s += b[k]! - a[k]!;
      bufA[i] = a[k]!;
      bufB[i] = b[k]!;
    }
    means[it] = s / n;
    bufA.sort();
    bufB.sort();
    p95s[it] = pctl(bufB, 95) - pctl(bufA, 95);
  }
  means.sort();
  p95s.sort();
  const sa = Float64Array.from(idx.map((k) => a[k]!)).sort();
  const sb = Float64Array.from(idx.map((k) => b[k]!)).sort();
  return {
    pairs: n, meanDifference: mean, ciLower: pctl(means, 2.5), ciUpper: pctl(means, 97.5),
    bQuicker: quicker, bSlower: slower, same: n - quicker - slower, probabilityBQuicker: quicker / n,
    p95Difference: pctl(sb, 95) - pctl(sa, 95), p95CiLower: pctl(p95s, 2.5), p95CiUpper: pctl(p95s, 97.5),
  };
}
