import { combineCurves } from './curves';
import { APP, CURVES, MONTE_CARLO, SIM } from '../constants';
import type { Cell, Plan, SimulationResult } from '../types';
import { bootstrapPercentileCI, mean, percentileSorted, stdDev } from '../utils/stats';
import { deriveSeed, SeededRandom } from '../utils/seeds';
import { totalPeople } from '../utils/sources';
import { trialParams } from '../uq/lhs';
import { KINDS } from './sampling';
import { spacesOf } from './spaces';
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
  const n = Math.max(MONTE_CARLO.minRuns, Math.min(MONTE_CARLO.defaultRuns, Math.round(MONTE_CARLO.agentRunBudget / people)));
  // whole Latin-hypercube batches only (UQ-02), so that every count the app can stop at covers the uncertain inputs evenly
  return Math.max(MONTE_CARLO.minRuns, Math.floor(n / MONTE_CARLO.stepRuns) * MONTE_CARLO.stepRuns);
}

/**
 * UQ-01. Is the answer settled? The reported figure is the 95th percentile of the time the last person leaves; its 95 %
 * interval comes from the same bootstrap the results show. The run has converged when the half-width of that interval is
 * within `targetRel` of the figure itself. The rule looks only at the trials (in trial order), so it gives the same
 * verdict on any device.
 */
export interface Convergence { converged: boolean; targetRel: number; halfWidthRel: number; trials: number; maxTrials: number }

export function convergenceOf(lastOutInTrialOrder: number[], masterSeed: number, maxTrials: number, targetRel: number = MONTE_CARLO.targetRel): Convergence {
  const sorted = Float64Array.from(lastOutInTrialOrder.filter((v) => Number.isFinite(v))).sort();
  const trials = lastOutInTrialOrder.length;
  if (sorted.length < 2) return { converged: false, targetRel, halfWidthRel: Infinity, trials, maxTrials };
  const ci = bootstrapPercentileCI(sorted, masterSeed ^ 0x9e3779b9, MONTE_CARLO.bootstrapIterations);
  const p95 = percentileSorted(sorted, 95);
  const halfWidthRel = p95 > 0 ? (ci.p95Upper - ci.p95Lower) / 2 / p95 : Infinity;
  return { converged: halfWidthRel <= targetRel, targetRel, halfWidthRel, trials, maxTrials };
}

/** The trial counts at which a converging run stops to ask whether it has converged: 40, 60, 80, ... up to the plan's maximum. */
export function checkpoints(maxTrials: number): number[] {
  const out: number[] = [];
  for (let n = Math.min(MONTE_CARLO.minRuns, maxTrials); n < maxTrials; n += MONTE_CARLO.stepRuns) out.push(n);
  out.push(maxTrials);
  return out;
}

/** What the aggregation needs to know about the plan, without the routing fields (small enough to post between threads). */
export interface AggMeta {
  rows: number;
  cols: number;
  exitIds: string[];
  capacities: number[];
  timeLimitS: number;
  clusterIds: string[];
  /** every door of the plan, in the order the engine indexes them, and its handbook capacity */
  doorIds: string[];
  doorCapacities: number[];
  assembly: { id: string; label: string; capacity: number; capacityAssumed: boolean }[];
  clusterPeople: number[];
  /** RES-06: number of spaces (rooms) the floor divides into (see engine/spaces.ts) */
  roomCount: number;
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
    doorIds: ctx.grid.doorLines.map((l) => l.id),
    doorCapacities: Array.from(ctx.doorCapacity),
    assembly: ctx.assembly.map((a) => ({ id: a.id, label: a.label, capacity: a.capacity, capacityAssumed: a.capacityAssumed })),
    clusterPeople: ctx.clusters.map((c) => c.people),
    roomCount: spacesOf(ctx.grid).count,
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
  // ---- one row per trial (UQ): see trialColumns() ----
  rows: number[];
  kindPeople: Float64Array;
  kindOut: Float64Array;
  kindTimeSum: Float64Array;
  kindSplit: Float64Array;
  /** RES-01: each trial's arrivals per series and bin, with its trial index; RES-03: door passages summed over trials */
  curveIdx: number[];
  curveOut: Uint32Array[];
  doorPass: Float64Array;
  chairBlocked: number;
  usageS: Float64Array;
  speedSum: Float64Array;
  speedN: Float64Array;
  asmLast: number[];
  asmCount: Float64Array;
  /** RES-06: per room, summed over trials (first: sum over the trials in which somebody from it got out, counted in roomFirstN) */
  roomPeople: Float64Array;
  roomOut: Float64Array;
  roomTimeSum: Float64Array;
  roomFirstSum: Float64Array;
  roomFirstN: Float64Array;
}

