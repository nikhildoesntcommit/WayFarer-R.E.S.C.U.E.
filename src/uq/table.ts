/** Reading the per-trial table a result carries (one row per trial, named columns). */
import type { SimulationResult } from '../types';

export interface TrialTable { columns: string[]; data: Float32Array; rows: number }

export function trialTable(result: Pick<SimulationResult, 'trials'>): TrialTable | null {
  const t = result.trials;
  if (!t || t.columns.length === 0) return null;
  return { columns: t.columns, data: t.data, rows: t.data.length / t.columns.length };
}

/** One column as plain numbers (NaN where a trial has no value). Throws if the column does not exist. */
export function column(t: TrialTable, name: string): number[] {
  const c = t.columns.indexOf(name);
  if (c < 0) throw new Error(`no column "${name}" in the trial table`);
  const out = new Array<number>(t.rows);
  for (let r = 0; r < t.rows; r++) out[r] = t.data[r * t.columns.length + c]!;
  return out;
}

export const columnsStarting = (t: TrialTable, prefix: string): string[] => t.columns.filter((c) => c.startsWith(prefix));

export function meanOf(v: number[]): number {
  let s = 0;
  let n = 0;
  for (const x of v) if (Number.isFinite(x)) { s += x; n++; }
  return n > 0 ? s / n : NaN;
}

export function sdOf(v: number[]): number {
  const m = meanOf(v);
  let s = 0;
  let n = 0;
  for (const x of v) if (Number.isFinite(x)) { s += (x - m) * (x - m); n++; }
  return n > 1 ? Math.sqrt(s / (n - 1)) : 0;
}

export function quantile(v: number[], q: number): number {
  const s = v.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (s.length === 0) return NaN;
  const pos = Math.min(1, Math.max(0, q)) * (s.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo]! * (1 - (pos - lo)) + s[hi]! * (pos - lo);
}
