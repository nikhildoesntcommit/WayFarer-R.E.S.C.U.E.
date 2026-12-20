import { describe, expect, it } from 'vitest';
import { makeRoomPlan } from '../../engine/__tests__/helpers';
import { runMonteCarloSync } from '../../engine/pipeline';
import { analyseBuilding } from '../../analysis/analyse';
import { generateFindings } from '../../ai/findings';
import { runExperiments, trialsFor } from '../experiments';
import { reasonAbout, textOf, type Insight } from '../reason';
import { figures, problemWith } from '../write';
import type { Plan } from '../../types';

async function study(plan: Plan) {
  const base = runMonteCarloSync(plan, 40, plan.masterSeed).result;
  const r = (await runExperiments(plan, base, () => undefined, () => false, (p, n, s) => Promise.resolve(runMonteCarloSync(p, n, s).result)))!;
  const analysis = analyseBuilding(plan, base);
  return { ...r, report: reasonAbout(plan, base, r.outcomes, r.places, analysis, generateFindings(base, plan, null)) };
}

describe('advice from experiments on the building', () => {
  it('two buildings that differ get different advice, and the same building gets the same advice twice', async () => {
    const crowded = makeRoomPlan({ w: 16, h: 12, exits: [{ side: 'bottom', width: 1 }, { side: 'top', width: 1 }], clusters: [{ rect: [2, 2, 14, 10], people: 120 }] });
    const quiet = makeRoomPlan({ w: 16, h: 12, exits: [{ side: 'bottom', width: 2 }, { side: 'top', width: 2 }], clusters: [{ rect: [2, 2, 14, 10], people: 8 }] });
    const a = await study(crowded), b = await study(quiet), again = await study(crowded);
    expect(again.report).toEqual(a.report);
    const ids = (r: typeof a) => r.report.insights.map((i) => i.id);
    expect(ids(a)).not.toEqual(ids(b));
    // the crowded room is held up by its doors, the quiet one is not
    const wider = (r: typeof a) => r.outcomes.find((o) => o.kind === 'widen-exits')!;
    expect(wider(a).sure && wider(a).deltaS < -4).toBe(true);
    expect(wider(b).deltaS).toBeGreaterThan(-4);
    expect(ids(a).some((i) => ['wider-exits', 'one-exit'].includes(i))).toBe(true);
    expect(a.outcomes.filter((o) => o.kind === 'close').every((o) => o.sure && o.deltaS > 10)).toBe(true);
  }, 120_000);

  it('a room with one exit is told so, and finished experiments are not run again', async () => {
    const plan = makeRoomPlan({ w: 10, h: 8, exits: [{ side: 'bottom', width: 1 }], clusters: [{ rect: [2, 2, 8, 6], people: 12 }] });
    const s = await study(plan);
    expect(s.outcomes.some((o) => o.kind === 'close')).toBe(false);
    expect(s.report.insights.map((i) => i.id)).toContain('single');
    const base = runMonteCarloSync(plan, 40, plan.masterSeed).result;
    let ran = 0;
    const r = await runExperiments(plan, base, () => undefined, () => false, (p, n, q) => { ran++; return Promise.resolve(runMonteCarloSync(p, n, q).result); }, s.outcomes);
    expect(ran).toBe(0);
    expect(r!.outcomes).toEqual(s.outcomes);
  }, 120_000);

  it('the number of trials depends on the crowd, not the device', () => {
    expect([trialsFor(50), trialsFor(400), trialsFor(2000)]).toEqual([40, 24, 16]);
  });
});

describe('the check on what the model writes', () => {
  const insight = (found: string, why: string): Insight => ({ id: 'x', tone: 'guard', title: 'Neither exit can cover for the other', weight: 1, points: { found, why, todo: '' } });
  const lose = insight('With Exit B (beside Class 4) locked, the building takes 50 seconds longer to empty. With Exit A (beside Class 1) locked, it takes 47 seconds longer.', 'Exit A then has to take all 124 people instead of 60.');

  it('reads what each time means', () => {
    expect(figures('It takes 2 min 8 s longer')).toEqual([{ n: '128', time: true, sense: 'longer' }]);
    expect(figures('Widening saves 3 seconds, and 12 people wait')).toEqual([{ n: '3', time: true, sense: 'shorter' }, { n: '12', time: false, sense: 'plain' }]);
    expect(figures('It takes 50 seconds')[0]!.sense).toBe('plain');
  });
  it('lets the app\'s own sentences and a faithful write-up through', () => {
    expect(problemWith(lose, textOf(lose))).toBeNull();
    expect(problemWith(lose, 'With Exit B beside Class 4 locked, the building takes 50 seconds longer to empty because all 124 people must use Exit A instead of the 60 who normally do. With Exit A beside Class 1 locked, it takes 47 seconds longer.')).toBeNull();
  });
  // every one of these was written by a model during the trials
  it.each([
    ['a time that is now a total', 'Locking Exit B (beside Class 4) or Exit A (beside Class 1) would increase evacuation time to 50 or 47 seconds because all 124 people would have to use one exit instead of 60.'],
    ['an exit that is both lost and used', 'With Exit B locked, the building takes 50 seconds longer to empty, as Exit B then has to take all 124 people instead of 60. With Exit A locked, it takes 47 seconds longer.'],
    ['a figure set against the wrong one', 'With Exit B locked, the building takes 50 seconds longer to empty, because Exit A has to take all 60 people instead of 124. With Exit A locked, it takes 47 seconds longer.'],
    ['times that have changed places', 'With Exit A locked, the building takes 50 seconds longer to empty. With Exit B locked, it takes 47 seconds longer, because Exit A then has to take all 124 people instead of 60.'],
    ['half an answer', 'Keep every exit unlocked whenever people are inside the building.'],
  ])('refuses %s', (_, text) => { expect(problemWith(lose, text)).not.toBeNull(); });
  it('refuses a judgement the note does not make', () => {
    const extra = insight('One more 1.2 m exit at the top saves 26 seconds, against 30 seconds for the best widening.', '56 of the 140 people would use it.');
    expect(problemWith(extra, 'One more 1.2 m exit at the top saves 26 seconds, which is better than the best widening of 30 seconds, because 56 of the 140 people would use it.')).not.toBeNull();
  });
});