/** Names of the columns of the per-trial table. */
export function trialColumns(meta: AggMeta): string[] {
  return [
    'trial', 'lastOut', 't95', 'preMovement', 'speed', 'doorFlow', 'timeGap', 'casualties', 'remaining',
    ...meta.exitIds.map((id) => `load:${id}`), ...meta.exitIds.map((id) => `queueMax:${id}`),
    ...KINDS.map((k) => `last:${k}`), ...meta.clusterIds.map((id) => `areaLast:${id}`),
    ...Array.from({ length: meta.roomCount ?? 0 }, (_, s) => `roomLast:${s}`),
  ];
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
    rows: [], kindPeople: new Float64Array(4), kindOut: new Float64Array(4), kindTimeSum: new Float64Array(4), kindSplit: new Float64Array(12),
    curveIdx: [], curveOut: [], doorPass: new Float64Array(meta.doorIds.length * CURVES.bins), chairBlocked: 0, usageS: new Float64Array(cells), speedSum: new Float64Array(cells), speedN: new Float64Array(cells),
    asmLast: [], asmCount: new Float64Array(meta.assembly.length),
    roomPeople: new Float64Array(meta.roomCount ?? 0), roomOut: new Float64Array(meta.roomCount ?? 0), roomTimeSum: new Float64Array(meta.roomCount ?? 0),
    roomFirstSum: new Float64Array(meta.roomCount ?? 0), roomFirstN: new Float64Array(meta.roomCount ?? 0),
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
  addInto(tally.kindPeople, r.kindPeople);
  addInto(tally.kindOut, r.kindOut);
  addInto(tally.kindTimeSum, r.kindTimeSum);
  addInto(tally.kindSplit, r.kindSplit);
  tally.curveIdx.push(index);
  tally.curveOut.push(r.curves.out);
  addInto(tally.doorPass, r.curves.door);
  tally.chairBlocked += r.chairBlocked;
  addInto(tally.usageS, r.usage.usageS);
  addInto(tally.speedSum, r.usage.speedSum);
  addInto(tally.speedN, r.usage.speedN);
  tally.asmLast.push(r.assembly.last);
  addInto(tally.asmCount, r.assembly.counts);
  tally.rows.push(index, r.evacuationTimes.length > 0 ? r.lastCompletion : NaN, r.t95People, r.params.preMovement, r.params.speed, r.params.doorFlow, r.params.timeGap, r.casualties, r.remaining);
  for (const id of meta.exitIds) tally.rows.push(r.exitLoads.get(id) ?? 0);
  for (let e = 0; e < E; e++) tally.rows.push(r.queueMax[e]!);
  for (let k = 0; k < 4; k++) tally.rows.push(r.kindLast[k]!);
  for (let c = 0; c < meta.clusterIds.length; c++) tally.rows.push(r.clusterLast[c]!);
  const R = meta.roomCount ?? 0;
  for (let s = 0; s < R; s++) tally.rows.push(r.rooms.last[s]!);
  addInto(tally.roomPeople, r.rooms.people);
  addInto(tally.roomOut, r.rooms.out);
  addInto(tally.roomTimeSum, r.rooms.timeSum);
  for (let s = 0; s < R; s++) {
    if (Number.isFinite(r.rooms.first[s]!)) { tally.roomFirstSum[s] = tally.roomFirstSum[s]! + r.rooms.first[s]!; tally.roomFirstN[s] = tally.roomFirstN[s]! + 1; }
  }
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
  addTo(into.kindPeople, other.kindPeople);
  addTo(into.kindOut, other.kindOut);
  addTo(into.kindTimeSum, other.kindTimeSum);
  addTo(into.kindSplit, other.kindSplit);
  into.curveIdx.push(...other.curveIdx);
  into.curveOut.push(...other.curveOut);
  addTo(into.doorPass, other.doorPass);
  into.chairBlocked += other.chairBlocked;
  addTo(into.usageS, other.usageS);
  addTo(into.speedSum, other.speedSum);
  addTo(into.speedN, other.speedN);
  into.asmLast.push(...other.asmLast);
  addTo(into.asmCount, other.asmCount);
  addTo(into.roomPeople, other.roomPeople);
  addTo(into.roomOut, other.roomOut);
  addTo(into.roomTimeSum, other.roomTimeSum);
  addTo(into.roomFirstSum, other.roomFirstSum);
  addTo(into.roomFirstN, other.roomFirstN);
  for (const v of other.rows) into.rows.push(v);
}

