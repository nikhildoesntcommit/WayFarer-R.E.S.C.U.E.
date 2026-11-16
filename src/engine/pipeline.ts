import { APP, MONTE_CARLO, SIM } from '../constants';
import type { Cell, Plan, SimulationResult } from '../types';
import { bootstrapPercentileCI, mean, percentileSorted, stdDev } from '../utils/stats';
import { deriveSeed, SeededRandom } from '../utils/seeds';
import { totalPeople } from '../utils/sources';
import { buildSimContext, sampleAgents, simulateRun, type RunResult, type SimContext, type SimOptions, type TraceFrame } from './agents';

export interface ProgressInfo {
  completed: number;
  total: number;
  p50: number;
  p95: number;
}

export interface PipelineOutput {
  result: SimulationResult;
  ctx: SimContext;
  trace?: TraceFrame[];
}

/**
 * How many trials a plan gets. Small and medium crowds get the full 200; very large crowds get fewer because each trial
 * is costly. The number depends only on the plan (never on how fast the device is), so a result is reproducible anywhere.
 */
export function plannedRuns(plan: Pick<Plan, 'clusters'> & Partial<Pick<Plan, 'hotspots'>>): number {
  const people = Math.max(1, totalPeople(plan));
  return Math.max(MONTE_CARLO.minRuns, Math.min(MONTE_CARLO.defaultRuns, Math.round(MONTE_CARLO.agentRunBudget / people)));
}

/** What the aggregation needs to know about the plan, without the routing fields (small enough to post between threads). */
export interface AggMeta {
  rows: number;
  cols: number;
  exitIds: string[];
  capacities: number[];
  timeLimitS: number;
  clusterIds: string[];
  clusterPeople: number[];
  unreachable: string[];
  totalPeople: number;
}

export function metaOf(ctx: SimContext): AggMeta {
  return {
    rows: ctx.grid.rows,
    cols: ctx.grid.cols,
    exitIds: [...ctx.exitIds],
    capacities: Array.from(ctx.capacity),
    timeLimitS: ctx.timeLimitS,
    clusterIds: ctx.clusters.map((c) => c.id),
    clusterPeople: ctx.clusters.map((c) => c.people),
    unreachable: [...ctx.unreachableClusters],
    totalPeople: ctx.totalPeople,
  };
}

/** Running totals over trials. One per worker thread; `absorb` merges another one into this. Plain data, so it can be posted. */
export interface Tally {
  idx: number[];
  last: number[]; // time the last person left, NaN if nobody got out
  t95: number[];
  times: number[]; // every evacuee's time, all trials
  evacuated: number;
  casualties: number;
  remaining: number;
  trapped: number;
  notFinished: number;
  conservation: boolean;
  exitLoad: Float64Array;
  waitSum: Float64Array;
  waitCount: Float64Array;
  waitMaxSum: Float64Array;
  flowPeople: Float64Array;
  flowSeconds: Float64Array;
  heat: Float64Array;
  crit: Float64Array;
  casualtyXY: number[];
  clusterTimeSum: Float64Array;
  clusterTimeCount: Float64Array;
  clusterExit: Float64Array; // [cluster * E + exit]
  // ---- crowd measurement (ENG-08, ENG-09) and where the time went (ANL-01), summed over trials ----
  densSum: Float64Array; // per cell: density integrated over time
  occS: Float64Array; // per cell: seconds occupied
  congS: Float64Array; // per cell: seconds at level of service E or worse
  pressPeak: Float64Array; // per cell: sum over trials of the peak crowd pressure
  pressS: Float64Array;
  shearS: Float64Array;
  delayS: Float64Array; // per cell: person-seconds lost
  delayTau: Float64Array;
  losPersonS: Float64Array; // person-seconds at each level of service
  crushPeople: number;
  clusterSplit: Float64Array; // [cluster * 3 + part]
}

