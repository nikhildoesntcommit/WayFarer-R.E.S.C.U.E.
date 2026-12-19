/// <reference lib="webworker" />
import type { Plan } from '../types';
import { quickRun, safeOccupancy, watchRun } from './occupancy';

/** Runs the short simulations of the home, S.C.O.U.T. and Science pages off the main thread. */
export type ScoutWorkerRequest =
  | { id: number; kind: 'run'; plan: Plan; people: number; trials?: number }
  | { id: number; kind: 'watch'; plan: Plan; trials?: number }
  | { id: number; kind: 'safe'; plan: Plan; targetS: number; limit: number };

self.onmessage = (ev: MessageEvent<ScoutWorkerRequest>) => {
  const q = ev.data;
  try {
    const value = q.kind === 'run' ? quickRun(q.plan, q.people, q.trials) : q.kind === 'watch' ? watchRun(q.plan, q.trials) : safeOccupancy(q.plan, q.targetS, undefined, q.limit);
    (self as unknown as Worker).postMessage({ id: q.id, kind: q.kind, value });
  } catch (e) {
    (self as unknown as Worker).postMessage({ id: q.id, kind: q.kind, value: null, error: e instanceof Error ? e.message : String(e) });
  }
};