/** Totals -> the specification's SimulationResult (§6.6). */
export function finalizeTally(tally: Tally, meta: AggMeta, masterSeed: number, maxTrials?: number): SimulationResult {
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
  // ---- the per-trial table, in trial order ----
  const columns = trialColumns(meta);
  const stride = columns.length;
  const table = new Float32Array(runs * stride);
  const rowOrder = Array.from({ length: runs }, (_, k) => k).sort((a, b) => tally.rows[a * stride]! - tally.rows[b * stride]!);
  rowOrder.forEach((src, dst) => { for (let c = 0; c < stride; c++) table[dst * stride + c] = tally.rows[src * stride + c]!; });
  const column = (name: string): number[] => { const c = columns.indexOf(name); return rowOrder.map((src) => tally.rows[src * stride + c]!); };
  const pct = (name: string, q: number): number => percentileSorted(Float64Array.from(column(name).filter((v) => Number.isFinite(v))).sort(), q);
  const byKind = KINDS.map((kind, k) => ({
    kind,
    people: runs > 0 ? tally.kindPeople[k]! / runs : 0,
    out: runs > 0 ? tally.kindOut[k]! / runs : 0,
    meanTime: tally.kindOut[k]! > 0 ? tally.kindTimeSum[k]! / tally.kindOut[k]! : NaN,
    react: tally.kindOut[k]! > 0 ? tally.kindSplit[3 * k]! / tally.kindOut[k]! : NaN,
    free: tally.kindOut[k]! > 0 ? tally.kindSplit[3 * k + 1]! / tally.kindOut[k]! : NaN,
    delayed: tally.kindOut[k]! > 0 ? tally.kindSplit[3 * k + 2]! / tally.kindOut[k]! : NaN,
    lastP50: pct(`last:${kind}`, 50),
    lastP95: pct(`last:${kind}`, 95),
  })).filter((k) => k.people > 0);
  const byRoom = Array.from({ length: meta.roomCount ?? 0 }, (_, s) => ({
    space: s,
    people: runs > 0 ? tally.roomPeople[s]! / runs : 0,
    out: runs > 0 ? tally.roomOut[s]! / runs : 0,
    meanTime: tally.roomOut[s]! > 0 ? tally.roomTimeSum[s]! / tally.roomOut[s]! : NaN,
    firstMean: tally.roomFirstN[s]! > 0 ? tally.roomFirstSum[s]! / tally.roomFirstN[s]! : NaN,
    lastP95: pct(`roomLast:${s}`, 95),
  })).filter((r) => r.people > 0);
  const clusterLastP95: Record<string, number> = {};
  for (const id of meta.clusterIds) clusterLastP95[id] = pct(`areaLast:${id}`, 95);
  const curveOrder = tally.curveIdx.map((_, k) => k).sort((a, b) => tally.curveIdx[a]! - tally.curveIdx[b]!);
  const curves = combineCurves(curveOrder.map((k) => tally.curveOut[k]!), tally.doorPass, meta);
  return {
    curves,
    wheelchairBlocked: tally.chairBlocked,
    assembly: meta.assembly.length ? (() => {
      const s = Float64Array.from(tally.asmLast.filter((v) => Number.isFinite(v))).sort();
      return {
        p50: percentileSorted(s, 50), p95: percentileSorted(s, 95),
        areas: meta.assembly.map((a, k) => ({ ...a, load: runs > 0 ? tally.asmCount[k]! / runs : 0 })),
      };
    })() : undefined,
    trials: { columns, data: table },
    byKind,
    byRoom,
    clusterLastP95,
    convergence: convergenceOf(column('lastOut'), masterSeed, maxTrials ?? runs),
    maps: {
      meanDensity, congestedS: perTrial(tally.congS), crushS: perTrial(tally.crit), pressurePeak: perTrial(tally.pressPeak),
      pressureS: perTrial(tally.pressS), shearS: perTrial(tally.shearS), delayS: perTrial(tally.delayS), delayTau,
      usageS: perTrial(tally.usageS),
      speed: Float32Array.from(tally.speedSum, (v, i) => (tally.speedN[i]! > 0 ? v / tally.speedN[i]! : 0)),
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

/** One trial, by index: the same index gives the same trial on any thread of any device. */
export function runTrial(ctx: SimContext, masterSeed: number, index: number, opts: SimOptions = {}): RunResult {
  const rng = new SeededRandom(deriveSeed(masterSeed, index));
  const agents = sampleAgents(ctx, rng, withTrialParams(opts, masterSeed, index));
  return simulateRun(ctx, agents, { ...opts, trace: index === 0 && opts.trace !== false });
}

/** Where everybody stands when trial 0 begins: shown while that trial is still being worked out. */
export function firstFrame(ctx: SimContext, masterSeed: number): TraceFrame {
  const agents = sampleAgents(ctx, new SeededRandom(deriveSeed(masterSeed, 0)), withTrialParams({}, masterSeed, 0));
  const pos = new Float32Array(2 * agents.length);
  agents.forEach((a, i) => { pos[2 * i] = a.x; pos[2 * i + 1] = a.y; });
  return { t: 0, pos, status: new Uint8Array(agents.length), kinds: Uint8Array.from(agents, (a) => a.kind ?? 0) };
}

/** The trial's uncertain inputs come from the Latin hypercube (UQ-02) unless the caller fixed them or switched them off. */
function withTrialParams(opts: SimOptions, masterSeed: number, index: number): SimOptions {
  return opts.trialParams || opts.noParamUncertainty || opts.independentParams ? opts : { ...opts, trialParams: trialParams(masterSeed, index) };
}

/**
 * Any trial again, with its animation: because trial k is fully determined by (plan, seed, k), a stored result can be
 * replayed without ever having stored the trajectories.
 */
export function replayTrial(planOrCtx: Parameters<typeof buildSimContext>[0] | SimContext, masterSeed: number, index: number, opts: SimOptions = {}): { run: RunResult; trace: TraceFrame[]; kinds: Uint8Array; exits: Int16Array; exitIds: string[] } {
  const ctx = 'grid' in planOrCtx && 'hazards' in planOrCtx ? (planOrCtx as SimContext) : buildSimContext(planOrCtx);
  const rng = new SeededRandom(deriveSeed(masterSeed, index));
  const agents = sampleAgents(ctx, rng, withTrialParams(opts, masterSeed, index));
  const run = simulateRun(ctx, agents, { ...opts, trace: true });
  return { run, trace: run.trace ?? [], kinds: Uint8Array.from(agents, (a) => a.kind ?? 0), exits: run.exitUsed, exitIds: [...ctx.exitIds] };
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

/**
 * UQ-01, synchronously: run in steps of whole Latin-hypercube batches and stop at the first checkpoint where the
 * 95th-percentile figure has converged, or at `maxTrials`. The result says which.
 */
export function runConvergedSync(planOrCtx: Parameters<typeof buildSimContext>[0] | SimContext, maxTrials: number, masterSeed: number, opts: SimOptions = {}): PipelineOutput {
  const ctx = 'grid' in planOrCtx && 'hazards' in planOrCtx ? (planOrCtx as SimContext) : buildSimContext(planOrCtx);
  const meta = metaOf(ctx);
  const tally = newTally(meta);
  const lasts: number[] = [];
  let trace: TraceFrame[] | undefined;
  let done = 0;
  for (const stop of checkpoints(maxTrials)) {
    for (; done < stop; done++) {
      const res = runTrial(ctx, masterSeed, done, opts);
      if (done === 0) trace = res.trace;
      res.trace = undefined;
      addRun(tally, meta, done, res);
      lasts.push(res.evacuationTimes.length > 0 ? res.lastCompletion : NaN);
    }
    if (convergenceOf(lasts, masterSeed, maxTrials).converged) break;
  }
  return { result: finalizeTally(tally, meta, masterSeed, maxTrials), ctx, trace };
}
