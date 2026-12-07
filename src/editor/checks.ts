/**
 * The validation bar's checks, the named rooms, the drawing checks and the quick estimate, worked out shortly after the
 * plan stops changing. ENG-17: they run in a worker, so a large plan never holds up the pointer; the very first check
 * runs on the page, so the validation bar is on screen in the same paint as the canvas.
 */
import { useEffect, useRef, useState } from 'react';
import type { Estimate } from '../ai/surrogate';
import { validatePlan, type Validation } from '../marking/validation';
import type { Plan } from '../types';
import type { NamedRoom } from '../draw/rooms';
import { forChecks, runChecks, type CheckedIssue, type CheckReply } from './checksCore';

/** One worker for the page's lifetime: starting one costs more than the checks it would run. */
let shared: Worker | null | undefined;
function checksWorker(): Worker | null {
  if (shared !== undefined) return shared;
  try {
    shared = typeof Worker !== 'undefined' ? new Worker(new URL('./checks.worker.ts', import.meta.url), { type: 'module' }) : null;
  } catch {
    shared = null;
  }
  return shared;
}
let nextId = 1;

export function useChecks(plan: Plan | null): { validation: Validation | null; last: Validation | null; quick: Estimate | null; rooms: NamedRoom[]; issues: CheckedIssue[] } {
  const [quick, setQuick] = useState<Estimate | null>(null);
  const [rooms, setRooms] = useState<NamedRoom[]>([]);
  const [issues, setIssues] = useState<CheckedIssue[]>([]);
  const [checked, setChecked] = useState<{ plan: Plan; v: Validation } | null>(null);
  // the plan each request was made for, so a reply is matched to its plan and a late reply to an old plan is dropped
  const asked = useRef(new Map<number, Plan>());
  const latest = useRef(0);

  useEffect(() => {
    const w = checksWorker();
    if (!w) return;
    const onReply = (e: MessageEvent<CheckReply>) => receive(e.data);
    w.addEventListener('message', onReply);
    return () => w.removeEventListener('message', onReply);
  }, []);

  function receive(r: CheckReply): void {
    const forPlan = asked.current.get(r.id);
    if (!forPlan || r.id !== latest.current) return;
    if (r.kind === 'validation') setChecked({ plan: forPlan, v: r.value });
    else if (r.kind === 'rooms') setRooms(r.value);
    else if (r.kind === 'issues') setIssues(r.value);
    else { setQuick(r.value); asked.current.delete(r.id); }
  }

  useEffect(() => {
    if (!plan) return;
    const t = window.setTimeout(() => {
      const id = nextId++;
      latest.current = id;
      asked.current.clear();
      asked.current.set(id, plan);
      const w = checksWorker();
      if (w) w.postMessage({ id, plan: forChecks(plan) });
      else runChecks(id, plan, receive);
    }, 120);
    return () => window.clearTimeout(t);
  }, [plan]);

  // Until the first check has landed, the bar is filled by one check on the page, so that it is on screen in the same
  // paint as the canvas: a bar that appears a moment later resizes the canvas under the user's finger.
  const firstCheck = useRef<{ plan: Plan; v: Validation } | null>(null);
  if (plan && !checked && firstCheck.current?.plan !== plan) firstCheck.current = { plan, v: validatePlan(plan) };
  const validation = checked && checked.plan === plan ? checked.v : !checked && firstCheck.current?.plan === plan ? firstCheck.current.v : null;
  return { validation, last: checked?.v ?? firstCheck.current?.v ?? null, quick, rooms, issues };
}
