/**
 * VV-03. Numerical tests: does the answer converge as the time step and the navigation cell shrink, as the number of
 * trials grows, and is it independent of the seed? One trial of a crowd is chaotic (a different step changes who reaches
 * a door first), so every setting is run on the same set of seeds and the per-seed results are averaged: the difference
 * between two settings is then the discretisation error plus a stated amount of noise, not noise alone.
 *
 * Observed order of convergence from three settings h, h/2, h/4 (Richardson): p = log2(|f(h) - f(h/2)| / |f(h/2) - f(h/4)|).
 * It is reported only when the two differences stand out from the noise; otherwise "within noise", which is itself the
 * answer that matters (the discretisation error is smaller than what one evacuation differs from the next).
 */
import { SIM } from '../../constants';
import { SeededRandom } from '../../utils/seeds';
import { buildSimContext } from '../context';
import { runMonteCarloSync } from '../pipeline';
import { simulateRun } from '../run';
import { sampleAgents } from '../sampling';
import type { Plan } from '../../types';
import { PLAIN, rectWalls, vvPlan } from './build';

/** 200 people, two exits of different widths: the same room section 4 of the validation record has always used. */
export function convergenceRoom(metresPerCell?: number): Plan {
  return vvPlan({
    walls: rectWalls(0, 0, 12, 12),
    doors: [{ id: 'south', wall: 'w-bottom', at: [6, 0], width: 1.2 }, { id: 'east', wall: 'w-right', at: [12, 6], width: 0.9 }],
    areas: [{ rect: [1, 1, 11, 9], people: 200 }],
    metresPerCell,
  });
}

export interface SettingResult {
  dtS: number;
  cell: number;
  /** per-seed mean evacuation time and last person out (s), in seed order */
  mean: number[];
  last: number[];
}

export function runSetting(dtS: number, cell: number, seeds: number): SettingResult {
  const ctx = buildSimContext(convergenceRoom(cell));
  const mean: number[] = [];
  const last: number[] = [];
  for (let s = 1; s <= seeds; s++) {
    const r = simulateRun(ctx, sampleAgents(ctx, new SeededRandom(1000 + s), PLAIN), { ...PLAIN, dtS, noDensity: true });
    mean.push(r.evacuationTimes.reduce((a, b) => a + b, 0) / Math.max(1, r.evacuationTimes.length));
    last.push(r.lastCompletion);
  }
  return { dtS, cell, mean, last };
}

const avg = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length;
const sd = (v: number[]): number => { const m = avg(v); return Math.sqrt(v.reduce((a, b) => a + (b - m) * (b - m), 0) / Math.max(1, v.length - 1)); };

/** Paired difference of two settings on the same seeds: relative to the reference, with a 95 % half-width. */
export function pairedChange(a: number[], ref: number[]): { rel: number; halfRel: number } {
  const d = a.map((v, k) => v - ref[k]!);
  const m = avg(ref);
  return { rel: avg(d) / m, halfRel: (1.96 * sd(d)) / Math.sqrt(d.length) / m };
}

export interface Ladder {
  /** what varied: 'time step' or 'navigation cell' */
  what: string;
  values: number[];
  /** average over seeds of each setting, coarse to fine */
  mean: number[];
  last: number[];
  /** change of the default setting against the finest, with its 95 % half-width (relative) */
  defaultVsFinest: { mean: { rel: number; halfRel: number }; last: { rel: number; halfRel: number } };
  /** observed order from the three settings, or null when the differences are within the noise */
  order: { mean: number | null; last: number | null };
}

function observedOrder(f: number[], half: number[]): number | null {
  const d1 = Math.abs(f[0]! - f[1]!);
  const d2 = Math.abs(f[1]! - f[2]!);
  // both differences must stand clear of their noise, or the ratio means nothing
  if (d1 <= 2 * half[0]! || d2 <= 2 * half[1]!) return null;
  return Math.log2(d1 / d2);
}

function ladder(what: string, settings: SettingResult[], value: (s: SettingResult) => number, isDefault: (s: SettingResult) => boolean): Ladder {
  const finest = settings[settings.length - 1]!;
  const def = settings.find(isDefault)!;
  const half = (k: 'mean' | 'last') => [0, 1].map((i) => pairedChange(settings[i]![k], settings[i + 1]![k]).halfRel * avg(settings[i + 1]![k]));
  return {
    what,
    values: settings.map(value),
    mean: settings.map((s) => avg(s.mean)),
    last: settings.map((s) => avg(s.last)),
    defaultVsFinest: { mean: pairedChange(def.mean, finest.mean), last: pairedChange(def.last, finest.last) },
    order: { mean: observedOrder(settings.map((s) => avg(s.mean)), half('mean')), last: observedOrder(settings.map((s) => avg(s.last)), half('last')) },
  };
}

/** Time step 0.2, 0.1 (the default), 0.05 s at the default cell; cell 0.5, 0.25 (the default), 0.125 m at the default step. */
export function convergenceLadders(seeds = 16): { step: Ladder; grid: Ladder } {
  const cell = SIM.defaultMetresPerCell;
  const step = [0.2, 0.1, 0.05].map((dt) => runSetting(dt, cell, seeds));
  const grid = [0.5, 0.25, 0.125].map((c) => runSetting(SIM.dtS, c, seeds));
  return {
    step: ladder('time step (s)', step, (s) => s.dtS, (s) => s.dtS === SIM.dtS),
    grid: ladder('navigation cell (m)', grid, (s) => s.cell, (s) => s.cell === cell),
  };
}

/**
 * Trial-count convergence and seed independence: the 95th percentile and its interval at 40, 80, 160 and 320 trials of
 * the same plan; the width should fall as one over the square root of the trial count (slope -0.5 on log-log axes).
 * Then five master seeds at 200 trials: their answers should lie within one another's intervals.
 */
export function trialConvergence(): { trials: number[]; p95: number[]; halfWidth: number[]; slope: number; seeds: { seed: number; p95: number; lo: number; hi: number }[] } {
  const plan = convergenceRoom();
  const trials = [40, 80, 160, 320];
  const p95: number[] = [];
  const halfWidth: number[] = [];
  for (const n of trials) {
    const r = runMonteCarloSync(plan, n, 77, undefined, { noDensity: true }).result;
    p95.push(r.p95);
    halfWidth.push((r.ci95P95Upper - r.ci95P95Lower) / 2);
  }
  const xs = trials.map((n) => Math.log(n));
  const ys = halfWidth.map((h) => Math.log(Math.max(1e-9, h)));
  const mx = avg(xs);
  const my = avg(ys);
  const slope = xs.reduce((s, x, k) => s + (x - mx) * (ys[k]! - my), 0) / xs.reduce((s, x) => s + (x - mx) * (x - mx), 0);
  const seeds = [11, 22, 33, 44, 55].map((seed) => {
    const r = runMonteCarloSync(plan, 200, seed, undefined, { noDensity: true }).result;
    return { seed, p95: r.p95, lo: r.ci95P95Lower, hi: r.ci95P95Upper };
  });
  return { trials, p95, halfWidth, slope, seeds };
}
