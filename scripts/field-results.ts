/**
 * SCAN-01, SCAN-03. docs/scan/field/<room>/reference.json and the scans next to it -> docs/scan/field-results.md.
 * Recordings are replayed through the current reconstruction, so `npm run check` (which fails when this file changes)
 * is the regression test of every later change to the scanner against the real rooms. usage: npm run field:results
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP } from '../src/constants';
import type { FieldReference } from '../src/scan/field/compare';
import { compareAll, parseReference, readScanFile, resultsMarkdown, type FieldRow } from '../src/scan/field/session';

const root = 'docs/scan/field';
const references: FieldReference[] = [];
const rows: FieldRow[] = [];
const rooms = existsSync(root) ? readdirSync(root).filter((d) => statSync(join(root, d)).isDirectory()).sort() : [];
for (const room of rooms) {
  const dir = join(root, room);
  const refFile = join(dir, 'reference.json');
  if (!existsSync(refFile)) { console.warn(`${dir}: no reference.json, skipped`); continue; }
  const ref = parseReference(readFileSync(refFile, 'utf8'));
  references.push(ref);
  const files = readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'reference.json').sort();
  const scans = [];
  for (const f of files) {
    try { scans.push(await readScanFile(`${room}/${f}`, readFileSync(join(dir, f), 'utf8'))); }
    catch (e) { scans.push({ file: `${room}/${f}`, method: '?', phone: '', cls: 'no-ar' as const, replayed: false, calibrated: false, problem: e instanceof Error ? e.message : String(e) }); }
  }
  rows.push(...compareAll(ref, scans));
}
const md = resultsMarkdown(references, rows, { appVersion: APP.version, generatedBy: 'npm run field:results' });
writeFileSync('docs/scan/field-results.md', md);
console.log(`docs/scan/field-results.md: ${references.length} rooms, ${rows.length} scans, ${rows.filter((r) => r.verdict?.met).length} meeting their target`);
