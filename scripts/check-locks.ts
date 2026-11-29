/**
 * VV-23. The regression lock: every figure of the validation record (collected by `npm run validate` into
 * test-results/vv-figures.json) must lie within its tolerance of the value locked in docs/vv/locks.json. Regenerating
 * VALIDATION.md is not enough to move a figure: the lock itself has to be changed, in a commit that says why.
 *
 *   npm run validate:check            fails if a figure moved outside its tolerance, or appeared or vanished unlocked
 *   npm run validate:check -- --lock  writes the current figures as the new locks (keeps every tolerance already set)
 *
 * Default tolerance: 5 % of the locked value, and never less than 0.01 in the figure's own unit. A verdict (a case's
 * "pass") has tolerance 0: a case that starts or stops meeting its test always fails the check.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

interface Lock { value: number; tol: number }
const FIGURES = 'test-results/vv-figures.json';
const LOCKS = 'docs/vv/locks.json';

const figures = JSON.parse(readFileSync(FIGURES, 'utf8')) as Record<string, number>;
const locks: Record<string, Lock> = existsSync(LOCKS) ? JSON.parse(readFileSync(LOCKS, 'utf8')) : {};
const defaultTol = (key: string, v: number): number => (key.endsWith('.pass') ? 0 : Math.max(0.05 * Math.abs(v), 0.01));
const round = (v: number): number => Number(v.toPrecision(6));

if (process.argv.includes('--lock')) {
  const out: Record<string, Lock> = {};
  for (const k of Object.keys(figures).sort()) out[k] = { value: round(figures[k]!), tol: locks[k]?.tol ?? round(defaultTol(k, figures[k]!)) };
  writeFileSync(LOCKS, `${JSON.stringify(out, null, 1)}\n`);
  console.log(`${Object.keys(out).length} figures locked in ${LOCKS}`);
  process.exit(0);
}

const problems: string[] = [];
for (const [k, v] of Object.entries(figures)) {
  const l = locks[k];
  if (!l) { problems.push(`${k} = ${v}: a new figure with no lock (run npm run validate:check -- --lock and commit the lock)`); continue; }
  if (!Number.isFinite(v) || Math.abs(v - l.value) > l.tol) problems.push(`${k} = ${round(v)}: outside ${l.value} ± ${l.tol}`);
}
for (const k of Object.keys(locks)) if (!(k in figures)) problems.push(`${k}: locked but no longer measured`);
if (problems.length) {
  console.error(`Validation figures moved (VV-23):\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`All ${Object.keys(figures).length} validation figures are within their locked tolerances.`);
