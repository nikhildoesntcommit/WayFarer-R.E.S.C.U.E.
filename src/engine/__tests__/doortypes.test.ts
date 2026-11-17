import { describe, expect, it } from 'vitest';
import { parsePlanFile, planFileText } from '../../model/load';
import type { Door } from '../../types';
import { DOOR_TYPES, doorCapacity, doorCapacityOf, UNLIMITED_PPS } from '../doors';
import { runMonteCarloSync } from '../pipeline';
import { PLAIN, rectWalls, vvPlan } from '../vv/build';

const room = (patch: Partial<Door> = {}, people = 60) => {
  const p = vvPlan({ walls: rectWalls(0, 0, 12, 8), doors: [{ id: 'out', wall: 'w-right', at: [12, 4], width: 1.0 }], areas: [{ rect: [1, 1, 9, 7], people }] });
  p.doors = p.doors.map((d) => ({ ...d, ...patch }));
  return p;
};

describe('doors as real objects (ENG-12)', () => {
  it('every door type has a sourced capacity or is marked as needing one', () => {
    for (const [k, t] of Object.entries(DOOR_TYPES)) {
      expect(t.source.length, k).toBeGreaterThan(20);
      if (t.needsSource) expect(t.source, k).toMatch(/^ASSUMED/);
      else expect(t.source, k).toMatch(/SFPE/);
    }
    const base = { id: 'd', widthM: 1.2 };
    expect(doorCapacityOf(base).pps).toBeCloseTo(doorCapacity(1.2), 9);
    expect(doorCapacityOf({ ...base, doorType: 'turnstile' }).assumed).toBe(true);
    expect(doorCapacityOf({ ...base, capacityBasis: 'measured', capacityPps: 0.8, capacitySource: 'Drill 3 May 2026' })).toMatchObject({ pps: 0.8, basis: 'measured', assumed: false });
    expect(doorCapacityOf({ ...base, capacityBasis: 'code', capacityPps: 0.8 }).assumed).toBe(true); // no source given
    expect(doorCapacityOf({ ...base, capacityBasis: 'emergent' }).pps).toBe(UNLIMITED_PPS);
  });

  it('a measured capacity is what the door passes while a queue stands', () => {
    const { result } = runMonteCarloSync(room({ capacityBasis: 'measured', capacityPps: 0.4, capacitySource: 'test' }), 3, 1, undefined, PLAIN);
    const flow = result.curves!.doors.find((d) => d.id === 'out')!;
    expect(flow.capacity).toBeCloseTo(0.4, 9);
    expect(result.exitFlowRates!.out).toBeCloseTo(0.4, 1);
  });

  it('an unlimited (emergent) door passes more than the handbook allows', () => {
    const sfpe = runMonteCarloSync(room(), 3, 1, undefined, PLAIN).result;
    const free = runMonteCarloSync(room({ capacityBasis: 'emergent' }), 3, 1, undefined, PLAIN).result;
    expect(free.exitFlowRates!.out!).toBeGreaterThan(sfpe.exitFlowRates!.out! * 1.2);
  });

  it('a door locked at 20 s stops flow at 20 s; the people still inside reroute to the other door', () => {
    const plan = vvPlan({
      walls: rectWalls(0, 0, 20, 8),
      doors: [{ id: 'near', wall: 'w-right', at: [20, 4], width: 1.0 }, { id: 'far', wall: 'w-left', at: [0, 4], width: 1.0 }],
      areas: [{ rect: [12, 1, 19, 7], people: 80 }],
    });
    plan.doors = plan.doors.map((d) => (d.id === 'near' ? { ...d, lockedFromS: 20 } : d));
    const { result } = runMonteCarloSync(plan, 3, 2, undefined, PLAIN);
    const c = result.curves!;
    const near = c.doors.find((d) => d.id === 'near')!;
    const after = Array.from(near.flow).slice(Math.ceil(20 / c.binS) + 1).reduce((a, v) => a + v, 0);
    expect(after).toBe(0);
    expect(result.exitLoads.far!).toBeGreaterThan(10);
    expect((result.trapped ?? 0) + (result.notFinished ?? 0)).toBe(0);
    expect(result.conservationPass).toBe(true);
  });

  it('the only exit locked at 10 s: the people not yet out have no way out', () => {
    const { result } = runMonteCarloSync(room({ lockedFromS: 10 }, 80), 3, 3, undefined, PLAIN);
    expect(result.trapped! / result.runs).toBeGreaterThan(10);
    expect(result.conservationPass).toBe(true);
  });

  it('door properties survive a file round trip', () => {
    const p = room({ doorType: 'double', leaves: 2, swing: 'right', lockedFromS: 300, selfClosing: true, capacityBasis: 'measured', capacityPps: 1.1, capacitySource: 'Drill 2026-05-03' });
    const back = parsePlanFile(planFileText(p)).plan.doors[0]!;
    expect(back).toMatchObject({ doorType: 'double', leaves: 2, swing: 'right', lockedFromS: 300, selfClosing: true, capacityBasis: 'measured', capacityPps: 1.1, capacitySource: 'Drill 2026-05-03' });
  });
});
