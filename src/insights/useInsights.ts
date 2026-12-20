import { useEffect } from 'react';
import { create } from 'zustand';
import type { Note } from './notes';
import { loadWriter, unloadWriter, writeUp } from './write';
import { useWriter } from './writer';

/** What the model wrote about one thing, under its heading. */
export interface Passage { id: string; heading: string; text: string }

/** Kept while the app is open, so leaving the results and coming back does not write them again. `null`: no try passed. */
interface Written { key: string; texts: Record<string, string | null>; state: 'idle' | 'writing' | 'failed' }
const useWritten = create<Written>(() => ({ key: '', texts: {}, state: 'idle' }));

let turn = 0;
/** One subject after another, the most important first; stops as soon as another result is on the screen. */
async function writeAll(key: string, notes: Note[]): Promise<void> {
  const mine = ++turn;
  const seed = [...key].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 100_000, 7);
  if (useWritten.getState().key !== key) useWritten.setState({ key, texts: {}, state: 'idle' });
  const left = () => notes.filter((n) => !(n.id in useWritten.getState().texts));
  if (!left().length) return;
  useWritten.setState({ state: 'writing' });
  try {
    const engine = await loadWriter(() => undefined);
    for (const n of left()) {
      if (turn !== mine) return;
      const text = await writeUp(engine, n, seed);
      if (turn !== mine) return;
      useWritten.setState((s) => ({ texts: { ...s.texts, [n.id]: text } }));
    }
    useWritten.setState({ state: 'idle' });
    await unloadWriter();
  } catch {
    if (turn === mine) useWritten.setState({ state: 'failed' });
  }
}

/** `key` names the result the notes are about. */
export function useInsights(key: string, notes: Note[]): { passages: Passage[]; writing: boolean; failed: boolean; retry: () => void } {
  const ready = useWriter((s) => s.status === 'ready');
  const w = useWritten();
  const mine = w.key === key;
  useEffect(() => {
    if (!ready || !key || !notes.length) return;
    void writeAll(key, notes);
    return () => { turn++; if (useWritten.getState().state === 'writing') { useWritten.setState({ state: 'idle' }); void unloadWriter(); } };
  }, [ready, key, notes]);
  return {
    passages: mine ? notes.flatMap((n) => (w.texts[n.id] ? [{ id: n.id, heading: n.heading, text: w.texts[n.id]! }] : [])) : [],
    writing: mine && w.state === 'writing',
    failed: mine && w.state === 'failed',
    retry: () => void writeAll(key, notes),
  };
}
