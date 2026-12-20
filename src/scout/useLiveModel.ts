import { useEffect, useRef, useState } from 'react';
import type { Plan } from '../types';
import { quickRun, safeOccupancy, type QuickRun } from './occupancy';
import type { ScoutWorkerRequest } from './scout.worker';

type Job = { kind: 'run'; plan: Plan; people: number } | { kind: 'safe'; plan: Plan; targetS: number; limit: number };

type Pending = (v: unknown) => void;

/** One shared worker for the page; null where workers are not available (the work then runs inline, after a pause). */
function makeWorker(): { post: (q: Job) => Promise<unknown>; stop: () => void } {
  let w: Worker | null = null;
  try { w = typeof Worker !== 'undefined' ? new Worker(new URL('./scout.worker.ts', import.meta.url), { type: 'module' }) : null; } catch { w = null; }
  let seq = 0;
  const waiting = new Map<number, Pending>();
  if (w) w.onmessage = (ev: MessageEvent<{ id: number; value: unknown }>) => { waiting.get(ev.data.id)?.(ev.data.value); waiting.delete(ev.data.id); };
  return {
    post(q) {
      const id = ++seq;
      if (!w) {
        return new Promise((res) => window.setTimeout(() => res(q.kind === 'run' ? quickRun(q.plan, q.people) : safeOccupancy(q.plan, q.targetS, undefined, q.limit)), 30));
      }
      return new Promise((res) => { waiting.set(id, res); w!.postMessage({ ...q, id } satisfies ScoutWorkerRequest); });
    },
    stop() { w?.terminate(); waiting.clear(); },
  };
}

/**
 * The live model behind the S.C.O.U.T. page: a short simulation of the people counted now (re-run a moment after the
 * count stops changing), and the safe number for the room and the target time (re-run when either changes).
 */
export function useLiveModel(plan: Plan, people: number, targetS: number, limit = 240): { run: QuickRun | null; runBusy: boolean; safe: number | null; safeBusy: boolean } {
  const worker = useRef<ReturnType<typeof makeWorker> | null>(null);
  const [run, setRun] = useState<QuickRun | null>(null);
  const [runBusy, setRunBusy] = useState(false);
  const [safe, setSafe] = useState<number | null>(null);
  const [safeBusy, setSafeBusy] = useState(false);
  useEffect(() => { worker.current = makeWorker(); return () => worker.current?.stop(); }, []);

  // a busy doorway changes the count every second: keep at most one run waiting, always for the latest count, and show
  // each answer with the head count it was for
  const latest = useRef(people);
  const running = useRef(false);
  latest.current = people;
  useEffect(() => {
    if (people <= 0) { setRun(null); setRunBusy(false); return; }
    setRunBusy(true);
    const t = window.setTimeout(function go() {
      if (running.current) { window.setTimeout(go, 300); return; }
      running.current = true;
      const n = latest.current;
      worker.current?.post({ kind: 'run', plan, people: n }).then((v) => {
        running.current = false;
        setRun(v as QuickRun | null);
        if (latest.current === n) setRunBusy(false);
      });
    }, 500);
    return () => window.clearTimeout(t);
  }, [plan, people]);

  useEffect(() => {
    let alive = true;
    setSafe(null); // the old number belongs to another room or time, and so does its reason
    setSafeBusy(true);
    const t = window.setTimeout(() => {
      worker.current?.post({ kind: 'safe', plan, targetS, limit }).then((v) => { if (alive) { setSafe(v as number | null); setSafeBusy(false); } });
    }, 600);
    return () => { alive = false; window.clearTimeout(t); };
  }, [plan, targetS, limit]);

  return { run, runBusy, safe, safeBusy };
}
