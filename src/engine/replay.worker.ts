/// <reference lib="webworker" />
import { replayTrial } from './pipeline';
import type { Plan } from '../types';

/** RES-04: any trial of a stored result again, off the main thread. Trial k is fully determined by (plan, seed, k). */
export interface ReplayRequest { plan: Plan; masterSeed: number; index: number }

self.onmessage = (e: MessageEvent<ReplayRequest>) => {
  try {
    const { trace, kinds, exits, exitIds } = replayTrial(e.data.plan, e.data.masterSeed, e.data.index);
    self.postMessage({ type: 'done', trace, kinds, exits, exitIds }, [kinds.buffer, exits.buffer, ...trace.flatMap((f) => [f.pos.buffer, f.status.buffer])]);
  } catch (err) {
    self.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
