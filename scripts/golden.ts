/**
 * The fingerprints of the self-test cases in src/engine/golden.json, bit for bit.
 * usage: npm run golden:check    fails if the engine no longer gives them
 *        npm run golden:update   records them anew. Run ONLY when a change to the engine is meant to change results
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fingerprint, GOLDEN_CASES } from '../src/engine/selftest';

const out = GOLDEN_CASES.map(fingerprint);
const text = `${JSON.stringify(out, null, 1)}\n`;
if (process.argv.includes('--check')) {
  if (text !== readFileSync('src/engine/golden.json', 'utf8')) { console.error('The engine no longer gives the recorded results (src/engine/golden.json).', out); process.exit(1); }
  console.log(`${out.length} recorded results reproduced bit for bit.`);
} else {
  writeFileSync('src/engine/golden.json', text);
  console.log(out);
}
