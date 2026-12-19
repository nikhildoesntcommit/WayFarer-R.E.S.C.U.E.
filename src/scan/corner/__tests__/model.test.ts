import { describe, expect, it } from 'vitest';
import { area, cornerPlan, defaultPeople, scaleAll, selfCrossing, snapDoor, squareUp, wallLengths } from '../model';
import { runMonteCarloSync } from '../../../engine/pipeline';

const room = [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 6 }, { x: 0, y: 6 }];

describe('corner scan', () => {
  it('measures walls and area', () => {
    expect(wallLengths(room)).toEqual([8, 6, 8, 6]);
    expect(area(room)).toBe(48);
    expect(selfCrossing(room)).toBe(false);
    expect(selfCrossing([room[0]!, room[2]!, room[1]!, room[3]!])).toBe(true);
  });
  it('squares a slightly skewed rectangle to the mean of its opposite walls', () => {
    const skew = [{ x: 0, y: 0 }, { x: 8.1, y: 0.2 }, { x: 8.0, y: 6.1 }, { x: -0.1, y: 5.9 }];
    const sq = squareUp(skew);
    const L = wallLengths(sq);
    expect(L[0]).toBeCloseTo(L[2]!, 6);
    expect(L[1]).toBeCloseTo(L[3]!, 6);
    expect(L[0]).toBeGreaterThan(7.9);
    expect(L[0]).toBeLessThan(8.2);
  });
  it('leaves an L-shaped or odd room alone when a corner is far from square', () => {
    const odd = [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 5, y: 6 }, { x: 0, y: 6 }];
    expect(squareUp(odd)).toBe(odd);
  });
  it('snaps a doorway to its wall and measures its width', () => {
    const d = snapDoor(room, { a: { x: 3.1, y: 0.15 }, b: { x: 4.0, y: -0.1 } })!;
    expect(d.wall).toBe(0);
    expect(d.widthM).toBeCloseTo(0.9, 1);
    expect(d.at.y).toBe(0);
  });
  it('rescales from a tape check', () => {
    const s = scaleAll(room, [], 0.5);
    expect(wallLengths(s.corners)).toEqual([4, 3, 4, 3]);
  });
  it('builds a plan that runs: the door is a way out and the people are inside', () => {
    const plan = cornerPlan({ corners: room, doors: [{ a: { x: 3.55, y: 0 }, b: { x: 4.45, y: 0 } }], people: 30, response: 'drilled' });
    expect(plan.doors).toHaveLength(1);
    expect(plan.doors[0]!.isExit).toBe(true);
    expect(plan.clusters[0]!.people).toBe(30);
    const r = runMonteCarloSync(plan, 6, plan.masterSeed).result;
    expect(r.p95).toBeGreaterThan(5);
    expect(r.p95).toBeLessThan(200);
    expect(defaultPeople(room)).toBeGreaterThan(20);
  });
});
