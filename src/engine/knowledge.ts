/**
 * What people know about the ways out. Real people do not all head for the nearest exit: many leave by the door they came
 * in by, because it is the one they think of (Sime & Kimura 1988). And nobody knows that an exit is blocked before reaching it or
 * being told. Without this the model showed the best a crowd could do, not what it does.
 */
import { KNOWLEDGE } from '../constants';
import type { Plan } from '../types';

export type ExitKnowledge = NonNullable<Plan['exitKnowledge']>;

/** Who the people are, when the plan does not say: a practised drill shows everybody the exits; a slow response means visitors. */
export function exitKnowledgeOf(plan: Pick<Plan, 'exitKnowledge' | 'response'>): ExitKnowledge {
  if (plan.exitKnowledge) return plan.exitKnowledge;
  return plan.response === 'immediate' || plan.response === 'drilled' ? 'all' : plan.response === 'slow' ? 'visitors' : 'regular';
}

/**
 * The exits people normally come in by: those marked so, or else the widest ones (a building's main doors are its widest).
 * 1 = an everyday door. Null when that is every exit, so that there is nothing to know.
 */
export function everydayExits(plan: Pick<Plan, 'doors'>, exitIds: string[]): Uint8Array | null {
  const doors = exitIds.map((id) => plan.doors.find((d) => d.id === id));
  const marked = doors.some((d) => d?.entrance);
  const widest = Math.max(0, ...doors.map((d) => d?.widthM ?? 0));
  const out = Uint8Array.from(doors, (d) => ((marked ? d?.entrance : (d?.widthM ?? 0) >= KNOWLEDGE.mainDoorWidth * widest) ? 1 : 0));
  return out.every((v) => v === 1) ? null : out;
}

/** The same doors with the everyday ones marked, before a width is changed or an exit added: neither changes which door people came in by. */
export function markEveryday(doors: Plan['doors']): Plan['doors'] {
  if (doors.some((d) => d.isExit && d.entrance)) return doors;
  const ids = doors.filter((d) => d.isExit).map((d) => d.id);
  const main = everydayExits({ doors }, ids);
  return doors.map((d) => (d.isExit && (!main || main[ids.indexOf(d.id)]) ? { ...d, entrance: true } : d));
}
