/**
 * ENG-17. The editor's checks (validation bar, named rooms, drawing checks, quick estimate) as plain data, so that they
 * can be worked out in a worker and never hold up the pointer. The same function runs in the worker and, where there
 * is no worker, on the page.
 */
import { estimatePlan, type Estimate } from '../ai/surrogate';
import { namedRooms, type NamedRoom } from '../draw/rooms';
import { drawingIssues, type DrawingIssue } from '../draw/liveChecks';
import { validatePlan, type Validation } from '../marking/validation';
import type { Plan } from '../types';

/** A drawing issue as data: its fix is named, and applied on the page by `applyIssueFix` when it is tapped. */
export type CheckedIssue = Omit<DrawingIssue, 'fix'> & { fixLabel?: string };

export type CheckReply =
  | { id: number; kind: 'validation'; value: Validation }
  | { id: number; kind: 'rooms'; value: NamedRoom[] }
  | { id: number; kind: 'issues'; value: CheckedIssue[] }
  | { id: number; kind: 'estimate'; value: Estimate | null };

export interface CheckRequest { id: number; plan: Plan }

/** What the checks read: the plan without its pictures and scan evidence, which can be megabytes and none of them use. */
export function forChecks(plan: Plan): Plan {
  if (!plan.underlay && !plan.moreUnderlays?.length && !plan.scanEvidence) return plan;
  const { underlay: _u, moreUnderlays: _m, scanEvidence: _e, ...rest } = plan;
  void _u; void _m; void _e;
  return rest as Plan;
}

/** Every check, the validation first (it fills the bar), each sent as soon as it is ready. */
export function runChecks(id: number, plan: Plan, send: (r: CheckReply) => void): void {
  send({ id, kind: 'validation', value: validatePlan(plan) });
  let rooms: NamedRoom[] = [];
  try { rooms = namedRooms(plan); } catch { /* an unfinished drawing has no rooms yet */ }
  send({ id, kind: 'rooms', value: rooms });
  let issues: CheckedIssue[] = [];
  try { issues = drawingIssues(plan).map(({ fix, ...i }) => (fix ? { ...i, fixLabel: fix.label } : i)); } catch { /* likewise */ }
  send({ id, kind: 'issues', value: issues });
  let estimate: Estimate | null = null;
  try { estimate = estimatePlan(plan); } catch { /* no estimate for a plan that cannot run */ }
  send({ id, kind: 'estimate', value: estimate });
}
