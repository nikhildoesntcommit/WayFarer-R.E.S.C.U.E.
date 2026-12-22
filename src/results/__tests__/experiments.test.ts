import { describe, expect, it } from 'vitest';
import { analyseBuilding } from '../../analysis/analyse';
import { makeRoomPlan } from '../../engine/vv/rooms';
import { runMonteCarloSync } from '../../engine/pipeline';
import type { Plan } from '../../types';
import { changesFor } from '../experiments';
import { measuresOf } from '../measures';

const changes = (plan: Plan) => { const { result, trace } = runMonteCarloSync(plan, 8, plan.masterSeed); return changesFor(plan, measuresOf(plan, result, analyseBuilding(plan, result, { trace }))); };
const width = (p: Plan, id: string) => p.doors.find((d) => d.id === id)!.widthM;

describe('the changes tried on a building', () => {
  const quiet = makeRoomPlan({ w: 8, h: 6, exits: [{ side: 'bottom', width: 1 }], clusters: [{ rect: [1, 1, 7, 5], people: 4 }] });
  it('even a quiet room has something to try, and nothing that makes no sense in it', () => {
    const c = changes(quiet), ids = c.map((x) => x.id);
    expect(ids).toEqual(expect.arrayContaining(['sooner', 'wider']));
    expect(ids).not.toContain('shut'); // the only way out is not blocked for a trial
    expect(ids).not.toContain('fewer');
  });
  it('each change alters its one thing, says so, and leaves the plan it came from alone', () => {
    const before = JSON.stringify(quiet), wider = changes(quiet).find((x) => x.id === 'wider')!;
    expect(width(wider.plan, 'exit-A')).toBeCloseTo(1.5, 5);
    expect(wider.label).toBe('Exit A widened from 1.00 m to 1.50 m');
    expect({ ...wider.plan, doors: [] }).toEqual({ ...quiet, doors: [] });
    expect(JSON.stringify(quiet)).toBe(before);
  });
  it('people who already set off at once cannot set off sooner', () => {
    expect(changes({ ...quiet, response: 'immediate' }).map((x) => x.id)).not.toContain('sooner');
  });
});
