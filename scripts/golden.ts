/** Records the fingerprints of the self-test cases in src/engine/golden.json. Run ONLY when a change to the engine is meant to change results. usage: npm run golden:update */
import { writeFileSync } from 'node:fs';
import { fingerprint, GOLDEN_CASES } from '../src/engine/selftest';

const out = GOLDEN_CASES.map(fingerprint);
writeFileSync('src/engine/golden.json', `${JSON.stringify(out, null, 1)}\n`);
console.log(out);
