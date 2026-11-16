import { describe, expect, it } from 'vitest';
import { buildSimContext } from '../../engine/agents';
import { doorCapacity } from '../../engine/doors';
import { runMonteCarloSync } from '../../engine/pipeline';
import { rectWalls, vvPlan } from '../../engine/vv/build';
import { findBottlenecks, peopleInQueue } from '../bottlenecks';
import { analyseCapacity } from '../network';
import { buildSpaceGraph } from '../spaces';
import { plantedBuildings } from './buildings';

describe('rooms and openings (ANL-03)', () => {
  it('finds the rooms, their people and which rooms each door joins', () => {
    const b = plantedBuildings().find((x) => x.id === 'second-of-three')!;
    const g = buildSpaceGraph(buildSimContext(b.plan));
    const rooms = g.spaces.filter((s) => s.areaM2 > 5);
    expect(rooms.length).toBe(3);
    expect(rooms.map((s) => Math.round(s.people)).sort((x, y) => y - x)).toEqual([110, 0, 0]);
    expect(rooms.find((s) => s.people > 0)!.label).toBe('Back room');
    expect(g.openings.length).toBe(3);
    const out = g.openings.find((o) => o.doorId === 'out')!;
    expect(out.isExit).toBe(true);
    expect(out.b).toBe(-1);
    const d1 = g.openings.find((o) => o.doorId === 'd1')!;
    const d2 = g.openings.find((o) => o.doorId === 'd2')!;
    expect(d1.b).toBeGreaterThanOrEqual(0);
    expect(new Set([d1.a, d1.b, d2.a, d2.b, out.a]).size).toBe(3);
    // d1 and d2 share the middle room; d2 and the exit share the last one
    expect([d2.a, d2.b]).toContain(out.a);
    expect([d1.a, d1.b].some((s) => [d2.a, d2.b].includes(s))).toBe(true);
  });
});

describe('capacity network and its minimum cut (ANL-03)', () => {
  it('two rooms in series: the interior door, not the exit, limits the building (hand calculation)', () => {
    const plan = vvPlan({
      walls: { ...rectWalls(0, 0, 20, 8), part: [10, 0, 10, 8] },
      doors: [{ id: 'mid', wall: 'part', at: [10, 4], width: 0.9 }, { id: 'out', wall: 'w-right', at: [20, 4], width: 2.4 }],
      areas: [{ rect: [1, 1, 8, 7], people: 100 }, { rect: [12, 1, 18, 7], people: 20 }],
    });
    const c = analyseCapacity(buildSpaceGraph(buildSimContext(plan)));
    // 100 people through the 0.9 m door at its capacity; the 2.4 m exit could pass all 120 far sooner
    expect(c.drainTimeS).toBeCloseTo(100 / doorCapacity(0.9), 1);
    expect(c.limiting.map((l) => l.doorId)).toEqual(['mid']);
    expect(Math.round(c.peopleBehind)).toBe(100);
    expect(c.peakDischarge).toBeCloseTo(doorCapacity(2.4), 6); // at its busiest the exit takes the far room's people as well as what the door delivers
    expect(c.cutOff).toBe(0);
  });

  it('with most people in the far room the exit limits instead', () => {
    const plan = vvPlan({
      walls: { ...rectWalls(0, 0, 20, 8), part: [10, 0, 10, 8] },
      doors: [{ id: 'mid', wall: 'part', at: [10, 4], width: 0.9 }, { id: 'out', wall: 'w-right', at: [20, 4], width: 1.0 }],
      areas: [{ rect: [1, 1, 8, 7], people: 20 }, { rect: [12, 1, 18, 7], people: 200 }],
    });
    const c = analyseCapacity(buildSpaceGraph(buildSimContext(plan)));
    expect(c.drainTimeS).toBeCloseTo(220 / doorCapacity(1.0), 1);
    expect(c.limiting.map((l) => l.doorId)).toEqual(['out']);
    expect(Math.round(c.peopleBehind)).toBe(220);
  });

  it('two exits in parallel share the load; closing one doubles the time; closing both cuts people off', () => {
    const plan = vvPlan({
      walls: rectWalls(0, 0, 20, 10),
      doors: [{ id: 'a', wall: 'w-left', at: [0, 5], width: 1.0 }, { id: 'b', wall: 'w-right', at: [20, 5], width: 1.0 }],
      areas: [{ rect: [2, 2, 18, 8], people: 182 }],
    });
    const g = buildSpaceGraph(buildSimContext(plan));
    const both = analyseCapacity(g);
    expect(both.drainTimeS).toBeCloseTo(182 / (2 * doorCapacity(1.0)), 1);
    expect(both.limiting.map((l) => l.doorId).sort()).toEqual(['a', 'b']);
    const one = analyseCapacity(g, new Set(['a']));
    expect(one.drainTimeS).toBeCloseTo(2 * both.drainTimeS, 1);
    const none = analyseCapacity(g, new Set(['a', 'b']));
    expect(none.drainTimeS).toBe(Infinity);
    expect(Math.round(none.cutOff)).toBe(182);
  });

  it('the minimum cut names the planted door in every test building that has one', () => {
    for (const b of plantedBuildings()) {
      if (typeof b.at !== 'string') continue;
      const c = analyseCapacity(buildSpaceGraph(buildSimContext(b.plan)));
      if (b.id === 'near-narrow-exit') continue; // one room, two exits: both are in the cut; the queue analysis is what tells them apart
      expect(c.limiting.map((l) => l.doorId), b.id).toContain(b.at);
    }
  });
});

describe('where the time goes (ANL-02)', () => {
  it('ranks the planted bottleneck first in six test buildings', () => {
    for (const b of plantedBuildings()) {
      const { result, ctx, trace } = runMonteCarloSync(b.plan, 4, 7);
      const graph = buildSpaceGraph(ctx);
      const found = findBottlenecks(result.maps!, ctx.grid, graph);
      expect(found.length, `${b.id}: something is reported`).toBeGreaterThan(0);
      const top = found[0]!;
      if (typeof b.at === 'string') expect(top.doorId, `${b.id}: top bottleneck (${top.at.x.toFixed(1)}, ${top.at.y.toFixed(1)}) share ${top.share.toFixed(2)}`).toBe(b.at);
      else {
        expect(top.doorId, `${b.id}: not at a door`).toBeUndefined();
        expect(Math.hypot(top.at.x - b.at[0], top.at.y - b.at[1]), `${b.id}: head at (${top.at.x.toFixed(1)}, ${top.at.y.toFixed(1)})`).toBeLessThan(1.5);
      }
      expect(top.share).toBeGreaterThan(0.4);
      // and it can say how many people stood in that queue in the trial that was recorded
      expect(peopleInQueue(top, ctx.grid, trace!)).toBeGreaterThan(20);
    }
  });

  it('reports nothing where nobody is held up', () => {
    const plan = vvPlan({ walls: rectWalls(0, 0, 30, 6), doors: [{ id: 'out', wall: 'w-right', at: [30, 3], width: 4 }], areas: [{ rect: [1, 1, 20, 5], people: 12 }] });
    const { result, ctx } = runMonteCarloSync(plan, 4, 7);
    const found = findBottlenecks(result.maps!, ctx.grid, null);
    const lost = found.reduce((s, b) => s + b.personSecondsLost, 0);
    expect(lost / 12).toBeLessThan(3); // under 3 s a head, whatever patches exist
  });
});
