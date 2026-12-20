import { describe, expect, it } from 'vitest';
import { TEMPLATES } from '../../templates/catalogue';
import { SeededRandom, deriveSeed } from '../../utils/seeds';
import { applyAction } from '../../ai/findings';
import { buildSimContext, sampleAgents } from '../agents';
import { runTrial } from '../pipeline';

/**
 * Found 7 December 2026: in the seated templates some trials ended with people still inside although every one of them
 * had a way out (the cinema in 24 of 200 trials, the assembly hall in 5). Two causes: a companion whose drawn starting
 * spot fell on a bench stood exactly on the first member of the group; and two people at the end of a row of seats, or
 * meeting head-on in the gap between two rows, could hold each other in place for good. Those trials are run here.
 */
describe('nobody with a way out is left inside a seated hall', () => {
  const plan = (id: string) => TEMPLATES.find((t) => t.id === id)!.build();

  it('the cinema: every trial that used to leave people inside now gets everyone out', () => {
    const p = plan('cinema');
    const ctx = buildSimContext(p);
    // the first trials in which people were left inside before the correction (seed of the template)
    for (const k of [7, 9, 14, 17, 24]) {
      const r = runTrial(ctx, p.masterSeed, k, { trace: false, noDensity: true });
      expect(r.trapped, `trial ${k}`).toBe(0);
      expect(r.remaining, `trial ${k}`).toBe(0);
    }
  }, 120_000);

  it('the assembly hall: the same', () => {
    const p = plan('assembly-hall');
    const ctx = buildSimContext(p);
    for (const k of [17, 55]) expect(runTrial(ctx, p.masterSeed, k, { trace: false, noDensity: true }).remaining, `trial ${k}`).toBe(0);
  }, 120_000);

  it('two parties meeting head-on between two rows sort it out: one side turns round', () => {
    const p = applyAction(plan('assembly-hall'), { kind: 'widen_exit', doorId: 'main', newWidthM: 3 });
    const ctx = buildSimContext(p);
    // trial 20 used to take 282 s: two people heading for the main door and two for the west one pushed back and forth
    // between two rows of benches for three minutes
    const r = runTrial(ctx, p.masterSeed, 20, { trace: false, noDensity: true });
    expect(r.remaining).toBe(0);
    expect(r.lastCompletion).toBeLessThan(170);
  }, 120_000);

  it('companions start beside each other, not on the same spot, wherever there is room', () => {
    for (const id of ['cinema', 'assembly-hall', 'classroom-block']) {
      const p = plan(id);
      const ctx = buildSimContext(p);
      let same = 0;
      let people = 0;
      for (let k = 0; k < 10; k++) {
        const a = sampleAgents(ctx, new SeededRandom(deriveSeed(p.masterSeed, k)));
        const seen = new Set<string>();
        for (let i = 0; i < a.length; i++) { const key = `${a[i]!.x},${a[i]!.y}`; if (seen.has(key)) same++; seen.add(key); }
        people += a.length;
      }
      // before: 1,494 people in 20 trials of the cinema stood on a companion's spot; now only where a seat row leaves no room
      expect(same / people, id).toBeLessThan(0.01);
    }
  });
});
