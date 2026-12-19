/**
 * UQ-02. The per-trial draw of the inputs nobody knows exactly (how quickly this crowd reacts, how fast it walks, how
 * much a door really passes, how closely people follow one another), as a Latin hypercube instead of independent draws.
 *
 * Trials are taken in batches of `LHS_BATCH`. Within a batch each input's range is cut into that many equally likely
 * slices and every slice is used exactly once, in a shuffled order that differs per input. Any whole number of batches
 * therefore covers each input evenly, which is what lets a run stop early (UQ-01) without losing the benefit. The
 * distributions themselves are the ones in constants.UNCERTAINTY; only the way they are sampled changes.
 */
import { UNCERTAINTY } from '../constants';
import type { TrialParams } from '../engine/simTypes';
import { dexp, dlog } from '../utils/dmath';
import { deriveSeed, SeededRandom } from '../utils/seeds';

export const LHS_BATCH = 20;
export const PARAM_NAMES = ['preMovement', 'speed', 'doorFlow', 'timeGap'] as const;
export type ParamName = (typeof PARAM_NAMES)[number];

/** Inverse of the standard normal distribution function (Acklam's rational approximation, relative error below 1.2e-9). */
export function normalQuantile(p: number): number {
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  if (!(p > 0)) return -Infinity;
  if (!(p < 1)) return Infinity;
  if (p < lo) {
    const q = Math.sqrt(-2 * dlog(p));
    return (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  if (p > 1 - lo) {
    const q = Math.sqrt(-2 * dlog(1 - p));
    return -(((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) / (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1);
}

const clampU = (v: number, lo: number = UNCERTAINTY.clampLo, hi: number = UNCERTAINTY.clampHi): number => Math.min(hi, Math.max(lo, v));

/** The standard-normal scores (one per uncertain input) of trial `index`: the Latin-hypercube draw before it is turned into multipliers. */
export function trialScores(masterSeed: number, index: number): [number, number, number, number] {
  const batch = Math.floor(index / LHS_BATCH);
  const k = index - batch * LHS_BATCH;
  const out: [number, number, number, number] = [0, 0, 0, 0];
  for (let p = 0; p < 4; p++) {
    const rng = new SeededRandom(deriveSeed(masterSeed ^ 0x5bd1e995, batch * 4 + p));
    // a shuffled order of the slices, then a position inside each slice
    const slice = Array.from({ length: LHS_BATCH }, (_, i) => i);
    for (let i = LHS_BATCH - 1; i > 0; i--) { const j = rng.int(i + 1); const t = slice[i]!; slice[i] = slice[j]!; slice[j] = t; }
    let within = 0;
    for (let i = 0; i <= k; i++) within = rng.next();
    out[p] = normalQuantile((slice[k]! + within) / LHS_BATCH);
  }
  return out;
}

/** The multipliers trial `index` uses (each has median 1; see constants.UNCERTAINTY for the spreads and the limits). */
export function trialParams(masterSeed: number, index: number): TrialParams {
  const z = trialScores(masterSeed, index);
  return {
    preMovement: clampU(dexp(UNCERTAINTY.preMovementSigma * z[0]), UNCERTAINTY.preMovementLo, UNCERTAINTY.preMovementHi),
    speed: clampU(1 + UNCERTAINTY.walkingSpeedSigma * z[1]),
    doorFlow: clampU(1 + UNCERTAINTY.doorFlowSigma * z[2]),
    timeGap: clampU(1 + UNCERTAINTY.timeGapSigma * z[3]),
  };
}
