import { describe, expect, it } from 'vitest';
import { analyseBuilding } from '../../analysis/analyse';
import { buildSimContext } from '../context';
import { runMonteCarloSync } from '../pipeline';
import { rectWalls, vvPlan } from '../vv/build';

const mix = { adult: 0.8, wheelchair: 0.2 };

describe('wheelchairs and narrow doors (ENG-07)', () => {
  it('a 0.7 m only exit: wheelchair users cannot pass, everyone else gets out, and a finding says so', () => {
    const plan = vvPlan({ walls: rectWalls(0, 0, 10, 8), doors: [{ id: 'out', wall: 'w-right', at: [10, 4], width: 0.7 }], areas: [{ rect: [1, 1, 8, 7], people: 30, mix }] });
    const { result, ctx } = runMonteCarloSync(plan, 4, 3, undefined, { noGroups: true });
    const chairs = result.byKind!.find((k) => k.kind === 'wheelchair')!;
    expect(chairs.people).toBeGreaterThan(0);
    expect(chairs.out).toBe(0);
    expect(result.wheelchairBlocked! / result.runs).toBeCloseTo(chairs.people, 6);
    expect(result.byKind!.find((k) => k.kind === 'adult')!.out).toBeCloseTo(result.byKind!.find((k) => k.kind === 'adult')!.people, 6);
    expect(result.conservationPass).toBe(true);
    const f = analyseBuilding(plan, result, { ctx }).findings.find((x) => x.id === 'wheelchair_blocked')!;
    expect(f.severity).toBe('critical');
    expect(f.message).toMatch(/wheelchair users? per trial cannot get out/);
    expect(f.action).toMatchObject({ kind: 'widen_exit', doorId: 'out' });
  });

  it('with a wide exit as well, wheelchair users all use it and all get out', () => {
    const plan = vvPlan({
      walls: rectWalls(0, 0, 16, 8),
      doors: [{ id: 'narrow', wall: 'w-right', at: [16, 4], width: 0.7 }, { id: 'wide', wall: 'w-left', at: [0, 4], width: 1.2 }],
      areas: [{ rect: [10, 1, 15, 7], people: 30, mix }], // nearer the narrow exit
    });
    const { result } = runMonteCarloSync(plan, 4, 3, undefined, { noGroups: true });
    const chairs = result.byKind!.find((k) => k.kind === 'wheelchair')!;
    expect(chairs.out).toBeCloseTo(chairs.people, 6);
    expect(result.wheelchairBlocked).toBe(0);
    const viaWide = result.curves!.series.find((s) => s.id === 'exit:wide')!.mean.at(-1)!;
    expect(viaWide).toBeGreaterThanOrEqual(chairs.people - 1e-6);
  });

  it('a narrow inner door on the short way: wheelchair users take the long way round through a wide one', () => {
    // two rooms side by side with a corridor behind; the short way is a 0.7 m door straight into the exit room
    const plan = vvPlan({
      walls: { ...rectWalls(0, 0, 20, 12), part: [10, 0, 10, 8], corr: [0, 8, 8, 8], corr2: [12, 8, 20, 8] },
      doors: [{ id: 'short', wall: 'part', at: [10, 4], width: 0.7 }, { id: 'out', wall: 'w-right', at: [20, 4], width: 1.2 }],
      areas: [{ rect: [1, 1, 8, 7], people: 20, mix }],
    });
    const ctx = buildSimContext(plan);
    expect(ctx.narrowForChair).not.toBeNull();
    expect(ctx.clusters[0]!.chairReachable).toBe(true);
    const { result } = runMonteCarloSync(ctx, 4, 3, undefined, { noGroups: true });
    const chairs = result.byKind!.find((k) => k.kind === 'wheelchair')!;
    expect(chairs.out).toBeCloseTo(chairs.people, 6);
    const adults = result.byKind!.find((k) => k.kind === 'adult')!;
    expect(chairs.meanTime).toBeGreaterThan(adults.meanTime); // the long way, and slower
  });

  it('nobody in a wheelchair: no separate fields are built', () => {
    const plan = vvPlan({ walls: rectWalls(0, 0, 10, 8), doors: [{ id: 'out', wall: 'w-right', at: [10, 4], width: 0.7 }], areas: [{ rect: [1, 1, 8, 7], people: 30 }] });
    const ctx = buildSimContext(plan);
    expect(ctx.narrowForChair).toBeNull();
    expect(ctx.hazards.epochs[0]!.Tchair).toBeUndefined();
  });
});
