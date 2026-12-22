import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { getSetting, setSetting } from '../persistence/db';
import { cardText, type Note } from './notes';
import { loadWriter, unloadWriter, writeUp } from './write';
import { useWriter } from './writer';

/** What the model wrote about one thing, under its heading. */
export interface Passage { id: string; heading: string; text: string }

/** What was written, also kept on the device, so that opening a result again shows it at once. `null`: no try passed. */
interface Written {
  key: string;
  texts: Record<string, string | null>;
  state: 'idle' | 'loading' | 'writing' | 'failed';
}
const useWritten = create<Written>(() => ({ key: '', texts: {}, state: 'idle' }));

/** The newest results whose passages are kept. They are told apart by what they were written from as well. */
const KEPT = 'ai.passages.4', MOST_KEPT = 30;
type Kept = { key: string; texts: Record<string, string | null> }[];
const digest = (t: string): string => { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0; return h.toString(36); };
const keyOf = (key: string, notes: Note[]): string => (key ? `${key}:${digest(notes.map((n) => cardText(n.card)).join('\n'))}` : '');
const kept = async (): Promise<Kept> => { try { return (await getSetting<Kept>(KEPT)) ?? []; } catch { return []; } };
async function keep(key: string, texts: Record<string, string | null>): Promise<void> {
  try { await setSetting(KEPT, [{ key, texts }, ...(await kept()).filter((k) => k.key !== key)].slice(0, MOST_KEPT)); } catch { /* written again next time */ }
}

let turn = 0;
/** One subject after another, the most important first; stops as soon as another result is on the screen. */
async function writeAll(key: string, notes: Note[]): Promise<void> {
  const mine = ++turn;
  const seed = [...key].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 100_000, 7);
  if (useWritten.getState().key !== key) {
    useWritten.setState({ key, texts: {}, state: 'idle' });
    const before = (await kept()).find((k) => k.key === key);
    if (turn !== mine) return;
    if (before) useWritten.setState({ texts: before.texts });
  }
  const left = () => notes.filter((n) => !(n.id in useWritten.getState().texts));
  if (!left().length) return;
  useWritten.setState({ state: 'loading' });
  try {
    const engine = await loadWriter();
    if (turn !== mine) return;
    useWritten.setState({ state: 'writing' });
    for (const n of left()) {
      if (turn !== mine) return;
      const text = await writeUp(engine, n, seed);
      if (turn !== mine) return;
      useWritten.setState((s) => ({ texts: { ...s.texts, [n.id]: text } }));
      await keep(key, useWritten.getState().texts);
      if (turn !== mine) return;
    }
    useWritten.setState({ state: 'idle' });
    await unloadWriter();
  } catch {
    if (turn !== mine) return;
    useWritten.setState({ state: 'failed' });
    await unloadWriter();
  }
}

export interface Insights {
  /** what stands so far, in the order of the notes */
  passages: Passage[];
  state: 'idle' | 'loading' | 'writing' | 'failed';
  retry: () => void;
}

/** `result` names the result the notes are about; `ready` is false while there may still be more notes to come. */
export function useInsights(result: string, notes: Note[], ready: boolean): Insights {
  const key = useMemo(() => keyOf(result, notes), [result, notes]);
  const model = useWriter((s) => s.status === 'ready');
  const w = useWritten();
  const mine = w.key === key;
  useEffect(() => {
    if (!model || !ready || !key || !notes.length) return;
    void writeAll(key, notes);
    return () => { turn++; if (['loading', 'writing'].includes(useWritten.getState().state)) { useWritten.setState({ state: 'idle' }); void unloadWriter(); } };
  }, [model, ready, key, notes]);
  return {
    passages: mine ? notes.flatMap((n) => (w.texts[n.id] ? [{ id: n.id, heading: n.heading, text: w.texts[n.id]! }] : [])) : [],
    state: mine ? w.state : 'idle',
    retry: () => void writeAll(key, notes),
  };
}