export function newTally(meta: AggMeta): Tally {
  const E = meta.exitIds.length;
  const C = meta.clusterIds.length;
  const cells = meta.rows * meta.cols;
  return {
    idx: [], last: [], t95: [], times: [], evacuated: 0, casualties: 0, remaining: 0, trapped: 0, notFinished: 0, conservation: true,
    exitLoad: new Float64Array(E), waitSum: new Float64Array(E), waitCount: new Float64Array(E), waitMaxSum: new Float64Array(E),
    flowPeople: new Float64Array(E), flowSeconds: new Float64Array(E),
    heat: new Float64Array(cells), crit: new Float64Array(cells), casualtyXY: [],
    clusterTimeSum: new Float64Array(C), clusterTimeCount: new Float64Array(C), clusterExit: new Float64Array(C * E),
    densSum: new Float64Array(cells), occS: new Float64Array(cells), congS: new Float64Array(cells), pressPeak: new Float64Array(cells),
    pressS: new Float64Array(cells), shearS: new Float64Array(cells), delayS: new Float64Array(cells), delayTau: new Float64Array(cells),
    losPersonS: new Float64Array(6), crushPeople: 0, clusterSplit: new Float64Array(C * 3),
  };
}

const addInto = (a: Float64Array, b: ArrayLike<number>): void => { for (let i = 0; i < a.length; i++) a[i] = a[i]! + b[i]!; };

export function addRun(tally: Tally, meta: AggMeta, index: number, r: RunResult): void {
  const E = meta.exitIds.length;
  tally.idx.push(index);
  tally.last.push(r.evacuationTimes.length > 0 ? r.lastCompletion : NaN);
  tally.t95.push(r.t95People);
  for (const t of r.evacuationTimes) tally.times.push(t);
  tally.evacuated += r.evacuationTimes.length;
  tally.casualties += r.casualties;
  tally.remaining += r.remaining;
  tally.trapped += r.trapped;
  tally.notFinished += r.notFinished;
  if (!r.conservationOk || r.trapped + r.notFinished !== r.remaining) tally.conservation = false;
  meta.exitIds.forEach((id, e) => {
    const load = r.exitLoads.get(id) ?? 0;
    tally.exitLoad[e] = tally.exitLoad[e]! + load;
    tally.waitSum[e] = tally.waitSum[e]! + r.queueWaitSum[e]!;
    tally.waitCount[e] = tally.waitCount[e]! + r.queueCount[e]!;
    tally.waitMaxSum[e] = tally.waitMaxSum[e]! + r.queueMax[e]!;
    const span = r.exitLastT[e]! - r.exitFirstT[e]!;
    if (load >= 5 && span > 1) { tally.flowPeople[e] = tally.flowPeople[e]! + (load - 1); tally.flowSeconds[e] = tally.flowSeconds[e]! + span; }
  });
  const n = tally.heat.length;
  for (let i = 0; i < n; i++) {
    tally.heat[i] = tally.heat[i]! + r.densityAccum[i]!;
    tally.crit[i] = tally.crit[i]! + r.critSeconds[i]!;
  }
  const d = r.density;
  addInto(tally.densSum, d.sum);
  addInto(tally.occS, d.occupiedS);
  addInto(tally.congS, d.congestedS);
  addInto(tally.pressPeak, d.pressurePeak);
  addInto(tally.pressS, d.pressureS);
  addInto(tally.shearS, d.shearS);
  addInto(tally.delayS, r.delayCell);
  addInto(tally.delayTau, r.delayTau);
  addInto(tally.losPersonS, d.losPersonS);
  addInto(tally.clusterSplit, r.clusterSplit);
  tally.crushPeople += r.crushPeople;
  for (const c of r.casualtyCells) tally.casualtyXY.push(c.x, c.y);
  for (let c = 0; c < meta.clusterIds.length; c++) {
    tally.clusterTimeSum[c] = tally.clusterTimeSum[c]! + r.clusterTimeSum[c]!;
    tally.clusterTimeCount[c] = tally.clusterTimeCount[c]! + r.clusterTimeCount[c]!;
    for (let e = 0; e < E; e++) tally.clusterExit[c * E + e] = tally.clusterExit[c * E + e]! + r.clusterExitCounts[c]![e]!;
  }
}

