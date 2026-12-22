import type { Plan } from '../types';

/** "Exit A", "Exit B", ... in plan order. */
export function exitLabels(plan: Plan | null): Record<string, string> {
  const out: Record<string, string> = {};
  (plan?.doors ?? []).filter((d) => d.isExit).forEach((d, i) => { out[d.id] = `Exit ${String.fromCharCode(65 + (i % 26))}${i >= 26 ? Math.floor(i / 26) : ''}`; });
  return out;
}
