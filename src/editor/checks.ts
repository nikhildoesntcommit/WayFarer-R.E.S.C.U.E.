/** The validation bar's checks and the quick estimate, worked out shortly after the plan stops changing. */
import { useEffect, useRef, useState } from 'react';
import { estimatePlan, type Estimate } from '../ai/surrogate';
import { validatePlan, type Validation } from '../marking/validation';
import type { Plan } from '../types';
import { namedRooms, type NamedRoom } from '../draw/rooms';
import { drawingIssues, type DrawingIssue } from '../draw/liveChecks';

export function useChecks(plan: Plan | null): { validation: Validation | null; last: Validation | null; quick: Estimate | null; rooms: NamedRoom[]; issues: DrawingIssue[] } {
  const [quick, setQuick] = useState<Estimate | null>(null);
  // EDIT-15: the named rooms' outlines, worked out shortly after the plan stops changing (each needs a flood fill)
  const [rooms, setRooms] = useState<NamedRoom[]>([]);
  // EDIT-22: the drawing checks, after the plan settles
  const [issues, setIssues] = useState<DrawingIssue[]>([]);
  // validation rasterises the plan, so it runs shortly after the plan stops changing, never on every pointer move
  const [checked, setChecked] = useState<{ plan: Plan; v: Validation } | null>(() => (plan ? { plan, v: validatePlan(plan) } : null));
  const everChecked = useRef(checked !== null);
  useEffect(() => {
    if (!plan) return;
    // the first check is immediate, so the validation bar is there from the start and the canvas never changes size under the pointer
    const idV = window.setTimeout(() => setChecked({ plan, v: validatePlan(plan) }), everChecked.current ? 120 : 0);
    everChecked.current = true;
    const idQ = window.setTimeout(() => { try { setQuick(estimatePlan(plan)); } catch { setQuick(null); } }, 600);
    const idR = window.setTimeout(() => { try { setRooms(namedRooms(plan)); } catch { setRooms([]); } }, 200);
    const idI = window.setTimeout(() => { try { setIssues(drawingIssues(plan)); } catch { setIssues([]); } }, 400);
    return () => { window.clearTimeout(idV); window.clearTimeout(idQ); window.clearTimeout(idR); window.clearTimeout(idI); };
  }, [plan]);
  // Until the first (deferred) check has landed, the bar is filled by one synchronous check, so that it is on screen in
  // the same paint as the canvas: a bar that appears a moment later resizes the canvas under the user's finger.
  const firstCheck = useRef<{ plan: Plan; v: Validation } | null>(null);
  if (plan && !checked && firstCheck.current?.plan !== plan) firstCheck.current = { plan, v: validatePlan(plan) };
  const validation = checked && checked.plan === plan ? checked.v : !checked && firstCheck.current?.plan === plan ? firstCheck.current.v : null;
  return { validation, last: checked?.v ?? firstCheck.current?.v ?? null, quick, rooms, issues };
}