export function absorb(into: Tally, other: Tally): void {
  into.idx.push(...other.idx);
  into.last.push(...other.last);
  into.t95.push(...other.t95);
  for (const t of other.times) into.times.push(t);
  into.evacuated += other.evacuated;
  into.casualties += other.casualties;
  into.remaining += other.remaining;
  into.trapped += other.trapped;
  into.notFinished += other.notFinished;
  into.conservation &&= other.conservation;
  const addTo = (a: Float64Array, b: Float64Array) => { for (let i = 0; i < a.length; i++) a[i] = a[i]! + b[i]!; };
  addTo(into.exitLoad, other.exitLoad);
  addTo(into.waitSum, other.waitSum);
  addTo(into.waitCount, other.waitCount);
  addTo(into.waitMaxSum, other.waitMaxSum);
  addTo(into.flowPeople, other.flowPeople);
  addTo(into.flowSeconds, other.flowSeconds);
  addTo(into.heat, other.heat);
  addTo(into.crit, other.crit);
  for (const v of other.casualtyXY) into.casualtyXY.push(v);
  addTo(into.clusterTimeSum, other.clusterTimeSum);
  addTo(into.clusterTimeCount, other.clusterTimeCount);
  addTo(into.clusterExit, other.clusterExit);
  addTo(into.densSum, other.densSum);
  addTo(into.occS, other.occS);
  addTo(into.congS, other.congS);
  addTo(into.pressPeak, other.pressPeak);
  addTo(into.pressS, other.pressS);
  addTo(into.shearS, other.shearS);
  addTo(into.delayS, other.delayS);
  addTo(into.delayTau, other.delayTau);
  addTo(into.losPersonS, other.losPersonS);
  addTo(into.clusterSplit, other.clusterSplit);
  into.crushPeople += other.crushPeople;
}

