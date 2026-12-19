import { describe, expect, it } from 'vitest';
import { UNCERTAINTY } from '../../constants';
import { checkpoints, convergenceOf, runConvergedSync, runMonteCarloSync } from '../../engine/pipeline';
import { rectWalls, vvPlan } from '../../engine/vv/build';
import { normalCdf } from '../../engine/vv/cases';
import { LHS_BATCH, normalQuantile, trialParams, trialScores } from '../lhs';
import { buildManifest, constantsHash, isCurrent, planHash, stableJson, textHash } from '../manifest';
import * as allConstants from '../../constants';
import { pairedComparison } from '../paired';
import { sensitivity, sobolIndices } from '../sensitivity';
import { column, trialTable, type TrialTable } from '../table';
import { tailAnalysis } from '../tail';

const room = (people: number, door = 1.0, w = 12, h = 10) =>
  vvPlan({ walls: rectWalls(0, 0, w, h), doors: [{ id: 'exit-A', wall: 'w-right', at: [w, h / 2], width: door }], areas: [{ rect: [1, 1, w - 3, h - 1], people }] });

describe('Latin-hypercube sampling of the uncertain inputs (UQ-02)', () => {
  it('the inverse normal is accurate', () => {
    for (const p of [0.001, 0.01, 0.025, 0.2, 0.5, 0.8, 0.975, 0.999]) expect(normalCdf(normalQuantile(p))).toBeCloseTo(p, 6);
    expect(normalQuantile(0.975)).toBeCloseTo(1.959964, 5);
  });

  it('in every batch each input uses each of its equally likely slices exactly once', () => {
    for (const seed of [1, 42, 9001]) for (const batch of [0, 1, 7]) for (let p = 0; p < 4; p++) {
      const slices = new Set<number>();
      for (let k = 0; k < LHS_BATCH; k++) slices.add(Math.floor(normalCdf(trialScores(seed, batch * LHS_BATCH + k)[p]!) * LHS_BATCH));
      expect(slices.size).toBe(LHS_BATCH);
    }
  });

  it('is the same on every call, differs between trials and seeds, and stays inside the stated limits', () => {
    expect(trialParams(42, 17)).toEqual(trialParams(42, 17));
    expect(trialParams(42, 17)).not.toEqual(trialParams(42, 18));
    expect(trialParams(42, 17)).not.toEqual(trialParams(43, 17));
    for (let k = 0; k < 400; k++) for (const [name, v] of Object.entries(trialParams(5, k))) {
      const reaction = name === 'preMovement';
      expect(v).toBeGreaterThanOrEqual(reaction ? UNCERTAINTY.preMovementLo : UNCERTAINTY.clampLo);
      expect(v).toBeLessThanOrEqual(reaction ? UNCERTAINTY.preMovementHi : UNCERTAINTY.clampHi);
    }
    // the inputs are not tied to one another (the shuffles are independent): correlation over 400 trials is small
    const a = Array.from({ length: 400 }, (_, k) => trialScores(5, k)[0]!);
    const b = Array.from({ length: 400 }, (_, k) => trialScores(5, k)[1]!);
    const corr = a.reduce((s, v, k) => s + v * b[k]!, 0) / 400;
    expect(Math.abs(corr)).toBeLessThan(0.12);
  });

  it('pins the answer down with fewer trials than independent draws do (measured, not assumed)', () => {
    // the mean time the last person leaves, estimated from 40 trials, over 24 different seeds: how much does the estimate wander?
    const plan = room(30);
    const spread = (independent: boolean): number => {
      const est: number[] = [];
      for (let seed = 1; seed <= 24; seed++) est.push(runMonteCarloSync(plan, 40, seed * 7919, undefined, { independentParams: independent, noDensity: true }).result.mean);
      const m = est.reduce((s, v) => s + v, 0) / est.length;
      return est.reduce((s, v) => s + (v - m) * (v - m), 0) / (est.length - 1);
    };
    const lhs = spread(false);
    const iid = spread(true);
    // variance of the estimate at equal trial counts; 0.7 would be "the same precision from 30 % fewer trials"
    expect(lhs / iid).toBeLessThan(0.7);
  });
});

