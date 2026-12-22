import { useEffect } from 'react';
import { create } from 'zustand';
import { analyseScenario } from '../engine/disaster/analyse';
import { buildMapSimInput } from '../engine/disaster/roadGraph';
import { loadIndiaData } from '../map/data/loader';
import { getSetting, setSetting } from '../persistence/db';
import { useApp } from '../store';
import type { Plan, SimulationResult } from '../types';
import { changesFor, mapChangesFor, tryChange, tryMapChange, type Experiment, type Running } from './experiments';
import type { Measures } from './measures';

/** The changes tried on the result that is on the screen. `total` is how many there will be. */
interface Tried { key: string; list: Experiment[]; total: number; done: boolean }
const useTried = create<Tried>(() => ({ key: '', list: [], total: 0, done: false }));

/** The newest results keep theirs, so that opening one again shows them at once. */
const KEPT = 'results.experiments', MOST_KEPT = 30;
type Kept = { key: string; list: Experiment[] }[];
const kept = async (): Promise<Kept> => { try { return (await getSetting<Kept>(KEPT)) ?? []; } catch { return []; } };

/** Tries the changes one after another while the page is open; `key` names the result. */
export function useExperiments(key: string, plan: Plan | null, result: SimulationResult | null, measures: Measures | null): { tried: Experiment[]; total: number; done: boolean } {
  const s = useTried();
  useEffect(() => {
    if (!key || !result) return;
    const region = !!result.mapStats;
    if (!region && (!plan || !measures)) return;
    let alive = true;
    let running: Running | null = null;
    const put = (p: Partial<Tried>) => { if (alive) useTried.setState({ key, ...p }); };
    void (async () => {
      const now = useTried.getState();
      if (now.key === key && now.done) return;
      const before = (await kept()).find((k) => k.key === key);
      if (!alive) return;
      if (before) { put({ list: before.list, total: before.list.length, done: true }); return; }
      put({ list: [], total: 0, done: false });
      const jobs: (() => Running)[] = [];
      if (region) {
        const { scenario, mapAnalysis } = useApp.getState();
        const data = await loadIndiaData();
        if (!alive || data.status !== 'ok' || !scenario) { put({ done: true }); return; }
        const fresh = mapAnalysis ?? (() => { const a = analyseScenario(scenario, data.data); return a.status === 'ok' ? a.data : null; })();
        if (!fresh) { put({ done: true }); return; }
        jobs.push(...mapChangesFor(buildMapSimInput(fresh, data.data)).map((c) => () => tryMapChange(c, result)));
      } else jobs.push(...changesFor(plan!, measures!).map((c) => () => tryChange(c, result, plan!)));
      put({ total: jobs.length });
      for (const job of jobs) {
        running = job();
        const e = await running.promise;
        running = null;
        if (!alive) return;
        if (e) put({ list: [...useTried.getState().list, e] });
      }
      put({ done: true });
      const list = useTried.getState().list;
      try { await setSetting(KEPT, [{ key, list }, ...(await kept()).filter((k) => k.key !== key)].slice(0, MOST_KEPT)); } catch { /* tried again next time */ }
    })();
    return () => { alive = false; running?.cancel(); };
  }, [key, plan, result, measures]);
  return s.key === key ? { tried: s.list, total: s.total, done: s.done } : { tried: [], total: 0, done: false };
}