/** Totals -> the specification's SimulationResult (§6.6). */
export function finalizeTally(tally: Tally, meta: AggMeta, masterSeed: number): SimulationResult {
  const runs = tally.idx.length;
  const E = meta.exitIds.length;
  let conservation = tally.conservation;
  if (tally.evacuated + tally.casualties + tally.remaining !== runs * meta.totalPeople) conservation = false;

  // per-trial values in trial order, whichever thread ran them
  const order = tally.idx.map((_, k) => k).sort((a, b) => tally.idx[a]! - tally.idx[b]!);
  const lastInOrder = order.map((k) => tally.last[k]!).filter((v) => Number.isFinite(v));
  const exitTimes = Float32Array.from(lastInOrder);
  const sortedExit = Float64Array.from(lastInOrder).sort();
  const sortedT95 = Float64Array.from(order.map((k) => tally.t95[k]!).filter((v) => Number.isFinite(v))).sort();
  const completion = Float32Array.from(tally.times).sort();
  const ci = bootstrapPercentileCI(sortedExit, masterSeed ^ 0x9e3779b9, MONTE_CARLO.bootstrapIterations);

  const exitLoads: Record<string, number> = {};
  const exitUtilisation: Record<string, number> = {};
  const exitQueueTimes: Record<string, number> = {};
  const exitQueueMaxTimes: Record<string, number> = {};
  const exitFlowRates: Record<string, number> = {};
  const exitCapacities: Record<string, number> = {};
  meta.exitIds.forEach((id, e) => {
    exitLoads[id] = runs > 0 ? tally.exitLoad[e]! / runs : 0;
    exitUtilisation[id] = meta.totalPeople > 0 && runs > 0 ? tally.exitLoad[e]! / runs / meta.totalPeople : 0;
    exitQueueTimes[id] = tally.waitCount[e]! > 0 ? tally.waitSum[e]! / tally.waitCount[e]! : 0;
    exitQueueMaxTimes[id] = runs > 0 ? tally.waitMaxSum[e]! / runs : 0;
    exitFlowRates[id] = tally.flowSeconds[e]! > 0 ? tally.flowPeople[e]! / tally.flowSeconds[e]! : 0;
    exitCapacities[id] = meta.capacities[e] ?? 0;
  });

  const cells = meta.rows * meta.cols;
  const heat = new Float32Array(cells);
  let peakI = 0;
  let critI = 0;
  for (let i = 0; i < cells; i++) {
    heat[i] = runs > 0 ? tally.heat[i]! / runs : 0;
    if (tally.heat[i]! > tally.heat[peakI]!) peakI = i;
    if (tally.crit[i]! > tally.crit[critI]!) critI = i;
  }
  const cellOf = (i: number): Cell => ({ row: (i / meta.cols) | 0, col: i % meta.cols });

  // casualty hot spots: 2 m² bins, mean casualties per run
  const bins = new Map<string, { n: number; x: number; y: number }>();
  for (let k = 0; k + 1 < tally.casualtyXY.length; k += 2) {
    const bx = Math.floor(tally.casualtyXY[k]! / SIM.casualtyBinM);
    const by = Math.floor(tally.casualtyXY[k + 1]! / SIM.casualtyBinM);
    const key = `${bx},${by}`;
    const b = bins.get(key) ?? { n: 0, x: (bx + 0.5) * SIM.casualtyBinM, y: (by + 0.5) * SIM.casualtyBinM };
    b.n++;
    bins.set(key, b);
  }
  let hotspot: { x: number; y: number; meanPerRun: number } | undefined;
  for (const b of bins.values()) if (!hotspot || b.n / runs > hotspot.meanPerRun) hotspot = { x: b.x, y: b.y, meanPerRun: b.n / runs };

  const clusterMeanTimes: Record<string, number> = {};
  const clusterExitShare: Record<string, Record<string, number>> = {};
  const clusterPeople: Record<string, number> = {};
  meta.clusterIds.forEach((id, c) => {
    clusterMeanTimes[id] = tally.clusterTimeCount[c]! > 0 ? tally.clusterTimeSum[c]! / tally.clusterTimeCount[c]! : NaN;
    clusterPeople[id] = meta.clusterPeople[c]!;
    let tot = 0;
    for (let e = 0; e < E; e++) tot += tally.clusterExit[c * E + e]!;
    clusterExitShare[id] = Object.fromEntries(meta.exitIds.map((x, e) => [x, tot > 0 ? tally.clusterExit[c * E + e]! / tot : 0]));
  });

  // ---- crowd maps (means over trials) and the split of people's time ----
  const perTrial = (src: Float64Array): Float32Array => { const out = new Float32Array(cells); if (runs > 0) for (let i = 0; i < cells; i++) out[i] = src[i]! / runs; return out; };
  const meanDensity = new Float32Array(cells);
  for (let i = 0; i < cells; i++) meanDensity[i] = tally.occS[i]! > 0 ? tally.densSum[i]! / tally.occS[i]! : 0;
  const delayTau = new Float32Array(cells);
  for (let i = 0; i < cells; i++) delayTau[i] = tally.delayS[i]! > 0 ? tally.delayTau[i]! / tally.delayS[i]! : 0;
  const split = { react: 0, free: 0, delayed: 0 };
  const clusterTimeSplit: Record<string, { react: number; free: number; delayed: number }> = {};
  meta.clusterIds.forEach((id, c) => {
    const n = tally.clusterTimeCount[c]!;
    split.react += tally.clusterSplit[3 * c]!;
    split.free += tally.clusterSplit[3 * c + 1]!;
    split.delayed += tally.clusterSplit[3 * c + 2]!;
    clusterTimeSplit[id] = n > 0 ? { react: tally.clusterSplit[3 * c]! / n, free: tally.clusterSplit[3 * c + 1]! / n, delayed: tally.clusterSplit[3 * c + 2]! / n } : { react: NaN, free: NaN, delayed: NaN };
  });
  const out = Math.max(1, tally.evacuated);
  return {
    maps: {
      meanDensity, congestedS: perTrial(tally.congS), crushS: perTrial(tally.crit), pressurePeak: perTrial(tally.pressPeak),
      pressureS: perTrial(tally.pressS), shearS: perTrial(tally.shearS), delayS: perTrial(tally.delayS), delayTau,
    },
    losPersonSeconds: Array.from(tally.losPersonS, (v) => (runs > 0 ? v / runs : 0)),
    crushPeople: runs > 0 ? tally.crushPeople / runs : 0,
    timeSplit: { react: split.react / out, free: split.free / out, delayed: split.delayed / out },
    clusterTimeSplit,
    strategy: 'as_marked',
    runs,
    completionTimes: completion,
    exitTimes,
    p50: percentileSorted(sortedExit, 50),
    p95: percentileSorted(sortedExit, 95),
    mean: mean(sortedExit),
    stdDev: stdDev(sortedExit),
    ci95P50Lower: ci.p50Lower,
    ci95P50Upper: ci.p50Upper,
    ci95P95Lower: ci.p95Lower,
    ci95P95Upper: ci.p95Upper,
    evacuated: tally.evacuated,
    casualties: tally.casualties,
    remaining: tally.remaining,
    unreachable: [...meta.unreachable],
    exitLoads,
    exitUtilisation,
    exitQueueTimes,
    densityHeatmap: heat,
    heatmapRows: meta.rows,
    heatmapCols: meta.cols,
    conservationPass: conservation,
    totalPeople: meta.totalPeople,
    exitQueueMaxTimes,
    peakDensity: heat[peakI] ?? 0,
    peakDensityCell: cellOf(peakI),
    bottleneckSeconds: runs > 0 ? tally.crit[critI]! / runs : 0,
    bottleneckCell: cellOf(critI),
    casualtyHotspot: hotspot,
    clusterMeanTimes,
    clusterExitShare,
    clusterPeople,
    p05: percentileSorted(sortedExit, 5),
    t95People: percentileSorted(sortedT95, 50),
    exitFlowRates,
    exitCapacities,
    engine: APP.modelVersion,
    trapped: tally.trapped,
    notFinished: tally.notFinished,
    timeLimitS: meta.timeLimitS,
  };
}

