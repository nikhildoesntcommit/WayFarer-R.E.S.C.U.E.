import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import type { BuildingAnalysis } from '../analysis/analyse';
import type { Finding, Plan, SimulationResult } from '../types';
import { planHash } from '../uq/manifest';
import { runExperiments, type Outcome } from './experiments';
import type { Places } from './places';
import { reasonAbout, textOf, type Insight, type Report } from './reason';
import { loadWriter, writeUp, writerDownloaded, writerSupported } from './write';

/** An insight as it is shown: in the model's words where there are any. */
export interface ShownInsight extends Insight { text: string; byModel: boolean }
export interface InsightReport { headline: string; insights: ShownInsight[]; outcomes: Outcome[]; places: Places }

interface Saved { outcomes: Outcome[]; places: Places | null; finished: boolean; written: Record<string, string> }
const EMPTY: Saved = { outcomes: [], places: null, finished: false, written: {} };

/** Kept while the app is open, so going back to the results and returning does not start again. */
const useSaved = create<{ key: string; saved: Saved; put: (key: string, s: Partial<Saved>) => void }>((set) => ({
  key: '', saved: EMPTY,
  put: (key, s) => set((x) => ({ key, saved: { ...(x.key === key ? x.saved : EMPTY), ...s } })),
}));

export type WriterState = { state: 'none' | 'offer' | 'loading' | 'writing' | 'done' | 'error'; share?: number };

export function useInsights(plan: Plan | null, result: SimulationResult | null, analysis: BuildingAnalysis | null, findings: Finding[]) {
  const on = !!plan && !!result && !result.mapStats;
  const key = useMemo(() => (on ? `${planHash(plan)}:${plan.masterSeed}:${result.runs}:${result.p50}` : ''), [on, plan, result]);
  const { key: savedKey, saved: anySaved, put } = useSaved();
  const saved = savedKey === key ? anySaved : EMPTY;
  const [progress, setProgress] = useState({ done: 0, total: 0, now: '' });
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!on) return;
    const before = useSaved.getState();
    const known = before.key === key ? before.saved : EMPTY;
    if (known.finished) return;
    let stop = false;
    setFailed(false);
    runExperiments(plan, result, (p) => {
      if (stop) return;
      setProgress({ done: p.done, total: p.total, now: p.now });
      put(key, { outcomes: p.outcomes });
    }, () => stop, undefined, known.outcomes)
      .then((r) => { if (r && !stop) put(key, { outcomes: r.outcomes, places: r.places, finished: true }); })
      .catch(() => { if (!stop) setFailed(true); });
    return () => { stop = true; };
  }, [on, key, plan, result, put]);

  const report: Report | null = useMemo(
    () => (on && saved.finished && saved.places ? reasonAbout(plan, result, saved.outcomes, saved.places, analysis, findings) : null),
    [on, saved.finished, saved.places, saved.outcomes, plan, result, analysis, findings],
  );

  // ---- the model ----
  const [writer, setWriter] = useState<WriterState>({ state: 'none' });
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const write = useCallback(async () => {
    if (!report || !plan) return;
    const tell = (w: WriterState) => { if (alive.current) setWriter(w); };
    tell({ state: 'loading', share: 0 });
    try {
      const engine = await loadWriter((share) => tell({ state: 'loading', share }));
      const todo = report.insights.filter((i) => i.tone !== 'danger'); // a danger is said in fixed words, never reworded
      for (const [k, i] of todo.entries()) {
        if (!alive.current) return;
        tell({ state: 'writing', share: k / todo.length });
        if (useSaved.getState().saved.written[i.id]) continue;
        const text = await writeUp(engine, i, plan.name);
        const now = useSaved.getState();
        if (now.key !== key) return;
        if (text) put(key, { written: { ...now.saved.written, [i.id]: text } });
      }
      tell({ state: 'done' });
    } catch {
      tell({ state: 'error' });
    }
  }, [report, plan, key, put]);

  // offered once there is something to write; started by itself only when the model is already on the device
  useEffect(() => {
    if (!report) return;
    let stop = false;
    void (async () => {
      if (!(await writerSupported()) || stop) return;
      if (await writerDownloaded()) { if (!stop) void write(); } else if (!stop) setWriter({ state: 'offer' });
    })();
    return () => { stop = true; };
  }, [report, write]);

  const shown: InsightReport | null = useMemo(() => (report && saved.places ? {
    headline: report.headline, outcomes: saved.outcomes, places: saved.places,
    insights: report.insights.map((i) => ({ ...i, text: saved.written[i.id] ?? textOf(i), byModel: !!saved.written[i.id] })),
  } : null), [report, saved]);

  return { on, report: shown, outcomes: saved.outcomes, progress, failed, writer, write };
}
