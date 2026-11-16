/**
 * UQ-08. What do the worst trials have in common? The slowest 5 % of trials (at least three) are compared with all of
 * them: which uncertain inputs were unusual, which exits carried more or fewer people, where the longest wait was, and
 * which people and which area were last out.
 */
import { PARAM_NAMES } from './lhs';
import { PARAM_LABELS } from './sensitivity';
import { column, columnsStarting, meanOf, sdOf, type TrialTable } from './table';

export interface TailFact {
  /** what is being compared */
  what: 'input' | 'exit-load' | 'exit-wait' | 'last-kind' | 'last-area';
  /** the column's own name part (an input name, an exit id, a kind, an area id) */
  key: string;
  label: string;
  /** mean in the worst trials and in all trials */
  worst: number;
  all: number;
  /** (worst - all) in standard deviations of the trial-to-trial spread: how unusual the worst trials are in this respect */
  effect: number;
}

export interface TailAnalysis {
  /** trial numbers of the worst trials */
  trials: number[];
  /** they are the trials in which the last person left later than this (s) */
  thresholdS: number;
  worstMeanS: number;
  allMeanS: number;
  /** facts sorted by how unusual they are; only those at least half a standard deviation out are kept */
  facts: TailFact[];
}

export function tailAnalysis(t: TrialTable, labelOf: (kind: 'exit' | 'area', id: string) => string = (_k, id) => id, share = 0.05): TailAnalysis | null {
  const last = column(t, 'lastOut');
  const trialNo = column(t, 'trial');
  const valid = last.map((v, r) => ({ v, r })).filter((x) => Number.isFinite(x.v)).sort((a, b) => b.v - a.v);
  if (valid.length < 20) return null;
  const k = Math.max(3, Math.round(valid.length * share));
  const worstRows = valid.slice(0, k).map((x) => x.r);
  const inWorst = new Set(worstRows);
  const facts: TailFact[] = [];
  const compare = (what: TailFact['what'], name: string, key: string, label: string): void => {
    const col = column(t, name);
    const sd = sdOf(col);
    const all = meanOf(col);
    const worst = meanOf(col.filter((_, r) => inWorst.has(r)));
    if (!Number.isFinite(worst) || !Number.isFinite(all)) return;
    facts.push({ what, key, label, worst, all, effect: sd > 1e-9 ? (worst - all) / sd : 0 });
  };
  for (const p of PARAM_NAMES) compare('input', p, p, PARAM_LABELS[p]);
  for (const c of columnsStarting(t, 'load:')) compare('exit-load', c, c.slice(5), labelOf('exit', c.slice(5)));
  for (const c of columnsStarting(t, 'queueMax:')) compare('exit-wait', c, c.slice(9), labelOf('exit', c.slice(9)));
  // who was last: in each worst trial, the kind and the area whose last person left latest
  const lastOf = (prefix: string, what: 'last-kind' | 'last-area', label: (id: string) => string): void => {
    const cols = columnsStarting(t, prefix);
    if (cols.length < 2) return;
    const data = cols.map((c) => column(t, c));
    const countLast = (rows: number[]): number[] => {
      const n = new Array<number>(cols.length).fill(0);
      for (const r of rows) {
        let best = -1;
        for (let j = 0; j < cols.length; j++) if (Number.isFinite(data[j]![r]!) && (best < 0 || data[j]![r]! > data[best]![r]!)) best = j;
        if (best >= 0) n[best] = n[best]! + 1;
      }
      return n;
    };
    const w = countLast(worstRows);
    const a = countLast(valid.map((x) => x.r));
    cols.forEach((c, j) => {
      const worst = w[j]! / worstRows.length;
      const all = a[j]! / valid.length;
      // effect: difference of shares against the spread of a share over this many trials
      const se = Math.sqrt(Math.max(1e-9, all * (1 - all)) / worstRows.length);
      if (worst > 0 || all > 0) facts.push({ what, key: c.slice(prefix.length), label: label(c.slice(prefix.length)), worst, all, effect: (worst - all) / se });
    });
  };
  lastOf('last:', 'last-kind', (id) => id);
  lastOf('areaLast:', 'last-area', (id) => labelOf('area', id));
  facts.sort((x, y) => Math.abs(y.effect) - Math.abs(x.effect));
  return {
    trials: worstRows.map((r) => trialNo[r]!), thresholdS: valid[k - 1]!.v,
    worstMeanS: meanOf(worstRows.map((r) => last[r]!)), allMeanS: meanOf(valid.map((x) => x.v)),
    facts: facts.filter((f) => Math.abs(f.effect) >= 0.5),
  };
}
