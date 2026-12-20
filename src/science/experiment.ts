import { useEffect, useState } from 'react';
import { roomReactionS } from '../engine/reaction';
import { DEFAULT_ROOM, quickRun, roomPlan, watchRun, type QuickRun, type RoomSpec, type WatchedRun } from '../scout/occupancy';
import type { ScoutWorkerRequest } from '../scout/scout.worker';

/**
 * The classroom of the Science page: 8 m × 6 m with one 0.9 m door, and one change at a time. Every variant uses the
 * same random numbers, so the differences come from the change alone. Everything shown is run when the page is open.
 */
export interface Variant { id: string; label: string; change: string; spec: RoomSpec }

const base: RoomSpec = { ...DEFAULT_ROOM, widthM: 8, depthM: 6, doorWidthM: 0.9, secondDoorWidthM: null, response: 'typical' };

export const VARIANTS: Variant[] = [
  { id: 'base', label: 'As it is', change: 'one 0.9 m door, typical reaction', spec: base },
  { id: 'wide', label: 'Wider door', change: '1.2 m instead of 0.9 m', spec: { ...base, doorWidthM: 1.2 } },
  { id: 'second', label: 'Second door', change: 'another 0.9 m door opposite', spec: { ...base, secondDoorWidthM: 0.9 } },
  { id: 'drilled', label: 'Practised drill', change: `the room sets off after ${roomReactionS('drilled', 48).toFixed(1)} s instead of ${roomReactionS('typical', 48).toFixed(1)} s`, spec: { ...base, response: 'drilled' } },
];

export type Results = Record<string, QuickRun | null>;

type Job = { kind: 'run'; plan: ReturnType<typeof roomPlan>; people: number; trials: number } | { kind: 'watch'; plan: ReturnType<typeof roomPlan>; trials: number };

/** Runs jobs one after another off the main thread (or, without workers, after a pause) until stopped. */
function runner(): { run: <T>(j: Job) => Promise<T>; stop: () => void } {
  let w: Worker | null = null;
  try { w = typeof Worker !== 'undefined' ? new Worker(new URL('../scout/scout.worker.ts', import.meta.url), { type: 'module' }) : null; } catch { w = null; }
  let id = 0;
  return {
    run: <T,>(j: Job) => new Promise<T>((res) => {
      if (!w) { window.setTimeout(() => res((j.kind === 'run' ? quickRun(j.plan, j.people, j.trials) : watchRun(j.plan, j.trials)) as T), 20); return; }
      const mine = ++id;
      const on = (ev: MessageEvent<{ id: number; value: T }>) => { if (ev.data.id === mine) { w!.removeEventListener('message', on); res(ev.data.value); } };
      w.addEventListener('message', on);
      w.postMessage({ ...j, id: mine } satisfies ScoutWorkerRequest);
    }),
    stop: () => w?.terminate(),
  };
}

/** The four rooms, each with `people` in it. */
export function useExperiment(people: number, trials = 60): { results: Results; running: boolean } {
  const [results, setResults] = useState<Results>({});
  const [running, setRunning] = useState(true);
  useEffect(() => {
    let alive = true;
    const r = runner();
    setRunning(true);
    const t = window.setTimeout(() => void (async () => {
      const got: Results = {};
      for (const v of VARIANTS) {
        got[v.id] = await r.run<QuickRun | null>({ kind: 'run', plan: roomPlan(v.spec, people), people, trials });
        if (!alive) return;
        setResults({ ...got });
      }
      setRunning(false);
    })(), 250);
    return () => { alive = false; window.clearTimeout(t); r.stop(); };
  }, [people, trials]);
  return { results, running };
}

/** How an average person's time divides in the unchanged classroom with `people` in it. */
export function useSplit(people: number): QuickRun['split'] | null {
  const [out, setOut] = useState<QuickRun['split'] | null>(null);
  useEffect(() => {
    let alive = true;
    const r = runner();
    void r.run<QuickRun | null>({ kind: 'run', plan: roomPlan(base, people), people, trials: 60 }).then((v) => { if (alive) setOut(v?.split ?? null); });
    return () => { alive = false; r.stop(); };
  }, [people]);
  return out;
}

/** The unchanged classroom with 30 people, `trials` times. */
export function useTrials(trials = 200): WatchedRun | null {
  const [out, setOut] = useState<WatchedRun | null>(null);
  useEffect(() => {
    let alive = true;
    const r = runner();
    void r.run<WatchedRun | null>({ kind: 'watch', plan: roomPlan(base, 30), trials }).then((v) => { if (alive) setOut(v); });
    return () => { alive = false; r.stop(); };
  }, [trials]);
  return out;
}

/** Weidmann (1993): walking speed falls as the crowd gets denser, to nothing at 5.4 people per m². */
export function weidmann(rho: number): number {
  if (rho <= 0) return 1.34;
  return Math.max(0, 1.34 * (1 - Math.exp(-1.913 * (1 / rho - 1 / 5.4))));
}

/** SFPE: people through a door each second; 15 cm at each side is not used. */
export function doorFlow(widthM: number): number {
  return Math.max(0, (widthM - 0.3) * 1.3);
}
