/**
 * REP-04. A report carries what it was made from: the result manifest, a fingerprint of everything in the plan that
 * the simulation reads, a checksum of the exact plan file, and a checksum of the figures it states. "Verify" reads a
 * report file back and says whether it is intact and whether the plan it describes has changed since.
 */
import { parsePlanFile, planFileText } from '../model/load';
import type { Plan, SimulationResult } from '../types';
import { planHash, stableJson, textHash, type ResultManifest } from '../uq/manifest';

export interface ReportIntegrity {
  planHash: string;
  planChecksum: string;
  summaryChecksum: string;
  manifest?: ResultManifest;
}

/** The fingerprint of a plan as a file carries it (the file rounds coordinates to a micrometre). */
export function fileFingerprint(plan: Plan): string {
  return planHash(parsePlanFile(planFileText(plan)).plan);
}

export function integrityOf(planFile: string, plan: Plan, summary: unknown, result: SimulationResult): ReportIntegrity {
  void plan;
  return { planHash: planHash(parsePlanFile(planFile).plan), planChecksum: textHash(planFile), summaryChecksum: textHash(stableJson(summary)), manifest: result.manifest };
}

export type Verdict =
  | { ok: false; reason: string }
  | { ok: true; plan: Plan; name: string; library: 'unchanged' | 'changed' | 'absent'; generatedAt: string };

/** Check a report file: its plan file and figures match their checksums, and how it relates to the plan stored here. */
export function verifyReport(text: string, findCurrent: (id: string) => Plan | undefined): Verdict {
  let r: { planFile?: unknown; summary?: unknown; integrity?: Partial<ReportIntegrity>; generatedAt?: unknown };
  try { r = JSON.parse(text); } catch { return { ok: false, reason: 'This is not a report file (it is not JSON).' }; }
  const i = r.integrity;
  if (!i || typeof r.planFile !== 'string') return { ok: false, reason: 'This report has no integrity record (it was made by an older version), so it cannot be verified.' };
  if (textHash(r.planFile) !== i.planChecksum) return { ok: false, reason: 'The plan inside this report does not match its checksum: the file has been altered.' };
  if (textHash(stableJson(r.summary)) !== i.summaryChecksum) return { ok: false, reason: 'The figures in this report do not match their checksum: the file has been altered.' };
  let plan: Plan;
  try { plan = parsePlanFile(r.planFile).plan; } catch { return { ok: false, reason: 'The plan inside this report cannot be read.' }; }
  if (planHash(plan) !== i.planHash) return { ok: false, reason: 'The plan inside this report does not match the plan the results were made from.' };
  const now = findCurrent(plan.id);
  return {
    ok: true, plan, name: plan.name, generatedAt: typeof r.generatedAt === 'string' ? r.generatedAt : '',
    library: !now ? 'absent' : fileFingerprint(now) === i.planHash ? 'unchanged' : 'changed',
  };
}

export { planFileText };
