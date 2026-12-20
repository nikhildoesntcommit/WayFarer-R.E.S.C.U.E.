import { MONTE_CARLO } from '../constants';
import type { Plan, SimulationResult } from '../types';
import { percentileSorted } from '../utils/stats';
import type { TraceFrame } from './agents';
import { InvalidDoorError } from './doors';
import { absorb, checkpoints, convergenceOf, finalizeTally, runConvergedSync, runMonteCarloSync, type AggMeta, type ProgressInfo, type Tally } from './pipeline';
import { engineHooks } from './hooks';
import { buildManifest } from '../uq/manifest';

export interface MonteCarloOutput {
  result: SimulationResult;
  trace?: TraceFrame[];
}

export class SimulationError extends Error {
  doorId?: string;
  widthM?: number;
}

export interface MonteCarloHandle {
  promise: Promise<MonteCarloOutput>;
  cancel: () => void;
}

/** Threads to use: one is left for the interface; never more threads than there are a few trials each for. */
export function workerCount(runs: number): number {
  const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 2;
  return Math.max(1, Math.min(MONTE_CARLO.maxWorkers, cores - 1, Math.ceil(runs / 4)));
}

export interface MonteCarloOptions {
  /**
   * UQ-01. Stop at the first checkpoint (40, 60, 80, ... trials) at which the 95th-percentile figure has converged,
   * instead of always running `runs` trials. `runs` is then the most that will be run.
   */
  converge?: boolean;
  /** where everybody stands in the first trial, as soon as it begins: with a large crowd the trial itself can take a while */
  onStart?: (frame: TraceFrame) => void;
}

let runCounter = 0;

/**
 * Main-thread API (spec §6.6). The trials are shared out over several Web Workers (V4), so the interface stays responsive
 * and a large crowd finishes several times sooner. Trial k is the same on whichever thread it runs, so the result does
 * not depend on how many threads the device has. Without workers the same pipeline runs inline.
 *
 * A run is a sequence of rounds. A fixed-length run is one round of `runs` trials. A converging run (UQ-01) does trials
 * [0, 40), then [40, 60), [60, 80) ... and after each round asks whether the answer has settled; because the question is
 * put only at those fixed counts and only to the trials below the count, the run stops at the same place on any device.
 */
