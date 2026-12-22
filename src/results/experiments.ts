/**
 * What would change the answer. The same people and the same trials are run again with one thing altered, so the
 * difference is the effect of that one thing and not of chance. The results page draws the differences, and the
 * on-device model reasons from them: which change is worth making cannot be read off the figures of a single run.
 */
import { applyAction } from '../ai/findings';
import { ANALYSIS, EXPERIMENTS, KNOWLEDGE } from '../constants';
import { everydayExits, exitKnowledgeOf } from '../engine/knowledge';
import { startMonteCarlo } from '../engine/montecarlo';
import { startMapSimulation } from '../engine/disaster/mapsim';
import type { MapSimInput } from '../engine/disaster/roadGraph';
import type { Plan, SimulationResult } from '../types';
import { column, quantile, trialTable } from '../uq/table';
import type { Measures } from './measures';

export interface Experiment {
  id: string;
  /** what was changed, as it is shown: "Exit A widened from 1.20 m to 1.80 m" */
  label: string;
  /** a trouble that was tried out ("Exit A blocked") rather than an improvement */
  trouble?: boolean;
  /** how long it takes without and with the change (s), over the same trials */
  beforeS: number;
  afterS: number;
  /** people per run who do not get out, or do not reach safety in time */
  lostBefore: number;
  lostAfter: number;
}

/** The time counts only those who get away. When the slowest are caught instead, it falls, and that is no gain. */
export const losesMore = (e: Experiment): boolean => e.afterS < e.beforeS && e.lostAfter > 1.1 * e.lostBefore + 0.5;

export interface Change { id: string; label: string; trouble?: boolean; plan: Plan }

const m2 = (v: number): string => v.toFixed(2);

/** The changes worth trying on this building. Each asks a different question: people, doors, routes, or bad luck. */
export function changesFor(plan: Plan, m: Measures): Change[] {
  const out: Change[] = [];
  const quicker = { asleep: 'typical', slow: 'typical', typical: 'drilled', drilled: 'immediate' } as const;
  const now = plan.response ?? 'typical';
  if (now !== 'immediate') out.push({ id: 'sooner', label: now === 'asleep' ? 'Everyone is awake already' : now === 'slow' ? 'Staff send people out at once' : now === 'typical' ? 'People have practised a drill' : 'Everyone sets off at once', plan: { ...plan, response: quicker[now], ...(now === 'typical' ? { exitKnowledge: 'all' } : { exitKnowledge: exitKnowledgeOf(plan) }) } }); // a drill also shows people the exits

  const know = exitKnowledgeOf(plan);
  if (KNOWLEDGE.onlyEverydayShare[know] > 0 && everydayExits(plan, m.exits.map((e) => e.id))) {
    out.push({ id: 'know', label: 'Everyone knows every exit', plan: { ...plan, exitKnowledge: 'all' } });
  }

  // the door with the most waiting; two in a row are widened together, because one alone only moves the queue
  const doors = m.queues.filter((q) => q.doorId && q.widthM);
  const widen = (p: Plan, id: string, w: number): Plan => applyAction(p, { kind: 'widen_exit', doorId: id, newWidthM: w });
  const wider = (w: number): number => Math.round(w * ANALYSIS.widenFactor * 10) / 10;
  const first = doors[0], second = doors[1];
  const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
  if (first) out.push({ id: 'wider', label: `${cap(first.name)} widened from ${m2(first.widthM!)} m to ${m2(wider(first.widthM!))} m`, plan: widen(plan, first.doorId!, wider(first.widthM!)) });
  if (first && second && second.share >= 0.4 * first.share) out.push({ id: 'both', label: `${cap(first.name)} and ${second.name} both widened by half`, plan: widen(widen(plan, first.doorId!, wider(first.widthM!)), second.doorId!, wider(second.widthM!)) });
  if (!first) { const e = m.exits.find((x) => !x.blocked); if (e) out.push({ id: 'wider', label: `${e.name} widened from ${m2(e.widthM)} m to ${m2(wider(e.widthM))} m`, plan: widen(plan, e.id, wider(e.widthM)) }); }

  const open = m.exits.filter((e) => !e.blocked);
  const busy = open[0], idle = open[open.length - 1];
  if (busy && idle && busy !== idle && plan.hazards.length === 0 && busy.share > 1.5 * idle.share) {
    // the group whose size comes nearest to evening the two out
    const over = (busy.people - idle.people) / 2;
    const group = m.areas.filter((a) => a.mainExit === busy.name).sort((a, b) => Math.abs(a.people - over) - Math.abs(b.people - over))[0];
    if (group) out.push({ id: 'reroute', label: `${group.name} told to use ${idle.name}`, plan: { ...plan, clusterExitAssignment: { ...(plan.clusterExitAssignment ?? {}), [group.id]: idle.id } } });
  }
  if (busy && open.length > 1) out.push({ id: 'shut', trouble: true, label: `${busy.name} blocked`, plan: { ...plan, hazards: [...plan.hazards, { id: 'experiment-shut', kind: 'blocked_exit', doorId: busy.id, activeAtSeconds: 0 }] } });

  if (m.people >= 8) {
    const fewer = (n: number): number => Math.round(n * (1 - EXPERIMENTS.fewerShare));
    out.push({ id: 'fewer', label: 'A quarter fewer people inside', plan: { ...plan, clusters: plan.clusters.map((c) => ({ ...c, people: fewer(c.people) })), hotspots: plan.hotspots.map((h) => ({ ...h, people: fewer(h.people) })) } });
  }
  return out;
}