describe('convergence control (UQ-01)', () => {
  it('checkpoints are 40, 60, 80 ... up to the maximum', () => {
    expect(checkpoints(200)).toEqual([40, 60, 80, 100, 120, 140, 160, 180, 200]);
    expect(checkpoints(40)).toEqual([40]);
    expect(checkpoints(100)).toEqual([40, 60, 80, 100]);
  });

  it('a settled sample converges, a scattered one does not, and the verdict depends only on the numbers', () => {
    const tight = Array.from({ length: 60 }, (_, k) => 100 + (k % 7) * 0.3);
    const loose = Array.from({ length: 60 }, (_, k) => 100 + ((k * 37) % 60) * 2);
    expect(convergenceOf(tight, 1, 200).converged).toBe(true);
    expect(convergenceOf(loose, 1, 200).converged).toBe(false);
    expect(convergenceOf(loose, 1, 200)).toEqual(convergenceOf(loose, 1, 200));
  });

  it('a run stops at the first checkpoint where the 95th percentile has settled and says so', () => {
    // a crowd whose time is set by the door: little spread, so it settles early
    const big = runConvergedSync(room(150, 1.0), 200, 11, { noDensity: true }).result;
    expect(big.convergence!.converged).toBe(true);
    expect(big.runs).toBeLessThan(200);
    expect(checkpoints(200)).toContain(big.runs);
    expect(big.convergence!.halfWidthRel).toBeLessThanOrEqual(0.03);
    expect(big.convergence!.trials).toBe(big.runs);
    // the same run again stops at the same place with the same answer
    const again = runConvergedSync(room(150, 1.0), 200, 11, { noDensity: true }).result;
    expect(again.runs).toBe(big.runs);
    expect(again.p95).toBe(big.p95);
    // a few people whose time is set by when they happen to react: wide spread, and a small maximum is not enough
    const few = runConvergedSync(room(6, 1.0), 40, 11, { noDensity: true }).result;
    expect(few.runs).toBe(40);
    expect(few.convergence!.converged).toBe(false);
    expect(few.convergence!.halfWidthRel).toBeGreaterThan(0.03);
  });
});

