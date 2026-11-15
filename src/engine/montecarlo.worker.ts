/// <reference lib="webworker" />
import { MONTE_CARLO } from '../constants';
import { buildSimContext } from './agents';
import { InvalidDoorError } from './doors';
import { addRun, metaOf, newTally, runTrial, type Tally } from './pipeline';
import type { Plan } from '../types';

/**
 * One thread's share of the trials: indices first, first + stride, first + 2*stride, ... below `runs`, starting at `from`.
 * Finished trials are handed back in batches, so that if this worker dies the trials it had already delivered are kept
 * and a replacement only has to do the rest (montecarlo.ts).
 */
export interface WorkerRequest {
  plan: Plan;
  runs: number;
  masterSeed: number;
  first: number;
  stride: number;
  /** resume: skip trial indices below this */
  from?: number;
  /** test hook (diagnostics/faults.ts): die after this many trials */
  failAfter?: number;
}

const buffers = (t: Tally): Transferable[] => [
  t.exitLoad.buffer, t.waitSum.buffer, t.waitCount.buffer, t.waitMaxSum.buffer, t.flowPeople.buffer, t.flowSeconds.buffer,
  t.heat.buffer, t.crit.buffer, t.clusterTimeSum.buffer, t.clusterTimeCount.buffer, t.clusterExit.buffer,
];

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const { plan, runs, masterSeed, first, stride, from = 0, failAfter } = e.data;
  try {
    const ctx = buildSimContext(plan);
    const meta = metaOf(ctx);
    let tally = newTally(meta);
    let inBatch = 0;
    let done = 0;
    for (let r = first; r < runs; r += stride) {
      if (r < from) continue;
      if (failAfter !== undefined && done >= failAfter) throw new Error('Injected fault: worker');
      const res = runTrial(ctx, masterSeed, r);
      // the preview run is posted as soon as trial 0 is done, so the animation can start while the other trials go on
      if (r === 0 && res.trace) self.postMessage({ type: 'trace', trace: res.trace });
      res.trace = undefined;
      addRun(tally, meta, r, res);
      done++;
      inBatch++;
      self.postMessage({ type: 'run', last: res.evacuationTimes.length > 0 ? res.lastCompletion : NaN });
      if (inBatch >= MONTE_CARLO.workerBatch && r + stride < runs) {
        self.postMessage({ type: 'batch', tally, meta, next: r + stride, count: inBatch }, buffers(tally));
        tally = newTally(meta);
        inBatch = 0;
      }
    }
    self.postMessage({ type: 'done', tally, meta, count: inBatch }, buffers(tally));
  } catch (err) {
    if (err instanceof InvalidDoorError) {
      self.postMessage({ type: 'error', message: err.message, doorId: err.doorId, widthM: err.widthM });
    } else {
      // not a problem with the plan: the worker itself failed. The main thread may start a replacement.
      self.postMessage({ type: 'crash', message: err instanceof Error ? err.message : String(err) });
    }
  }
};
