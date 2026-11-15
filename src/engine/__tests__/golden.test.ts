import { describe, expect, it } from 'vitest';
import golden from '../golden.json';
import { fingerprint, GOLDEN_CASES } from '../selftest';

/**
 * ENG-16. These fingerprints are hashes of the raw bits of the results. The same file is checked in Chromium, Firefox
 * and WebKit by e2e/selftest.spec.ts. If a change to the engine is MEANT to change results, run `npm run golden:update`
 * and say so in the commit; if this fails unexpectedly, something made the engine depend on the machine it runs on.
 */
describe('golden results', () => {
  for (const c of GOLDEN_CASES) {
    it(`${c.id}: bit-identical to the recorded result`, () => {
      const want = (golden as { id: string; hash: string }[]).find((g) => g.id === c.id);
      expect(want, 'no recorded result for this case: run npm run golden:update').toBeDefined();
      expect(fingerprint(c).hash).toBe(want!.hash);
    });
  }
});
