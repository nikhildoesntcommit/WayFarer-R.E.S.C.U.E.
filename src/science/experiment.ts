import { useEffect, useRef, useState } from 'react';
import { DEFAULT_ROOM, quickRun, roomPlan, type QuickRun, type RoomSpec } from '../scout/occupancy';
import type { ScoutWorkerRequest } from '../scout/scout.worker';

/**
 * The project's experiment, run live: one classroom (8 m × 6 m, 40 pupils, a 0.9 m door) and one change at a time. The
 * hypothesis in the report was that an extra exit, or a better reaction to the alarm, lowers the time to get out.
 * Every variant uses the same random numbers, so the differences come from the change alone.
 */

export interface Variant { id: string; label: string; change: string; spec: RoomSpec; people: number }

export const PEOPLE = 40;
const base: RoomSpec = { ...DEFAULT_ROOM, widthM: 8, depthM: 6, doorWidthM: 0.9, secondDoorWidthM: null, response: 'typical' };

export const VARIANTS: Variant[] = [
  { id: 'base', label: 'As it is', change: 'One 0.9 m door, a typical class', spec: base, people: PEOPLE },
  { id: 'wide', label: 'Wider door', change: 'The door widened to 1.2 m', spec: { ...base, doorWidthM: 1.2 }, people: PEOPLE },
  { id: 'second', label: 'Second door', change: 'A second 0.9 m door opposite', spec: { ...base, secondDoorWidthM: 0.9 }, people: PEOPLE },
  { id: 'drilled', label: 'Practised drill', change: 'The class reacts like one that drills', spec: { ...base, response: 'drilled' }, people: PEOPLE },
];

export type Results = Record<string, QuickRun | null>;

export function useExperiment(trials = 60): { results: Results; running: boolean; rerun: () => void } {
  const [results, setResults] = useState<Results>({});
  const [running, setRunning] = useState(false);
  const [gen, setGen] = useState(0);
  const worker = useRef<Worker | null>(null);
  useEffect(() => {
    let alive = true;
    let w: Worker | null = null;
    try { w = typeof Worker !== 'undefined' ? new Worker(new URL('../scout/scout.worker.ts', import.meta.url), { type: 'module' }) : null; } catch { w = null; }
    worker.current = w;
    setRunning(true);
    setResults({});
    const one = (v: Variant, id: number) => new Promise<QuickRun | null>((res) => {
      if (!w) { window.setTimeout(() => res(quickRun(roomPlan(v.spec, v.people), v.people, trials)), 20); return; }
      const on = (ev: MessageEvent<{ id: number; value: QuickRun | null }>) => { if (ev.data.id === id) { w!.removeEventListener('message', on); res(ev.data.value); } };
      w.addEventListener('message', on);
      w.postMessage({ id, kind: 'run', plan: roomPlan(v.spec, v.people), people: v.people, trials } satisfies ScoutWorkerRequest);
    });
    void (async () => {
      let id = 0;
      for (const v of VARIANTS) {
        const r = await one(v, ++id);
        if (!alive) return;
        setResults((s) => ({ ...s, [v.id]: r }));
      }
      if (alive) setRunning(false);
    })();
    return () => { alive = false; w?.terminate(); };
  }, [gen, trials]);
  return { results, running, rerun: () => setGen((g) => g + 1) };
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
