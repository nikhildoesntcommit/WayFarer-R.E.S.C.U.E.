import { describe, expect, it } from 'vitest';
import { analyseBuilding } from '../../analysis/analyse';
import { replayTrial, runMonteCarloSync } from '../../engine/pipeline';
import { pickTrials } from '../../engine/replay';
import { rectWalls, vvPlan } from '../../engine/vv/build';
import { column, trialTable } from '../../uq/table';
import { curvesCSV, pedpyTrajectory, resultJSON, resultTables, tableCSV, trialsCSV } from '../tables';

const plan = vvPlan({
  walls: rectWalls(0, 0, 14, 10),
  doors: [{ id: 'a', wall: 'w-left', at: [0, 5], width: 1.0 }, { id: 'b', wall: 'w-right', at: [14, 5], width: 1.2 }],
  areas: [{ id: 'room', label: 'Room "1", west', rect: [1, 1, 13, 9], people: 40, mix: { adult: 0.9, elderly: 0.1 } }],
});
const { result, ctx } = runMonteCarloSync(plan, 6, 4);
const analysis = analyseBuilding(plan, result, { ctx });

describe('result tables and exports (RES-06, RES-11)', () => {
  it('tables per area, exit, kind and opening, with names and not identifiers', () => {
    const t = resultTables(plan, result, analysis);
    expect(t.map((x) => x.id)).toEqual(['areas', 'exits', 'kinds', 'openings']);
    expect(t[1]!.rows.map((r) => r.exit)).toEqual(['Exit A', 'Exit B']);
    const shares = t[1]!.rows.reduce((s, r) => s + (r.share as number), 0);
    expect(shares).toBeGreaterThanOrEqual(99);
    expect(t[2]!.rows.map((r) => r.kind)).toEqual(['Adults', 'Older adults']);
    expect(JSON.stringify(t)).not.toMatch(/"(a|b|room)"/);
  });

  it('CSV quotes what needs quoting and has one line per row', () => {
    const areas = resultTables(plan, result, analysis)[0]!;
    const csv = tableCSV(areas);
    expect(csv.split('\n')[1]).toMatch(/^"Room ""1"", west",40,/);
    expect(csv.trim().split('\n').length).toBe(2);
    expect(trialsCSV(result, plan).trim().split('\n').length).toBe(result.runs + 1);
    expect(trialsCSV(result, plan).split('\n')[0]).toContain('people via Exit A');
    expect(curvesCSV(result, plan).trim().split('\n').length).toBe(result.curves!.bins + 1);
    expect(() => JSON.parse(resultJSON(result))).not.toThrow();
  });

  it('trajectories in the PedPy text form: header with frame rate and unit, then id, frame, x, y, z', () => {
    const { trace } = replayTrial(plan, plan.masterSeed, 0);
    const txt = pedpyTrajectory(trace, { trial: 1, seed: plan.masterSeed, plan: plan.name });
    const lines = txt.trim().split('\n');
    expect(lines.some((l) => /^# framerate: [\d.]+$/.test(l))).toBe(true);
    expect(lines).toContain('# unit: m');
    const data = lines.filter((l) => !l.startsWith('#')).map((l) => l.split('\t').map(Number));
    expect(data.every((r) => r.length === 5 && Number.isInteger(r[0]) && Number.isInteger(r[1]) && r.every(Number.isFinite))).toBe(true);
    expect(new Set(data.map((r) => r[0])).size).toBe(40);
    for (const r of data) { expect(r[2]!).toBeGreaterThan(-0.5); expect(r[2]!).toBeLessThan(14.5); }
  });

  it('typical, quickest and slowest trials are picked from the per-trial table, and a replay matches its trial', () => {
    const last = column(trialTable(result)!, 'lastOut');
    const p = pickTrials(last);
    expect(last[p.best]).toBe(Math.min(...last));
    expect(last[p.worst]).toBe(Math.max(...last));
    const idx = column(trialTable(result)!, 'trial')[p.worst]!;
    const { run } = replayTrial(plan, 4, idx); // the seed the result was made with
    expect(run.lastCompletion).toBeCloseTo(last[p.worst]!, 3);
  });
});
