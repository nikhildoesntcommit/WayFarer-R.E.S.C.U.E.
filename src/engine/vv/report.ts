/** Writes the two documents that come out of the verification cases: a section of VALIDATION.md and docs/vv/matrix.md. */
import { VV_CASES, type VvOutcome } from './cases';
import { VV_MATRIX, type VvRow } from './matrix';

export interface VvRun { id: string; outcome: VvOutcome }

export function runAllCases(): VvRun[] {
  return VV_CASES.map((c) => ({ id: c.id, outcome: c.run() }));
}

const cell = (s: string): string => s.replace(/\|/g, '/').replace(/\n/g, ' ');

/** The "component tests" section of VALIDATION.md. */
export function componentSection(runs: VvRun[]): string[] {
  const L: string[] = [];
  L.push('Each case below is taken from a published verification suite, or is one of the development plan\'s own analytical');
  L.push('cases checked against a hand calculation (which test, and which tests have no case yet, is in');
  L.push('`docs/vv/matrix.md`). "Met" means the simulator did what the test expects. A case marked "known deviation" is one the');
  L.push('model does not meet; it stays in the list, with the reason, until it does.', '');
  for (const c of VV_CASES) {
    const o = runs.find((r) => r.id === c.id)!.outcome;
    const verdict = o.pass ? 'Met' : c.knownDeviation ? 'NOT met (known deviation)' : 'NOT met';
    L.push(`### ${c.title}`, '');
    L.push(`*Case \`${c.id}\`, ${c.kind}.* ${c.setup}`, '');
    L.push(`- Expected: ${o.expected}.`);
    L.push(`- Measured: ${o.measured}.`);
    L.push(`- **${verdict}.**${!o.pass && c.knownDeviation ? ` ${c.knownDeviation}` : ''}`, '');
  }
  return L;
}

const STATUS_TEXT: Record<VvRow['status'], string> = {
  automated: 'Automated',
  interim: 'Automated in part',
  planned: 'No case yet',
  'not-applicable': 'Not applicable',
};

/** docs/vv/matrix.md */
export function matrixDocument(runs: VvRun[]): string {
  const unknown = VV_MATRIX.filter((r) => r.case && !VV_CASES.some((c) => c.id === r.case));
  if (unknown.length) throw new Error(`no such case: ${unknown.map((r) => r.case).join(', ')}`);
  const L: string[] = [];
  L.push('# Verification and validation test matrix', '');
  L.push('Written by `npm run validate` from `src/engine/vv/matrix.ts`. Do not edit by hand.', '');
  L.push('Every test of the published verification suites is listed here with the automated case that runs it, or with the');
  L.push('reason it has no case yet and the task of the development plan that will supply one. Running a suite\'s tests is not');
  L.push('a claim of conformance with that suite: several tests cannot be run until the features they exercise exist.', '');
  L.push('**Sources.** NIST Technical Note 1822 (2013), section 3.1; IMO MSC.1/Circ.1533 (2016), annex 3; RiMEA guideline');
  L.push('version 4.1.2 (17 April 2026), annex. The texts were read on 16 November 2026. ISO 20414:2020 is not openly published');
  L.push('and has **not** been read; see its row.', '');
  const suites = [...new Set(VV_MATRIX.map((r) => r.suite))];
  L.push('## Summary', '', '| Suite | Tests | Automated | Automated in part | No case yet | Not applicable |', '|---|---|---|---|---|---|');
  for (const s of suites) {
    const rows = VV_MATRIX.filter((r) => r.suite === s);
    const n = (st: VvRow['status']) => rows.filter((r) => r.status === st).length;
    L.push(`| ${s} | ${rows.length} | ${n('automated')} | ${n('interim')} | ${n('planned')} | ${n('not-applicable')} |`);
  }
  L.push('');
  for (const s of suites) {
    L.push(`## ${s}`, '', '| Test | What it checks | State | Case | Result of the case | Task | Note |', '|---|---|---|---|---|---|---|');
    for (const r of VV_MATRIX.filter((x) => x.suite === s)) {
      const run = r.case ? runs.find((x) => x.id === r.case) : undefined;
      const result = run ? (run.outcome.pass ? 'met' : 'not met') : '';
      L.push(`| ${r.test} | ${cell(r.title)} | ${STATUS_TEXT[r.status]} | ${r.case ? `\`${r.case}\`` : ''} | ${result} | ${r.task ?? ''} | ${cell(r.note ?? '')} |`);
    }
    L.push('');
  }
  L.push('## Validation against experiments and drills', '');
  L.push('The suites above are verification (does the code do what the model says). Validation against measured crowds is a');
  L.push('separate programme (tasks VV-10 to VV-17 of the plan) and is reported in `VALIDATION.md` as each part is completed.', '');
  return L.join('\n');
}
