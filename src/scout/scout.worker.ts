/// <reference lib="webworker" />
import type { Plan } from '../types';
import { quickRun, safeOccupancy } from './occupancy';

/** Runs the short simulations for the S.C.O.U.T. page off the main thread, so the count stays smooth. */
export type ScoutWorkerRequest =
  | { id: number; kind: 'run'; plan: Plan; people: number; trials?: number }
  | { id: number; kind: 'safe'; plan: Plan; targetS: number; limit: number };

self.onmessage = (ev: MessageEvent<ScoutWorkerRequest>) => {
  const q = ev.data;
  try {
    const value = q.kind === 'run' ? quickRun(q.plan, q.people, q.trials) : safeOccupancy(q.plan, q.targetS, undefined, q.limit);
    (self as unknown as Worker).postMessage({ id: q.id, kind: q.kind, value });
  } catch (e) {
    (self as unknown as Worker).postMessage({ id: q.id, kind: q.kind, value: null, error: e instanceof Error ? e.message : String(e) });
  }
};
