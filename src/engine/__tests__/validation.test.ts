import { describe, expect, it } from 'vitest';
import { PRE_MOVEMENT, RESPONSE_PRESETS } from '../../constants';
import { SeededRandom } from '../../utils/seeds';
import { buildSimContext, sampleAgents, simulateRun } from '../agents';
import { absorb, addRun, finalizeTally, metaOf, newTally, plannedRuns, runMonteCarloSync, runTrial } from '../pipeline';
import { cornerTurn, doorFlow, freeWalk, fundamentalDiagram, interiorDoorFlow, PLAIN, twoRoomPlan } from './cases';
import { makeRoomPlan } from './helpers';

describe('V4 movement model: verification', () => {
  it('one person walks 40 m at their free speed (within 2%); stairs halve it (within 2%)', () => {
    const f = freeWalk();
    expect(Math.abs(f.seconds - f.expected) / f.expected).toBeLessThan(0.02);
    expect(f.seconds).toBeGreaterThan(26);
    expect(f.seconds).toBeLessThan(34); // RiMEA test 1 window for 1.33 m/s over 40 m
    const s = freeWalk(1.33, 0.5);
    expect(Math.abs(s.seconds - s.expected) / s.expected).toBeLessThan(0.02); // VV-04: within 2 %
  });

  it('a door never passes people faster than its SFPE capacity, and reaches it when a crowd is waiting', () => {
    for (const w of [1.0, 1.2, 1.8, 2.4]) {
      const d = doorFlow(w, true);
      expect(d.out).toBe(200);
      expect(d.flow).toBeLessThanOrEqual(d.sfpe * 1.01);
      expect(d.flow).toBeGreaterThan(d.sfpe * 0.95);
      expect(d.wallCrossings).toBe(0);
    }
    const narrow = doorFlow(0.8, true);
    expect(narrow.flow).toBeLessThanOrEqual(narrow.sfpe * 1.01);
    expect(narrow.flow).toBeGreaterThan(narrow.sfpe * 0.85);
  });

  it('without the limit, more people get through than the handbook allows (so the limit is what governs), but not absurdly more', () => {
    for (const w of [0.8, 1.0, 1.2, 1.8, 2.4]) {
      const d = doorFlow(w, false);
      expect(d.flow).toBeGreaterThan(d.sfpe);
      expect(d.specific).toBeLessThan(2.6);
    }
  });

  it('speed falls with density, and never exceeds the free speed', () => {
    const fd = fundamentalDiagram();
    expect(fd.length).toBeGreaterThanOrEqual(4);
    for (const p of fd) expect(p.speed).toBeLessThanOrEqual(1.34 + 0.02);
    const dense = fd[fd.length - 1]!;
    expect(dense.density).toBeGreaterThan(2.5);
    expect(dense.speed).toBeLessThan(0.5);
    // the calibration target: within 25% of the Weidmann curve between 1 and 3.5 persons/m² (measured: up to 16%)
    for (const p of fd.filter((q) => q.density >= 1 && q.density <= 3.5)) expect(Math.abs(p.speed - p.weidmann) / p.weidmann).toBeLessThan(0.25);
    for (let k = 1; k < fd.length; k++) if (fd[k]!.density >= 1) expect(fd[k]!.speed).toBeLessThan(fd[k - 1]!.speed + 0.05);
  });

  it('VV-03: at the default step and cell the answer has converged (paired over seeds, under 3 %), and a 0.2 s step breaks the model', async () => {
    const { pairedChange, runSetting } = await import('../vv/numerics');
    const ref = runSetting(0.1, 0.25, 8);
    for (const other of [runSetting(0.05, 0.25, 8), runSetting(0.1, 0.125, 8)]) {
      const m = pairedChange(other.mean, ref.mean);
      const l = pairedChange(other.last, ref.last);
      expect(Math.abs(m.rel), `mean, step ${other.dtS} cell ${other.cell}`).toBeLessThan(0.03);
      expect(Math.abs(l.rel), `last out, step ${other.dtS} cell ${other.cell}`).toBeLessThan(0.03);
    }
    // documented in VALIDATION.md section 4: the model needs a step no longer than 0.1 s
    const coarse = runSetting(0.2, 0.25, 4);
    expect(coarse.last.reduce((a, b) => a + b, 0) / 4).toBeGreaterThan(1.2 * (ref.last.slice(0, 4).reduce((a, b) => a + b, 0) / 4));
  }, 120_000);

  it('an interior door limits the flow too, and a wall with no door lets nobody through', () => {
    const d = interiorDoorFlow(0.9);
    expect(d.remaining).toBe(0);
    expect(d.flow).toBeLessThanOrEqual(d.sfpe * 1.02);
    expect(d.flow).toBeGreaterThan(d.sfpe * 0.85);
    expect(d.wallCrossings).toBe(0);
    const ctx = buildSimContext(twoRoomPlan(null, 30));
    expect(ctx.unreachableClusters.length).toBe(1);
    const res = simulateRun(ctx, sampleAgents(ctx, new SeededRandom(2), PLAIN), PLAIN);
    expect(res.evacuationTimes.length).toBe(0);
    expect(res.remaining).toBe(30);
  });

  it('20 people turn a corner in an L-shaped corridor without passing through a wall', () => {
    const c = cornerTurn();
    expect(c.out).toBe(20);
    expect(c.remaining).toBe(0);
    expect(c.wallCrossings).toBe(0);
    expect(c.lastS).toBeLessThan(40);
  });

  it('pre-movement times are cut at the 99th percentile and follow the chosen response preset', () => {
    const plan = makeRoomPlan({ w: 30, h: 30, exits: [{ side: 'bottom', width: 2 }], clusters: [{ rect: [2, 2, 28, 28], people: 2000 }] });
    const cap = (median: number, sigma: number) => median * Math.exp(sigma * PRE_MOVEMENT.tailZ);
    const typical = sampleAgents(buildSimContext(plan), new SeededRandom(1), { noGroups: true, noParamUncertainty: true });
    expect(Math.max(...typical.map((a) => a.preMovementDelay))).toBeLessThanOrEqual(cap(RESPONSE_PRESETS.typical.median, RESPONSE_PRESETS.typical.sigma) + 1e-6);
    const med = (a: typeof typical) => a.map((x) => x.preMovementDelay).sort((x, y) => x - y)[a.length >> 1]!;
    const drilled = sampleAgents(buildSimContext({ ...plan, response: 'drilled' }), new SeededRandom(1), { noGroups: true, noParamUncertainty: true });
    const slow = sampleAgents(buildSimContext({ ...plan, response: 'slow' }), new SeededRandom(1), { noGroups: true, noParamUncertainty: true });
    expect(med(drilled)).toBeLessThan(med(typical));
    expect(med(slow)).toBeGreaterThan(med(typical));
    expect(Math.abs(med(typical) - RESPONSE_PRESETS.typical.median)).toBeLessThan(4);
  });

  it('parameter uncertainty widens the spread of results but leaves the typical value alone', () => {
    const plan = makeRoomPlan({ w: 14, h: 10, exits: [{ side: 'bottom', width: 1.0 }], clusters: [{ rect: [2, 2, 12, 8], people: 120 }] });
    const fixed = runMonteCarloSync(plan, 60, 11, undefined, { noParamUncertainty: true }).result;
    const varied = runMonteCarloSync(plan, 60, 11).result;
    expect(varied.stdDev).toBeGreaterThan(fixed.stdDev * 1.3);
    expect(Math.abs(varied.p50 - fixed.p50) / fixed.p50).toBeLessThan(0.12);
    expect(varied.ci95P50Upper).toBeGreaterThan(varied.ci95P50Lower); // the interval is never a single number
    expect(varied.p05!).toBeLessThan(varied.p95);
  });

  it('trials shared out over threads give the same result as one thread', () => {
    const plan = makeRoomPlan({ w: 12, h: 8, exits: [{ side: 'bottom', width: 1 }, { side: 'top', width: 1 }], clusters: [{ rect: [2, 2, 10, 6], people: 40 }] });
    const ctx = buildSimContext(plan);
    const meta = metaOf(ctx);
    const single = runMonteCarloSync(ctx, 12, 5).result;
    const parts = [0, 1, 2].map((k) => {
      const t = newTally(meta);
      for (let r = k; r < 12; r += 3) addRun(t, meta, r, runTrial(ctx, 5, r));
      return t;
    });
    absorb(parts[2]!, parts[0]!);
    absorb(parts[2]!, parts[1]!);
    const merged = finalizeTally(parts[2]!, meta, 5);
    expect(Array.from(merged.exitTimes)).toEqual(Array.from(single.exitTimes));
    expect(merged.p95).toBe(single.p95);
    expect(merged.ci95P95Upper).toBe(single.ci95P95Upper);
    expect(merged.exitLoads).toEqual(single.exitLoads);
    expect(merged.peakDensity).toBeCloseTo(single.peakDensity!, 5);
  });

  it('the number of trials depends only on the size of the crowd', () => {
    const p = (people: number) => plannedRuns({ clusters: [{ id: 'a', label: 'a', polygonWorld: [], people, groupMix: { adult: 1, child: 0, elderly: 0, wheelchair: 0 } }] });
    expect(p(50)).toBe(200);
    expect(p(1200)).toBe(200);
    expect(p(3000)).toBe(80);
    expect(p(100000)).toBe(40);
  });
});
