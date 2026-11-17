import { describe, expect, it } from 'vitest';
import { runMonteCarloSync } from '../pipeline';
import { PLAIN, rectWalls, vvPlan } from '../vv/build';

/**
 * ENG-06. Two rooms side by side. The short way from the crowd to the exit is a 0.8 m door straight ahead; the long way
 * is a 2 m door at the far end of the partition. With routes that ignore the crowd, nearly everyone queues at the short
 * door; with congestion-aware routes, more of them take the long way as the short one jams.
 */
const plan = vvPlan({
  walls: { ...rectWalls(0, 0, 24, 16), part: [12, 0, 12, 16] },
  doors: [{ id: 'short', wall: 'part', at: [12, 4], width: 0.8 }, { id: 'long', wall: 'part', at: [12, 14], width: 2.0 }, { id: 'out', wall: 'w-right', at: [24, 4], width: 2.4 }],
  areas: [{ rect: [2, 1, 10, 7], people: 120 }],
});

describe('congestion-aware routing (ENG-06)', () => {
  const use = (r: ReturnType<typeof runMonteCarloSync>['result'], id: string) => {
    const d = r.curves!.doors.find((x) => x.id === id)!;
    return Array.from(d.flow).reduce((a, v) => a + v, 0) * r.curves!.binS;
  };
  const blind = runMonteCarloSync(plan, 4, 5, undefined, { ...PLAIN, noCongestionRouting: true }).result;
  const aware = runMonteCarloSync(plan, 4, 5, undefined, PLAIN).result;

  it('more people take the long free route when the short one jams', () => {
    const shareBlind = use(blind, 'long') / 120;
    const shareAware = use(aware, 'long') / 120;
    // measured: 0.01 without, 0.52 with; last-out 196 s and 102 s
    expect(shareAware).toBeGreaterThan(shareBlind + 0.1);
    expect(aware.p95).toBeLessThan(blind.p95);
  });

  it('no flip-flopping: each person passes the partition about once', () => {
    const passages = use(aware, 'long') + use(aware, 'short');
    expect(passages).toBeLessThan(120 * 1.08);
    expect(passages).toBeGreaterThanOrEqual(119);
    expect(aware.conservationPass).toBe(true);
  });
});
