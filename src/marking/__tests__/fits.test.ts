import { describe, expect, it } from 'vitest';
import { roomPlan, DEFAULT_ROOM, withPeople } from '../../scout/occupancy';
import { TEMPLATES } from '../../templates/catalogue';
import { validatePlan } from '../validation';

describe('everyone has to fit', () => {
  it('a crowd that cannot stand in the room stops the run and says how many can', () => {
    const v = validatePlan(withPeople(roomPlan(DEFAULT_ROOM), 5000));
    expect(v.canSimulate).toBe(false);
    expect(v.checks.find((c) => c.id === 'room')!.detail).toMatch(/5,000 people do not fit.*at most \d+/);
    expect(validatePlan(withPeople(roomPlan(DEFAULT_ROOM), 100)).canSimulate).toBe(true);
  });
  it('every example can be run', () => {
    for (const t of TEMPLATES) expect(validatePlan(t.build()).canSimulate, t.id).toBe(true);
  });
});