describe('sensitivity and the two kinds of uncertainty (UQ-03, UQ-04)', () => {
  const synthetic = (): TrialTable => {
    const columns = ['trial', 'lastOut', 'preMovement', 'speed', 'doorFlow', 'timeGap'];
    const rows = 200;
    const data = new Float32Array(rows * columns.length);
    for (let r = 0; r < rows; r++) {
      const p = trialParams(3, r);
      const noise = ((r * 7919) % 13) - 6; // a fixed, zero-mean scatter
      data.set([r, 100 + 80 * (p.preMovement - 1) - 30 * (p.speed - 1) + 0 * p.doorFlow + noise, p.preMovement, p.speed, p.doorFlow, p.timeGap], r * columns.length);
    }
    return { columns, data, rows };
  };

  it('recovers which input matters, by how much, and in which direction', () => {
    const s = sensitivity(synthetic())!;
    expect(s.bars[0]!.input).toBe('preMovement');
    expect(s.bars[0]!.high).toBeGreaterThan(s.bars[0]!.low); // slower reactions, later out
    const speed = s.bars.find((b) => b.input === 'speed')!;
    expect(speed.high).toBeLessThan(speed.low); // faster walkers, earlier out
    expect(s.bars[0]!.share).toBeGreaterThan(0.8);
    expect(s.bars.find((b) => b.input === 'doorFlow')!.share).toBeLessThan(0.02);
    // the mean of a lognormal multiplier of sigma 0.4 is exp(0.08) = 1.083, so the centre is 100 + 80 x 0.083 = 106.7
    expect(s.centre).toBeGreaterThan(103);
    expect(s.centre).toBeLessThan(110);
    // knowledge band from the inputs (wide here), variability band from the scatter (plus or minus 6)
    expect(s.knowledge.high - s.knowledge.low).toBeGreaterThan(40);
    expect(s.variability.high).toBeLessThan(7.5);
    expect(s.variability.low).toBeGreaterThan(-7.5);
    expect(s.explained).toBeGreaterThan(0.85);
  });

  it('on real runs: reaction time governs a small room, the door a packed one', () => {
    const small = sensitivity(trialTable(runMonteCarloSync(room(12), 80, 5, undefined, { noDensity: true }).result)!)!;
    expect(small.bars[0]!.input).toBe('preMovement');
    const packed = sensitivity(trialTable(runMonteCarloSync(room(220, 0.9), 60, 5, undefined, { noDensity: true }).result)!)!;
    expect(packed.bars[0]!.input).toBe('doorFlow');
    expect(packed.bars[0]!.high).toBeLessThan(packed.bars[0]!.low); // a door that passes more people empties the room sooner
  });

  it('Sobol indices match the analytic values of the Ishigami function', () => {
    const f = (u: number[]) => { const x = u.map((v) => -Math.PI + 2 * Math.PI * v); return Math.sin(x[0]!) + 7 * Math.sin(x[1]!) ** 2 + 0.1 * x[2]! ** 4 * Math.sin(x[0]!); };
    const s = sobolIndices(f, 3, 20000, 12345);
    expect(s.first[0]!).toBeCloseTo(0.3139, 1);
    expect(s.first[1]!).toBeCloseTo(0.4424, 1);
    expect(Math.abs(s.first[2]!)).toBeLessThan(0.03);
    expect(s.total[0]!).toBeCloseTo(0.5576, 1);
    expect(s.total[1]!).toBeCloseTo(0.4424, 1);
    expect(s.total[2]!).toBeCloseTo(0.2437, 1);
    expect(s.evaluations).toBe(20000 * 5);
  });
});

describe('paired comparison (UQ-06)', () => {
  it('a wider door is quicker in nearly every paired trial, and the difference has an interval', () => {
    // enough people that the door, not the slowest person to react, decides when the room is empty
    const a = runMonteCarloSync(room(300, 0.9), 40, 21, undefined, { noDensity: true }).result;
    const b = runMonteCarloSync(room(300, 1.4), 40, 21, undefined, { noDensity: true }).result;
    const c = pairedComparison(column(trialTable(a)!, 'lastOut'), column(trialTable(b)!, 'lastOut'), 21)!;
    expect(c.pairs).toBe(40);
    expect(c.probabilityBQuicker).toBeGreaterThan(0.95);
    expect(c.meanDifference).toBeLessThan(-20);
    expect(c.ciUpper).toBeLessThan(0);
    expect(c.ciLower).toBeLessThan(c.meanDifference);
    expect(c.p95Difference).toBeLessThan(0);
    // pairing is what makes it sharp: the interval on the difference is far narrower than the spread of either scenario
    expect(c.ciUpper - c.ciLower).toBeLessThan(0.5 * (a.ci95P95Upper - a.ci95P95Lower + b.ci95P95Upper - b.ci95P95Lower));
  });

  it('a change that does nothing shows as no difference', () => {
    const a = runMonteCarloSync(room(40), 40, 21, undefined, { noDensity: true }).result;
    const c = pairedComparison(column(trialTable(a)!, 'lastOut'), column(trialTable(a)!, 'lastOut'), 21)!;
    expect(c.meanDifference).toBe(0);
    expect(c.same).toBe(40);
    expect(c.probabilityBQuicker).toBe(0);
  });
});

