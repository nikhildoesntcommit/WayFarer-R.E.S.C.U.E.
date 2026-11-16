// GOV-01. Writes docs/licences/third-party.md: every package that ships inside the built app (production dependencies
// and everything they pull in), with its version and licence, followed by the data, fonts and models that are not
// npm packages (kept by hand in docs/licences/other-sources.json). Continuous integration re-runs this and fails when
// the committed file is out of date or when a package has a licence that is not on the allow-list below.
//
//   node scripts/licences.mjs          write the inventory
//   node scripts/licences.mjs --check  exit 1 if a licence is not allowed (the file is still written)
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';

/** Licences that may ship inside an Apache-2.0 application without further conditions on the application's own code. */
const ALLOWED = new Set([
  'MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD', 'CC0-1.0', 'Unlicense', 'OFL-1.1', 'BlueOak-1.0.0',
  'MIT-0', 'Zlib', 'CC-BY-4.0', 'Python-2.0',
]);

const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
const rows = [];
const bad = [];
for (const [path, info] of Object.entries(lock.packages)) {
  if (!path || info.dev || info.devOptional) continue; // '' is this project; dev packages never ship
  const name = path.replace(/^.*node_modules\//, '');
  let licence = info.license;
  if (!licence && existsSync(`${path}/package.json`)) {
    const pkg = JSON.parse(readFileSync(`${path}/package.json`, 'utf8'));
    licence = typeof pkg.license === 'string' ? pkg.license : pkg.license?.type;
  }
  licence = licence ?? 'UNKNOWN';
  // "(MIT OR Apache-2.0)" style expressions are acceptable when any alternative is allowed
  const options = licence.replace(/[()]/g, '').split(/\s+OR\s+/);
  const ok = options.some((o) => o.split(/\s+AND\s+/).every((p) => ALLOWED.has(p.trim())));
  if (!ok) bad.push(`${name}@${info.version}: ${licence}`);
  rows.push({ name, version: info.version, licence, ok });
}
rows.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

const other = JSON.parse(readFileSync('docs/licences/other-sources.json', 'utf8'));
const lines = [];
lines.push('# Third-party licences');
lines.push('');
lines.push('Written by `npm run licences` from `package-lock.json` and `docs/licences/other-sources.json`. Do not edit by hand.');
lines.push('The application\'s own code is under the Apache License 2.0 (`LICENSE`); its documentation and validation record');
lines.push('are under Creative Commons Attribution 4.0 (`docs/LICENSE.md`).');
lines.push('');
lines.push('## Packages that ship inside the built application');
lines.push('');
lines.push('| Package | Version | Licence |');
lines.push('|---|---|---|');
for (const r of rows) lines.push(`| ${r.name} | ${r.version} | ${r.licence}${r.ok ? '' : ' **(not on the allow-list)**'} |`);
lines.push('');
lines.push(`${rows.length} packages. Development tools (compiler, test runners, linters) are not listed because they are not distributed.`);
for (const section of other.sections) {
  lines.push('');
  lines.push(`## ${section.title}`);
  lines.push('');
  if (section.note) { lines.push(section.note); lines.push(''); }
  lines.push('| Item | Where it is used | Source | Licence | Status |');
  lines.push('|---|---|---|---|---|');
  for (const i of section.items) lines.push(`| ${i.item} | ${i.use} | ${i.source} | ${i.licence} | ${i.status} |`);
}
lines.push('');
if (!existsSync('docs/licences')) mkdirSync('docs/licences', { recursive: true });
writeFileSync('docs/licences/third-party.md', lines.join('\n'));
console.log(`licences: ${rows.length} shipped packages written to docs/licences/third-party.md`);
if (bad.length) {
  console.error('Packages with a licence that is not on the allow-list:\n  ' + bad.join('\n  '));
  if (process.argv.includes('--check')) process.exit(1);
}
