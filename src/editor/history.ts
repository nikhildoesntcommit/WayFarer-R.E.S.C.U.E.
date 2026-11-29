/**
 * EDIT-03. The editor's history: every edit is a named command ("Move wall"), kept as the plan before it on an undo
 * stack (structural sharing keeps the copies cheap). The history is stored with the plan, so it survives a reload; a
 * command that repeats within a moment on the same thing (typing a length, nudging) joins the one before it.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { loadHistory, saveHistory, type HistoryEntry } from '../persistence/db';
import type { Plan } from '../types';

export const HISTORY_DEPTH = 80;
/** how many steps are stored for after a reload (the rest stay in memory for this session) */
const STORED_DEPTH = 30;
const COALESCE_MS = 800;

export interface History {
  /** record the plan as it was before a command; `key` joins repeats of the same command on the same thing */
  push: (before: Plan, label: string, key?: string) => void;
  /** forget the last entry (a command that was refused after it began) */
  pop: () => void;
  back: (steps?: number) => boolean;
  forward: () => boolean;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  /** names of the commands that can be undone, most recent first */
  undoList: string[];
}

export function useHistory(current: () => Plan | null, setPlan: (p: Plan) => void): History {
  const undo = useRef<HistoryEntry[]>([]);
  const redo = useRef<HistoryEntry[]>([]);
  const last = useRef<{ key: string; at: number } | null>(null);
  const [, setVersion] = useState(0);
  const changed = useRef(false);
  const sync = () => { changed.current = true; setVersion((v) => v + 1); };

  const push = useCallback((before: Plan, label: string, key?: string) => {
    const now = Date.now();
    if (key && last.current?.key === key && now - last.current.at < COALESCE_MS && undo.current.length > 0) {
      last.current.at = now; // the same command again on the same thing: it stays one step
      redo.current = [];
      sync();
      return;
    }
    last.current = key ? { key, at: now } : null;
    undo.current.push({ label, plan: before });
    if (undo.current.length > HISTORY_DEPTH) undo.current.shift();
    redo.current = [];
    sync();
  }, []);
  const pop = useCallback(() => { undo.current.pop(); last.current = null; sync(); }, []);
  const back = useCallback((steps = 1): boolean => {
    let plan = current();
    let moved = false;
    for (let k = 0; k < steps && undo.current.length > 0; k++) {
      const e = undo.current.pop()!;
      if (plan) redo.current.push({ label: e.label, plan });
      plan = e.plan;
      moved = true;
    }
    last.current = null;
    sync();
    if (moved && plan) setPlan({ ...plan, updatedAt: Date.now() });
    return moved;
  }, [current, setPlan]);
  const forward = useCallback((): boolean => {
    const e = redo.current.pop();
    const cur = current();
    if (e && cur) undo.current.push({ label: e.label, plan: cur });
    last.current = null;
    sync();
    if (e) setPlan({ ...e.plan, updatedAt: Date.now() });
    return !!e;
  }, [current, setPlan]);

  // restore the stored history of this plan once, if it ends at the plan as it is now
  const plan = current();
  const loadedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!plan || loadedFor.current === plan.id) return;
    loadedFor.current = plan.id;
    const id = plan.id;
    loadHistory(id, plan.updatedAt).then((h) => {
      if (!h || current()?.id !== id || undo.current.length > 0) return;
      undo.current = h.undo;
      redo.current = h.redo;
      setVersion((v) => v + 1);
    }).catch(() => undefined);
  }, [plan, current]);

  // store it shortly after it changes, or after the plan it leads to has moved on (a rename is not a command)
  const savedFor = useRef<number | null>(null);
  useEffect(() => {
    if (!plan || (!changed.current && (savedFor.current === plan.updatedAt || undo.current.length + redo.current.length === 0))) return;
    const t = window.setTimeout(() => {
      changed.current = false;
      savedFor.current = plan.updatedAt;
      void saveHistory({ planId: plan.id, current: plan.updatedAt, undo: undo.current.slice(-STORED_DEPTH), redo: redo.current.slice(-STORED_DEPTH) }).catch(() => undefined);
    }, 700);
    return () => window.clearTimeout(t);
  });

  const u = undo.current;
  const r = redo.current;
  return {
    push, pop, back, forward,
    canUndo: u.length > 0, canRedo: r.length > 0,
    undoLabel: u.length ? u[u.length - 1]!.label : null, redoLabel: r.length ? r[r.length - 1]!.label : null,
    undoList: u.map((e) => e.label).reverse(),
  };
}
