/** Undo and redo for the editor: whole plans on two stacks (structural sharing keeps them cheap). */
import { useCallback, useRef, useState } from 'react';
import type { Plan } from '../types';

const DEPTH = 80;

export function useHistory(current: () => Plan | null, setPlan: (p: Plan) => void) {
  const undo = useRef<Plan[]>([]);
  const redo = useRef<Plan[]>([]);
  const [depth, setDepth] = useState({ undo: 0, redo: 0 });
  const sync = () => setDepth({ undo: undo.current.length, redo: redo.current.length });

  const push = useCallback((p: Plan) => {
    undo.current.push(p);
    if (undo.current.length > DEPTH) undo.current.shift();
    redo.current = [];
    sync();
  }, []);
  const pop = useCallback(() => { undo.current.pop(); sync(); }, []);
  const back = useCallback((): boolean => {
    const prev = undo.current.pop();
    const cur = current();
    if (prev && cur) redo.current.push(cur);
    sync();
    if (prev) setPlan({ ...prev, updatedAt: Date.now() });
    return !!prev;
  }, [current, setPlan]);
  const forward = useCallback((): boolean => {
    const next = redo.current.pop();
    const cur = current();
    if (next && cur) undo.current.push(cur);
    sync();
    if (next) setPlan({ ...next, updatedAt: Date.now() });
    return !!next;
  }, [current, setPlan]);
  return { push, pop, back, forward, canUndo: depth.undo > 0, canRedo: depth.redo > 0 };
}