export interface Running { promise: Promise<Experiment | null>; cancel: () => void }

const lostOf = (r: SimulationResult): number => (r.casualties + r.remaining) / Math.max(1, r.runs);

/** One change on a building. `null` when the change cannot be simulated (a door wider than its wall, say). */
export function tryChange(c: Change, base: SimulationResult, plan: Plan): Running {
  const table = trialTable(base);
  const all = table ? column(table, 'lastOut') : [];
  const people = base.totalPeople ?? 0;
  const runs = Math.min(base.runs, people > EXPERIMENTS.largeCrowd ? EXPERIMENTS.runsLarge : EXPERIMENTS.runs);
  const h = startMonteCarlo(c.plan, runs, plan.masterSeed);
  return {
    cancel: h.cancel,
    promise: h.promise.then(({ result }) => {
      // The change is measured on the very trials that were run again, as a proportion, and put on the time the page gives:
      // a smaller number of trials has a middle a little away from it, and the page must not show two "usual" times.
      const same = all.length >= runs ? quantile(Array.from(all).slice(0, runs).filter(Number.isFinite), 0.5) : base.p50;
      return { id: c.id, label: c.label, trouble: c.trouble, beforeS: base.p50, afterS: same > 0 ? (result.p50 * base.p50) / same : result.p50, lostBefore: lostOf(base), lostAfter: lostOf(result) };
    }).catch(() => null),
  };
}

export interface MapChange { id: string; label: string; trouble?: boolean; input: MapSimInput }

/** The same questions for a region: people, roads, shelters. */
export function mapChangesFor(input: MapSimInput): MapChange[] {
  return [
    { id: 'sooner', label: 'People set off twice as quickly', input: { ...input, departFactor: 0.5 } },
    { id: 'later', trouble: true, label: 'People wait twice as long before leaving', input: { ...input, departFactor: 2 } },
    { id: 'roads', label: 'Both sides of every road run outwards', input: { ...input, roadFactor: 2 } },
  ];
}

export function tryMapChange(c: MapChange, before: SimulationResult): Running {
  const h = startMapSimulation(c.input, before.runs, c.input.masterSeed);
  return { cancel: h.cancel, promise: h.promise.then((r) => ({ id: c.id, label: c.label, trouble: c.trouble, beforeS: before.p50, afterS: r.p50, lostBefore: lostOf(before), lostAfter: lostOf(r) })).catch(() => null) };
}
