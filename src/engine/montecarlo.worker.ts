/// <reference lib="webworker" />
import { MONTE_CARLO } from '../constants';
import { buildSimContext } from './agents';
import { InvalidDoorError } from './doors';
import { firstFrame, addRun, metaOf, newTally, runTrial, type AggMeta, type Tally } from './pipeline';
import type { SimContext } from './simTypes';
import type { Plan } from '../types';

/**
 * One thread's share of a round of trials: the indices in [lo, hi) that are congruent to `first` modulo `stride`,
 * starting at `from`. A run is made of one or more rounds (UQ-01: it stops when the answer has settled), so the worker
 * keeps the prepared plan between rounds; `plan` is sent with the first round only.
 * Finished trials are handed back in batches, so that if this worker dies the trials it had already delivered are kept
 * and a replacement only has to do the rest (montecarlo.ts).
 */
export interface WorkerRequest {
  /** identifies the run; the prepared plan is kept for as long as this stays the same */
  key: string;
  plan?: Plan;
  masterSeed: number;
  lo: number;
  hi: number;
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
  t.densSum.buffer, t.occS.buffer, t.congS.buffer, t.pressPeak.buffer, t.pressS.buffer, t.shearS.buffer, t.delayS.buffer, t.delayTau.buffer,
  t.doorPass.buffer, t.usageS.buffer, t.speedSum.buffer, t.speedN.buffer, ...t.curveOut.map((c) => c.buffer),
];

let cached: { key: string; ctx: SimContext; meta: AggMeta } | null = null;

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const { key, plan, masterSeed, lo, hi, first, stride, from = 0, failAfter } = e.data;
  try {
    if (!cached || cached.key !== key) {
      if (!plan) throw new Error('The worker was asked to continue a run it has not been given');
      const ctx = buildSimContext(plan);
      cached = { key, ctx, meta: metaOf(ctx) };
    }
    const { ctx, meta } = cached;
    let tally = newTally(meta);
    let inBatch = 0;
    let done = 0;
    // the first index of this worker's share that lies in the round
    let r = lo + ((((first - lo) % stride) + stride) % stride);
    for (; r < hi; r += stride) {
      if (r < from) continue;
      if (failAfter !== undefined && done >= failAfter) throw new Error('Injected fault: worker');
      if (r === 0) self.postMessage({ type: 'start', frame: firstFrame(ctx, masterSeed) });
      const res = runTrial(ctx, masterSeed, r);
      // the preview run is posted as soon as trial 0 is done, so the animation can start while the other trials go on
      if (r === 0 && res.trace) self.postMessage({ type: 'trace', trace: res.trace });
      res.trace = undefined;
      addRun(tally, meta, r, res);
      done++;
      inBatch++;
      self.postMessage({ type: 'run', last: res.evacuationTimes.length > 0 ? res.lastCompletion : NaN });
      if (inBatch >= MONTE_CARLO.workerBatch && r + stride < hi) {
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
