import { describe, expect, it } from 'vitest';
import { analyseBuilding } from '../../analysis/analyse';
import { makeRoomPlan } from '../../engine/__tests__/helpers';
import { runMonteCarloSync } from '../../engine/pipeline';
import { buildReport, reportJSON } from '../generator';
import { verifyReport } from '../integrity';

const plan = makeRoomPlan({ w: 10, h: 8, exits: [{ side: 'bottom', width: 1 }], clusters: [{ rect: [1, 1, 9, 7], people: 20 }] });
const { result, ctx } = runMonteCarloSync(plan, 4, plan.masterSeed);
const analysis = analyseBuilding(plan, result, { ctx });
const model = buildReport({ plan, scenario: null, result, findings: analysis.findings, seed: plan.masterSeed, analysis });
const text = reportJSON({ plan, scenario: null, result, findings: analysis.findings, model });

describe('report integrity (REP-04)', () => {
  it('an untouched report verifies, and says whether the plan in the library is unchanged', () => {
    const v = verifyReport(text, (id) => (id === plan.id ? plan : undefined));
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.library).toBe('unchanged');
    const absent = verifyReport(text, () => undefined);
    expect(absent.ok && absent.library).toBe('absent');
  });

  it('a changed plan fails: the report no longer describes it', () => {
    const changed = { ...plan, alarmTimeSeconds: plan.alarmTimeSeconds + 30 };
    const v = verifyReport(text, () => changed);
    expect(v.ok && v.library).toBe('changed');
  });

  it('an edited figure or an edited plan inside the file is detected', () => {
    const r = JSON.parse(text);
    r.summary.p95 = r.summary.p95 - 30;
    expect(verifyReport(JSON.stringify(r), () => plan)).toMatchObject({ ok: false, reason: expect.stringMatching(/figures/) });
    const r2 = JSON.parse(text);
    r2.planFile = r2.planFile.replace('"people": 20', '"people": 2');
    expect(r2.planFile).not.toBe(JSON.parse(text).planFile);
    expect(verifyReport(JSON.stringify(r2), () => plan)).toMatchObject({ ok: false });
    expect(verifyReport('not json', () => plan).ok).toBe(false);
  });
});

describe('a hand-drawn plan with arbitrary coordinates', () => {
  it('verifies after the file round trip rounds its coordinates', () => {
    const odd = structuredClone(plan);
    odd.wallSegments = odd.wallSegments!.map((w) => ({ ...w, a: { x: w.a.x + 1e-9 * Math.PI, y: w.a.y }, b: w.b }));
    odd.doors = odd.doors.map((d) => ({ ...d, startWorld: { x: d.startWorld.x + 0.123456789123, y: d.startWorld.y } }));
    const m = buildReport({ plan: odd, scenario: null, result, findings: [], seed: odd.masterSeed });
    const t = reportJSON({ plan: odd, scenario: null, result, findings: [], model: m });
    expect(verifyReport(t, () => odd)).toMatchObject({ ok: true, library: 'unchanged' });
  });
});
