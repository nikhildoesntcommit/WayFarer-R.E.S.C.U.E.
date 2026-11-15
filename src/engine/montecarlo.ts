import { MONTE_CARLO } from '../constants';
import type { Plan, SimulationResult } from '../types';
import { percentileSorted } from '../utils/stats';
import type { TraceFrame } from './agents';
import { InvalidDoorError } from './doors';
import { absorb, finalizeTally, runMonteCarloSync, type AggMeta, type ProgressInfo, type Tally } from './pipeline';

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

/**
 * Main-thread API (spec §6.6). The trials are shared out over several Web Workers (V4), so the interface stays responsive
 * and a large crowd finishes several times sooner. Trial k is the same on whichever thread it runs, so the result does
 * not depend on how many threads the device has. Without workers the same pipeline runs inline.
 */
export function startMonteCarlo(
  plan: Plan,
  runs: number,
  masterSeed: number,
  onProgress?: (p: ProgressInfo) => void,
  onTrace?: (t: TraceFrame[]) => void,
): MonteCarloHandle {
  const workers: Worker[] = [];
  let rejectFn: ((e: Error) => void) | null = null;
  let settled = false;
  const stopAll = () => { for (const w of workers) w.terminate(); };
  const promise = new Promise<MonteCarloOutput>((resolve, reject) => {
    rejectFn = reject;
    if (typeof Worker === 'undefined') {
      try {
        const { result, trace } = runMonteCarloSync(plan, runs, masterSeed, onProgress, {}, onTrace);
        resolve({ result, trace });
      } catch (e) {
        reject(e instanceof InvalidDoorError ? Object.assign(new SimulationError(e.message), { doorId: e.doorId, widthM: e.widthM }) : (e as Error));
      }
      return;
    }
    const n = workerCount(runs);
    let total: Tally | null = null;
    let meta: AggMeta | null = null;
    let finished = 0;
    let completed = 0;
    const lasts: number[] = [];
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      stopAll();
      reject(err);
    };
    for (let k = 0; k < n; k++) {
      const worker = new Worker(new URL('./montecarlo.worker.ts', import.meta.url), { type: 'module' });
      workers.push(worker);
      worker.onmessage = (ev: MessageEvent) => {
        const msg = ev.data as { type: string } & Record<string, unknown>;
        if (msg.type === 'run') {
          completed++;
          const last = msg.last as number;
          if (Number.isFinite(last)) lasts.push(last);
          if (completed % Math.max(1, Math.min(MONTE_CARLO.progressEvery, Math.ceil(runs / 20))) === 0 || completed === runs) {
            const s = Float64Array.from(lasts).sort();
            onProgress?.({ completed, total: runs, p50: percentileSorted(s, 50), p95: percentileSorted(s, 95) });
          }
        } else if (msg.type === 'trace') onTrace?.(msg.trace as TraceFrame[]);
        else if (msg.type === 'done') {
          const t = msg.tally as Tally;
          meta = msg.meta as AggMeta;
          if (!total) total = t;
          else absorb(total, t);
          worker.terminate();
          if (++finished === n && !settled) {
            settled = true;
            resolve({ result: finalizeTally(total, meta, masterSeed) });
          }
        } else if (msg.type === 'error') {
          fail(Object.assign(new SimulationError(String(msg.message)), { doorId: msg.doorId as string | undefined, widthM: msg.widthM as number | undefined }));
        }
      };
      worker.onerror = (ev) => fail(new SimulationError(ev.message || 'The simulation worker failed.'));
      worker.postMessage({ plan, runs, masterSeed, first: k, stride: n });
    }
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
