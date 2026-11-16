/**
 * UQ-03 and UQ-04. Every trial already draws its own value of the inputs nobody knows exactly, so the trials themselves
 * say which unknown moves the answer: the time the last person leaves is regressed on the four inputs.
 *
 *  - The tornado chart shows, per input, how far the answer moves when that input goes from the low end of its plausible
 *    range to the high end with the others held at their middle.
 *  - The part of the spread the regression explains is lack of knowledge about the crowd (it would shrink if we knew the
 *    inputs better); what is left is variability between one evacuation and the next with the same inputs (it would not).
 *    They are reported as two separate bands.
 *
 * Sobol indices (the variance-based measure that also captures interactions) are available for any function through
 * `sobolIndices`; running them on the simulator itself costs several hundred extra trials and is done on request.
 */
import { SeededRandom } from '../utils/seeds';
import { PARAM_NAMES, type ParamName } from './lhs';
import { column, meanOf, quantile, sdOf, type TrialTable } from './table';

export const PARAM_LABELS: Record<ParamName, string> = {
  preMovement: 'How quickly people react',
  speed: 'How fast people walk',
  doorFlow: 'How many people a door passes',
  timeGap: 'How closely people follow one another',
};

/** Solve the normal equations of a small least-squares problem (Gaussian elimination with partial pivoting). */
function leastSquares(X: number[][], y: number[]): number[] | null {
  const p = X[0]!.length;
  const A = Array.from({ length: p }, () => new Array<number>(p + 1).fill(0));
  for (let r = 0; r < X.length; r++) {
    const row = X[r]!;
    for (let i = 0; i < p; i++) {
      for (let j = 0; j < p; j++) A[i]![j] = A[i]![j]! + row[i]! * row[j]!;
      A[i]![p] = A[i]![p]! + row[i]! * y[r]!;
    }
  }
  for (let c = 0; c < p; c++) {
    let piv = c;
    for (let r = c + 1; r < p; r++) if (Math.abs(A[r]![c]!) > Math.abs(A[piv]![c]!)) piv = r;
    if (Math.abs(A[piv]![c]!) < 1e-12) return null;
    const t = A[c]!; A[c] = A[piv]!; A[piv] = t;
    for (let r = 0; r < p; r++) {
      if (r === c) continue;
      const f = A[r]![c]! / A[c]![c]!;
      for (let k = c; k <= p; k++) A[r]![k] = A[r]![k]! - f * A[c]![k]!;
    }
  }
  return A.map((row, i) => row[p]! / row[i]!);
}

export interface TornadoBar {
  input: ParamName;
  label: string;
  /** the answer (s) with this input at the 5th and at the 95th percentile of the values the trials used, others at their mean */
  low: number;
  high: number;
  /** the input values those ends correspond to (multipliers; 1 = the central assumption) */
  lowInput: number;
  highInput: number;
  /** share of the spread of the answer that this input accounts for (0 to 1) */
  share: number;
}

export interface Sensitivity {
  outcome: string;
  /** the fitted answer with every input at its mean (s) */
  centre: number;
  bars: TornadoBar[];
  /** share of the spread explained by the four inputs together */
  explained: number;
  /**
   * UQ-04. Half-widths (s) of the two 90 % bands about the centre:
   * `knowledge` from not knowing the inputs, `variability` from one evacuation differing from the next.
   */
  knowledge: { low: number; high: number };
  variability: { low: number; high: number };
  trials: number;
}

export function sensitivity(t: TrialTable, outcome = 'lastOut'): Sensitivity | null {
  const yAll = column(t, outcome);
  const xsAll = PARAM_NAMES.map((n) => column(t, n));
  const keep = yAll.map((v, r) => Number.isFinite(v) && xsAll.every((x) => Number.isFinite(x[r]!)));
  const y = yAll.filter((_, r) => keep[r]);
  const xs = xsAll.map((x) => x.filter((_, r) => keep[r]));
  const n = y.length;
  if (n < 12) return null;
  const means = xs.map(meanOf);
  const X = y.map((_, r) => [1, ...xs.map((x, j) => x[r]! - means[j]!)]);
  const beta = leastSquares(X, y);
  if (!beta) return null;
  const fitted = X.map((row) => row.reduce((s, v, j) => s + v * beta[j]!, 0));
  const resid = y.map((v, r) => v - fitted[r]!);
  const varY = sdOf(y) ** 2;
  const bars: TornadoBar[] = PARAM_NAMES.map((name, j) => {
    const lowInput = quantile(xs[j]!, 0.05);
    const highInput = quantile(xs[j]!, 0.95);
    const b = beta[j + 1]!;
    return {
      input: name, label: PARAM_LABELS[name], lowInput, highInput,
      low: beta[0]! + b * (lowInput - means[j]!), high: beta[0]! + b * (highInput - means[j]!),
      share: varY > 0 ? Math.min(1, (b * b * sdOf(xs[j]!) ** 2) / varY) : 0,
    };
  }).sort((a, b) => Math.abs(b.high - b.low) - Math.abs(a.high - a.low));
  const explained = varY > 0 ? Math.max(0, Math.min(1, sdOf(fitted) ** 2 / varY)) : 0;
  const centre = beta[0]!;
  return {
    outcome, centre, bars, explained, trials: n,
    knowledge: { low: quantile(fitted, 0.05) - centre, high: quantile(fitted, 0.95) - centre },
    variability: { low: quantile(resid, 0.05), high: quantile(resid, 0.95) },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Sobol indices
// ---------------------------------------------------------------------------------------------------------------------

export interface Sobol { first: number[]; total: number[]; evaluations: number }

/**
 * First-order and total Sobol indices of f over the unit cube [0,1)^d, by the Saltelli sampling plan with the
 * Saltelli (2010) first-order and Jansen total-order estimators. Costs n (d + 2) evaluations of f.
 */
export function sobolIndices(f: (u: number[]) => number, d: number, n: number, seed: number): Sobol {
  const rng = new SeededRandom(seed);
  const A = Array.from({ length: n }, () => Array.from({ length: d }, () => rng.next()));
  const B = Array.from({ length: n }, () => Array.from({ length: d }, () => rng.next()));
  const fA = A.map(f);
  const fB = B.map(f);
  const all = [...fA, ...fB];
  const mean = all.reduce((s, v) => s + v, 0) / all.length;
  const variance = all.reduce((s, v) => s + (v - mean) * (v - mean), 0) / (all.length - 1);
  const first: number[] = [];
  const total: number[] = [];
  for (let i = 0; i < d; i++) {
    let s1 = 0;
    let st = 0;
    for (let r = 0; r < n; r++) {
      const mixed = A[r]!.slice();
      mixed[i] = B[r]![i]!;
      const fAB = f(mixed);
      s1 += fB[r]! * (fAB - fA[r]!);
      st += (fA[r]! - fAB) * (fA[r]! - fAB);
    }
    first.push(variance > 0 ? s1 / n / variance : 0);
    total.push(variance > 0 ? st / (2 * n) / variance : 0);
  }
  return { first, total, evaluations: n * (d + 2) };
}