/** Aggregate per-run outputs (kept for callers that already hold every run). */
export function aggregateResults(ctx: SimContext, runsOut: RunResult[], masterSeed: number): SimulationResult {
  const meta = metaOf(ctx);
  const tally = newTally(meta);
  runsOut.forEach((r, i) => addRun(tally, meta, i, r));
  return finalizeTally(tally, meta, masterSeed);
}

/** One trial, by index: the same index gives the same trial on any thread of any device. */
export function runTrial(ctx: SimContext, masterSeed: number, index: number, opts: SimOptions = {}): RunResult {
  const rng = new SeededRandom(deriveSeed(masterSeed, index));
  const agents = sampleAgents(ctx, rng, opts);
  return simulateRun(ctx, agents, { ...opts, trace: index === 0 && opts.trace !== false });
}

/**
 * Any trial again, with its animation: because trial k is fully determined by (plan, seed, k), a stored result can be
 * replayed without ever having stored the trajectories.
 */
export function replayTrial(planOrCtx: Parameters<typeof buildSimContext>[0] | SimContext, masterSeed: number, index: number, opts: SimOptions = {}): { run: RunResult; trace: TraceFrame[] } {
  const ctx = 'grid' in planOrCtx && 'hazards' in planOrCtx ? (planOrCtx as SimContext) : buildSimContext(planOrCtx);
  const rng = new SeededRandom(deriveSeed(masterSeed, index));
  const run = simulateRun(ctx, sampleAgents(ctx, rng, opts), { ...opts, trace: true });
  return { run, trace: run.trace ?? [] };
}

/** The whole Monte Carlo pipeline, synchronously. The worker fallback, the tests and the what-if comparison use this. */
export function runMonteCarloSync(
  planOrCtx: Parameters<typeof buildSimContext>[0] | SimContext,
  runs: number,
  masterSeed: number,
  onProgress?: (p: ProgressInfo) => void,
  opts: SimOptions = {},
  onTrace?: (trace: TraceFrame[]) => void,
): PipelineOutput {
  const ctx = 'grid' in planOrCtx && 'hazards' in planOrCtx ? (planOrCtx as SimContext) : buildSimContext(planOrCtx);
  const meta = metaOf(ctx);
  const tally = newTally(meta);
  const exitSoFar: number[] = [];
  let trace: TraceFrame[] | undefined;
  for (let r = 0; r < runs; r++) {
    const res = runTrial(ctx, masterSeed, r, opts);
    if (r === 0) {
      trace = res.trace;
      if (trace) onTrace?.(trace);
    }
    res.trace = undefined;
    addRun(tally, meta, r, res);
    if (res.evacuationTimes.length > 0) exitSoFar.push(res.lastCompletion);
    if ((r + 1) % MONTE_CARLO.progressEvery === 0 || r === runs - 1) {
      const s = Float64Array.from(exitSoFar).sort();
      onProgress?.({ completed: r + 1, total: runs, p50: percentileSorted(s, 50), p95: percentileSorted(s, 95) });
    }
  }
  return { result: finalizeTally(tally, meta, masterSeed), ctx, trace };
}