describe('what the worst trials have in common (UQ-08)', () => {
  it('in a small room the worst trials are the ones where people were slow to react', () => {
    const t = trialTable(runMonteCarloSync(room(12), 100, 5, undefined, { noDensity: true }).result)!;
    const tail = tailAnalysis(t)!;
    expect(tail.trials.length).toBe(5);
    expect(tail.worstMeanS).toBeGreaterThan(tail.allMeanS);
    const pre = tail.facts.find((f) => f.what === 'input' && f.key === 'preMovement')!;
    expect(pre).toBeDefined();
    expect(pre.effect).toBeGreaterThan(0.8);
    expect(pre.worst).toBeGreaterThan(pre.all);
  });

  it('needs enough trials to say anything', () => {
    expect(tailAnalysis(trialTable(runMonteCarloSync(room(12), 10, 5, undefined, { noDensity: true }).result)!)).toBeNull();
  });
});

describe('reproducibility manifest (UQ-07)', () => {
  it('the constants fingerprint covers the model, not the app name, version or wording', () => {
    const { APP, ...model } = allConstants;
    expect(constantsHash()).toBe(textHash(stableJson(model)));
    expect(constantsHash()).not.toBe(textHash(stableJson({ ...model, APP })));
  });

  it('the plan fingerprint ignores the name and the dates and notices anything the simulation reads', () => {
    const plan = room(40);
    const h = planHash(plan);
    expect(planHash({ ...plan, name: 'renamed', updatedAt: 99, createdAt: 1, id: 'x' })).toBe(h);
    expect(planHash({ ...plan, alarmTimeSeconds: 30 })).not.toBe(h);
    expect(planHash({ ...plan, doors: plan.doors.map((d) => ({ ...d, widthM: d.widthM + 0.1 })) })).not.toBe(h);
    expect(planHash({ ...plan, clusters: plan.clusters.map((c) => ({ ...c, people: c.people + 1 })) })).not.toBe(h);
    expect(planHash({ ...plan, response: 'slow' })).not.toBe(h);
  });

  it('a result can be made again from its manifest, and a changed plan makes it out of date', () => {
    const plan = room(40);
    const first = runConvergedSync(plan, 80, 77, { noDensity: true }).result;
    const m = buildManifest(plan, first, 77, new Date(0));
    expect(m.trials).toBe(first.runs);
    expect(m.maxTrials).toBe(80);
    const again = runMonteCarloSync(plan, m.trials, m.seed, undefined, { noDensity: true }).result;
    expect(Array.from(again.exitTimes)).toEqual(Array.from(first.exitTimes));
    expect(again.p95).toBe(first.p95);
    expect(isCurrent(m, plan)).toBe(true);
    expect(isCurrent(m, { ...plan, alarmTimeSeconds: 10 })).toBe(false);
    expect(isCurrent(undefined, plan)).toBe(false);
  });
});

describe('the uncertainty view (UQ-03, UQ-04, UQ-08 on screen)', () => {
  it('every fact about the worst trials reads as a sentence with no internal identifier in it', async () => {
    const { tailSentence } = await import('../../results/UncertaintyPanel');
    const facts = [
      { what: 'input', key: 'preMovement', label: 'x', worst: 1.3, all: 1, effect: 2 },
      { what: 'input', key: 'speed', label: 'x', worst: 0.9, all: 1, effect: -1 },
      { what: 'input', key: 'doorFlow', label: 'x', worst: 0.9, all: 1, effect: -1 },
      { what: 'input', key: 'timeGap', label: 'x', worst: 1.1, all: 1, effect: 1 },
      { what: 'exit-load', key: 'exit-7f3a', label: 'Exit A', worst: 40, all: 30, effect: 1 },
      { what: 'exit-wait', key: 'exit-7f3a', label: 'Exit A', worst: 40, all: 30, effect: 1 },
      { what: 'last-kind', key: 'wheelchair', label: 'wheelchair', worst: 0.6, all: 0.2, effect: 3 },
      { what: 'last-area', key: 'cluster-19', label: 'Hall seating', worst: 0.6, all: 0.2, effect: 3 },
    ] as const;
    for (const f of facts) {
      const s = tailSentence(f);
      expect(s).toMatch(/^[A-Z].*\.$/);
      expect(s).not.toMatch(/exit-|cluster-|area-|preMovement|doorFlow|timeGap/);
    }
  });
});
