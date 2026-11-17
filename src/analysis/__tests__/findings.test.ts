import { describe, expect, it } from 'vitest';
import { buildDemoPlan } from '../../demo/demoPlan';
import { runMonteCarloSync } from '../../engine/pipeline';
import { rectWalls, vvPlan } from '../../engine/vv/build';
import { analyseBuilding } from '../analyse';
import { ANALYSIS } from '../../constants';
import { plantedBuildings } from './buildings';

/** Internal identifiers look like `door-x7f3a2`, `exit-new-...`, `area-3`, `wall-left`. None may reach a sentence. */
const ID_PATTERN = /\b(?:door|exit|wall|area|zone|obstacle|cluster)-[a-z0-9]+(?:-[a-z0-9]+)*\b/i;

describe('findings graded by consequence (ANL-04)', () => {
  const runs = plantedBuildings().map((b) => {
    const { result, ctx, trace } = runMonteCarloSync(b.plan, 4, 7);
    return { b, result, a: analyseBuilding(b.plan, result, { ctx, trace }) };
  });

  it('the planted bottleneck is the top queue finding, named as a person would name it', () => {
    let reported = 0;
    for (const { b, a } of runs) {
      const q = a.findings.find((f) => f.category === 'bottleneck' && f.id.startsWith('bottleneck_'));
      const top = a.bottlenecks[0]!;
      // a queue is reported exactly when it costs enough to matter (ANALYSIS thresholds)
      const material = top.share >= ANALYSIS.bottleneckMinShare && top.meanSecondsPerPerson >= ANALYSIS.bottleneckMinMeanS;
      expect(!!q, `${b.id}: top queue costs ${top.meanSecondsPerPerson.toFixed(1)} s a head`).toBe(material);
      if (!q) continue;
      reported++;
      if (typeof b.at === 'string') expect(q.id, b.id).toBe(`bottleneck_${b.at}`);
      expect(q.message, b.id).not.toMatch(ID_PATTERN);
    }
    expect(reported).toBeGreaterThanOrEqual(5);
  });

  it('V4 false positives are gone: no single-exit "critical", no "critical" for an ordinary queue', () => {
    for (const { b, a, result } of runs) {
      if (result.casualties > 0 || (result.trapped ?? result.remaining) > 0) continue;
      expect(a.findings.filter((f) => f.severity === 'critical').map((f) => f.id), b.id).toEqual([]);
    }
  });

  it('every queue, resilience and crowd finding states the people affected and the time it costs', () => {
    for (const { b, a } of runs) {
      for (const f of a.findings) {
        if (f.id === 'not_converged') continue;
        expect(f.message, `${b.id}/${f.id}`).toMatch(/\d[\d,.]* (people|person)/);
        if (f.id.startsWith('bottleneck_') || f.id.startsWith('resilience_')) expect(f.message, `${b.id}/${f.id}`).toMatch(/\d+(\.\d)? (s|min)\b/);
      }
    }
  });

  it('no generated sentence carries an internal identifier', () => {
    for (const { b, a } of runs) {
      for (const f of a.findings) {
        expect(`${f.message} ${f.recommendation}`, `${b.id}/${f.id}`).not.toMatch(ID_PATTERN);
      }
    }
  });
});

describe('single failures (ANL-06)', () => {
  it('two equal exits: each loss doubles the doors-only time; the table has a row per exit', () => {
    const plan = vvPlan({
      walls: rectWalls(0, 0, 20, 10),
      doors: [{ id: 'a', wall: 'w-left', at: [0, 5], width: 1.0 }, { id: 'b', wall: 'w-right', at: [20, 5], width: 1.0 }],
      areas: [{ rect: [2, 2, 18, 8], people: 120 }],
    });
    const { result, ctx } = runMonteCarloSync(plan, 4, 7);
    const a = analyseBuilding(plan, result, { ctx });
    expect(a.singleFailures.map((f) => f.doorId).sort()).toEqual(['a', 'b']);
    for (const f of a.singleFailures) {
      expect(f.ratio).toBeCloseTo(2, 1);
      expect(f.cutOff).toBe(0);
      expect(f.estimatedP95S).toBeGreaterThan(result.p95);
    }
    expect(a.indicators.find((i) => i.id === 'resilience')!.state).toBe('attention');
  });
});

describe('equity (ANL-07)', () => {
  it('wheelchair users who are last out are named, with the gap and the reason', () => {
    const plan = vvPlan({
      // a long corridor, so walking speed rather than the reaction-time tail decides who is last
      walls: rectWalls(0, 0, 150, 6),
      doors: [{ id: 'out', wall: 'w-right', at: [150, 3], width: 2.0 }],
      areas: [{ rect: [1, 1, 8, 5], people: 40, mix: { adult: 0.85, wheelchair: 0.15 } }],
      response: 'drilled',
    });
    // companions share the slowest member's pace, so groups are off here to isolate walking speed
    const { result, ctx } = runMonteCarloSync(plan, 6, 11, undefined, { noGroups: true });
    const a = analyseBuilding(plan, result, { ctx });
    const wc = a.equityByKind.find((r) => r.who === 'Wheelchair users')!;
    expect(wc).toBeDefined();
    expect(wc.people).toBeGreaterThan(0);
    expect(wc.gapS).toBeGreaterThan(0);
    expect(wc.reason).toBe('walks more slowly');
    expect(a.equityByArea.length).toBe(1);
  });
});

describe('graded status (ANL-08)', () => {
  it('six indicators, each with its basis, and no single-word verdict', () => {
    const plan = buildDemoPlan();
    const { result, ctx } = runMonteCarloSync(plan, 4, 5);
    const a = analyseBuilding(plan, result, { ctx });
    expect(a.indicators.map((i) => i.id)).toEqual(['everyone-out', 'time', 'fire-margin', 'resilience', 'crowd-danger', 'confidence']);
    for (const i of a.indicators) {
      expect(i.basis.length, i.id).toBeGreaterThan(20);
      expect(i.headline, i.id).not.toMatch(/^(PASS|CRITICAL|SAFE)/);
    }
    expect('status' in a).toBe(false);
  });
});

describe('target time (RES-09)', () => {
  it('the time indicator is graded against the target, with the margin and its interval', () => {
    const plan = vvPlan({ walls: rectWalls(0, 0, 12, 8), doors: [{ id: 'out', wall: 'w-right', at: [12, 4], width: 1.0 }], areas: [{ rect: [1, 1, 9, 7], people: 60 }] });
    const { result, ctx } = runMonteCarloSync(plan, 6, 4);
    const none = analyseBuilding(plan, result, { ctx }).indicators.find((i) => i.id === 'time')!;
    expect(none.state).toBe('not-assessed');
    const generous = analyseBuilding({ ...plan, targetTimeS: result.p95 * 3, targetSource: 'Guide X, 2.1' }, result, { ctx }).indicators.find((i) => i.id === 'time')!;
    expect(generous.state).toBe('ok');
    expect(generous.headline).toMatch(/inside the/);
    expect(generous.basis).toContain('Guide X, 2.1');
    const tight = analyseBuilding({ ...plan, targetTimeS: result.p95 / 2 }, result, { ctx });
    expect(tight.indicators.find((i) => i.id === 'time')!.state).toBe('serious');
    expect(tight.findings.find((f) => f.id === 'over_target')!.message).toMatch(/longer than the target/);
  });
});
