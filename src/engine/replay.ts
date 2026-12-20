import type { Plan } from '../types';
import { replayTrial } from './pipeline';
import type { TraceFrame } from './simTypes';

/** A re-run trial: every frame, each person's kind, and the exit each person left by (an index into exitIds, -1 if none). */
export interface Replay { trace: TraceFrame[]; kinds: Uint8Array; exits: Int16Array; exitIds: string[] }

/**
 * Seconds each person has spent queueing (held up) up to each frame: [frame][person]. Drawn as "delay so far".
 */
export function delaySoFar(trace: TraceFrame[]): Float32Array[] {
  const out: Float32Array[] = [];
  let acc = new Float32Array(trace[0]?.status.length ?? 0);
  trace.forEach((f, k) => {
    const dt = k > 0 ? f.t - trace[k - 1]!.t : 0;
    const next = acc.slice();
    if (k > 0) for (let i = 0; i < next.length; i++) if (trace[k - 1]!.status[i] === 2) next[i] = next[i]! + dt;
    out.push(next);
    acc = next;
  });
  return out;
}

/** Which trial to show: the usual one (the middle clearance time) and the worst case (only one run in twenty is slower). */
export function pickTrials(lastOut: ArrayLike<number>): { typical: number; worst: number } {
  const idx = Array.from({ length: lastOut.length }, (_, k) => k).filter((k) => Number.isFinite(lastOut[k]!));
  if (idx.length === 0) return { typical: 0, worst: 0 };
  const sorted = [...idx].sort((a, b) => lastOut[a]! - lastOut[b]! || a - b);
  return { typical: sorted[Math.floor((sorted.length - 1) / 2)]!, worst: sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * (sorted.length - 1)))]! };
}

/** Replay a trial in a worker (falls back to this thread where workers are not available, as in the unit tests). */
export function replayInWorker(plan: Plan, masterSeed: number, index: number): { promise: Promise<Replay>; cancel: () => void } {
  if (typeof Worker === 'undefined') {
    return { promise: Promise.resolve().then(() => { const r = replayTrial(plan, masterSeed, index); return { trace: r.trace, kinds: r.kinds, exits: r.exits, exitIds: r.exitIds }; }), cancel: () => {} };
  }
  const w = new Worker(new URL('./replay.worker.ts', import.meta.url), { type: 'module' });
  const promise = new Promise<Replay>((resolve, reject) => {
    w.onmessage = (e: MessageEvent<{ type: string; trace?: TraceFrame[]; kinds?: Uint8Array; exits?: Int16Array; exitIds?: string[]; message?: string }>) => {
      w.terminate();
      if (e.data.type === 'done') resolve({ trace: e.data.trace!, kinds: e.data.kinds!, exits: e.data.exits!, exitIds: e.data.exitIds! });
      else reject(new Error(e.data.message ?? 'Replay failed'));
    };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || 'Replay failed')); };
  });
  w.postMessage({ plan, masterSeed, index });
  return { promise, cancel: () => w.terminate() };
}
