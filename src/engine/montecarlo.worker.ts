/// <reference lib="webworker" />
import { buildSimContext } from './agents';
import { InvalidDoorError } from './doors';
import { addRun, metaOf, newTally, runTrial } from './pipeline';
import type { Plan } from '../types';

/** One thread's share of the trials: indices first, first + stride, first + 2*stride, ... below `runs`. */
export interface WorkerRequest {
  plan: Plan;
  runs: number;
  masterSeed: number;
  first: number;
  stride: number;
}

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const { plan, runs, masterSeed, first, stride } = e.data;
  try {
    const ctx = buildSimContext(plan);
    const meta = metaOf(ctx);
    const tally = newTally(meta);
    for (let r = first; r < runs; r += stride) {
      const res = runTrial(ctx, masterSeed, r);
      // the preview run is posted as soon as trial 0 is done, so the animation can start while the other trials go on
      if (r === 0 && res.trace) self.postMessage({ type: 'trace', trace: res.trace });
      res.trace = undefined;
      addRun(tally, meta, r, res);
      self.postMessage({ type: 'run', last: res.evacuationTimes.length > 0 ? res.lastCompletion : NaN });
    }
    self.postMessage({ type: 'done', tally, meta }, [
      tally.exitLoad.buffer, tally.waitSum.buffer, tally.waitCount.buffer, tally.waitMaxSum.buffer, tally.flowPeople.buffer, tally.flowSeconds.buffer,
      tally.heat.buffer, tally.crit.buffer, tally.clusterTimeSum.buffer, tally.clusterTimeCount.buffer, tally.clusterExit.buffer,
    ]);
  } catch (err) {
    if (err instanceof InvalidDoorError) {
      self.postMessage({ type: 'error', message: err.message, doorId: err.doorId, widthM: err.widthM });
    } else {
      self.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  }
};