export function startMonteCarlo(
  plan: Plan,
  runs: number,
  masterSeed: number,
  onProgress?: (p: ProgressInfo) => void,
  onTrace?: (t: TraceFrame[]) => void,
  options: MonteCarloOptions = {},
): MonteCarloHandle {
  const workers: (Worker | null)[] = [];
  let rejectFn: ((e: Error) => void) | null = null;
  let settled = false;
  const stopAll = () => { for (const w of workers) w?.terminate(); };
  const stops = options.converge ? checkpoints(runs) : [runs];
  const promise = new Promise<MonteCarloOutput>((resolve, reject) => {
    rejectFn = reject;
    if (typeof Worker === 'undefined') {
      try {
        const { result, trace } = options.converge ? runConvergedSync(plan, runs, masterSeed) : runMonteCarloSync(plan, runs, masterSeed, onProgress, {}, onTrace);
        if (options.converge && trace) onTrace?.(trace);
        result.manifest = buildManifest(plan, result, masterSeed);
        resolve({ result, trace });
      } catch (e) {
        reject(e instanceof InvalidDoorError ? Object.assign(new SimulationError(e.message), { doorId: e.doorId, widthM: e.widthM }) : (e as Error));
      }
      return;
    }
    const n = workerCount(runs);
    const key = `run-${++runCounter}-${masterSeed}`;
    let total: Tally | null = null;
    let meta: AggMeta | null = null;
    let completed = 0;
    const lasts: number[] = [];
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      stopAll();
      reject(err);
    };
    const report = (outOf: number) => {
      const s = Float64Array.from(lasts).sort();
      onProgress?.({ completed, total: outOf, p50: percentileSorted(s, 50), p95: percentileSorted(s, 95) });
    };
    const every = Math.max(1, Math.min(MONTE_CARLO.progressEvery, Math.ceil(runs / 20)));

    let round = 0;
    let finishedInRound = 0;
    const lastOutOf = (t: Tally): number[] => {
      const order = t.idx.map((_, k) => k).sort((a, b) => t.idx[a]! - t.idx[b]!);
      return order.map((k) => t.last[k]!);
    };
    const roundDone = () => {
      if (settled || !total || !meta) return;
      const isLast = round === stops.length - 1;
      if (isLast || convergenceOf(lastOutOf(total), masterSeed, runs).converged) {
        settled = true;
        stopAll();
        const result = finalizeTally(total, meta, masterSeed, runs);
        result.manifest = buildManifest(plan, result, masterSeed);
        resolve({ result });
        return;
      }
      round++;
      finishedInRound = 0;
      for (let k = 0; k < n; k++) send(k, stops[round - 1]!, stops[round]!, stops[round - 1]!, 0, false);
    };

    /** Give worker k its share of the round [lo, hi), from index `from` on. A worker that has died is replaced. */
    const send = (k: number, lo: number, hi: number, from: number, attempt: number, fresh: boolean) => {
      let worker = workers[k] ?? null;
      const isNew = worker === null || fresh;
      if (isNew) {
        worker?.terminate();
        worker = new Worker(new URL('./montecarlo.worker.ts', import.meta.url), { type: 'module' });
        workers[k] = worker;
      }
      const w = worker!;
      let next = from; // first trial index of this share that has not been handed back yet
      let pending = 0; // trials counted in the progress bar but not yet handed back
      const pendingLasts: number[] = [];
      const crashed = (message: string) => {
        if (settled) return;
        w.terminate();
        workers[k] = null;
        engineHooks().log?.(`Simulation worker ${k} failed (attempt ${attempt + 1})`, message);
        // forget the trials it had run but never delivered, then let a replacement do the rest of its share
        completed -= pending;
        for (const v of pendingLasts) { const i = lasts.lastIndexOf(v); if (i >= 0) lasts.splice(i, 1); }
        if (attempt < MONTE_CARLO.workerRetries) send(k, lo, hi, next, attempt + 1, true);
        else fail(new SimulationError(`The simulation stopped: a background worker failed ${attempt + 1} times (${message}). Close other tabs or apps to free memory and run it again.`));
      };
      w.onmessage = (ev: MessageEvent) => {
        const msg = ev.data as { type: string } & Record<string, unknown>;
        if (msg.type === 'run') {
          completed++;
          pending++;
          const last = msg.last as number;
          if (Number.isFinite(last)) { lasts.push(last); pendingLasts.push(last); }
          if (completed % every === 0 || completed === hi) report(options.converge ? hi : runs);
        } else if (msg.type === 'start') options.onStart?.(msg.frame as TraceFrame);
        else if (msg.type === 'trace') onTrace?.(msg.trace as TraceFrame[]);
        else if (msg.type === 'batch' || msg.type === 'done') {
          const t = msg.tally as Tally;
          meta = msg.meta as AggMeta;
          if (!total) total = t;
          else absorb(total, t);
          pending = 0;
          pendingLasts.length = 0;
          if (msg.type === 'batch') { next = msg.next as number; return; }
          if (++finishedInRound === n) roundDone();
        } else if (msg.type === 'crash') crashed(String(msg.message));
        else if (msg.type === 'error') {
          fail(Object.assign(new SimulationError(String(msg.message)), { doorId: msg.doorId as string | undefined, widthM: msg.widthM as number | undefined }));
        }
      };
      w.onerror = (ev) => crashed(ev.message || 'the worker could not be started');
      const failAfter = engineHooks().workerFailAfter?.(attempt);
      w.postMessage({ key, plan: isNew ? plan : undefined, masterSeed, lo, hi, first: k, stride: n, from, failAfter });
    };
    for (let k = 0; k < n; k++) send(k, 0, stops[0]!, 0, 0, false);
  });
  return {
    promise,
    cancel: () => {
      if (settled) return;
      settled = true;
      stopAll();
      rejectFn?.(new SimulationError('Cancelled'));
    },
  };
}

export async function runMonteCarlo(plan: Plan, runs: number, masterSeed: number, onProgress?: (p: ProgressInfo) => void): Promise<SimulationResult> {
  return (await startMonteCarlo(plan, runs, masterSeed, onProgress).promise).result;
}
