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
    const all = resultTables(plan, result, analysis);
    const t = (id: string) => all.find((x) => x.id === id)!;
    expect(all.map((x) => x.id)).toEqual(['areas', 'rooms', 'exits', 'kinds', 'openings', 'single-failures']);
    expect(t('exits').rows.map((r) => r.exit)).toEqual(['Exit A', 'Exit B']);
    const shares = t('exits').rows.reduce((s, r) => s + (r.share as number), 0);
    expect(shares).toBeGreaterThanOrEqual(99);
    expect(t('kinds').rows.map((r) => r.kind)).toEqual(['Adults', 'Older adults']);
    // ANL-06: each exit lost in turn; losing either leaves the other, so nobody is cut off
    expect(t('single-failures').rows.map((r) => r.opening).sort()).toEqual(['Exit A', 'Exit B']);
    expect(t('single-failures').rows.every((r) => r.cutOff === 0 && (r.ratio as number) > 1)).toBe(true);
    // one room holding the one area: the room's figures are the area's
    expect(t('rooms').rows.length).toBe(1);
    expect(t('rooms').rows[0]!.people).toBe(40);
    expect(t('rooms').rows[0]!.last).toBe(t('areas').rows[0]!.last);
    expect(JSON.stringify(all)).not.toMatch(/"(a|b|room)"/);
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
    // PedPy's reader finds the unit from "x/m" in the header (checked with PedPy itself in CI: scripts/pedpy/read_export.py)
    expect(lines).toContain('# ID\tFR\tX/m\tY/m\tZ/m');
    const data = lines.filter((l) => !l.startsWith('#')).map((l) => l.split('\t').map(Number));
    expect(data.every((r) => r.length === 5 && Number.isInteger(r[0]) && Number.isInteger(r[1]) && r.every(Number.isFinite))).toBe(true);
    expect(new Set(data.map((r) => r[0])).size).toBe(40);
    for (const r of data) { expect(r[2]!).toBeGreaterThan(-0.5); expect(r[2]!).toBeLessThan(14.5); }
  });

  it('the usual run and the worst case are picked from the per-trial table, and a replay matches its trial', () => {
    const last = column(trialTable(result)!, 'lastOut');
    const p = pickTrials(last);
    const slower = (v: number) => last.filter((x) => x > v).length / last.length;
    expect(slower(last[p.typical]!)).toBeGreaterThanOrEqual(0.4);
    expect(slower(last[p.worst]!)).toBeLessThanOrEqual(0.05);
    const idx = column(trialTable(result)!, 'trial')[p.worst]!;
    const { run } = replayTrial(plan, 4, idx); // the seed the result was made with
    expect(run.lastCompletion).toBeCloseTo(last[p.worst]!, 3);
  });
});

describe('results by room (RES-06)', () => {
  it('two rooms in series: each room is counted with its own people, and the far room clears later', () => {
    const two = vvPlan({
      walls: { ...rectWalls(0, 0, 20, 8), part: [10, 0, 10, 8] },
      doors: [{ id: 'mid', wall: 'part', at: [10, 4], width: 0.9 }, { id: 'out', wall: 'w-right', at: [20, 4], width: 2.4 }],
      areas: [{ rect: [1, 1, 8, 7], people: 60 }, { rect: [12, 1, 18, 7], people: 20 }],
    });
    const { result: r, ctx: c } = runMonteCarloSync(two, 6, 9);
    const rooms = resultTables(two, r, analyseBuilding(two, r, { ctx: c })).find((x) => x.id === 'rooms')!;
    expect(rooms.rows.map((x) => x.people).sort((a, b) => (a as number) - (b as number))).toEqual([20, 60]);
    const far = rooms.rows.find((x) => x.people === 60)!;
    const near = rooms.rows.find((x) => x.people === 20)!;
    expect(far.last as number).toBeGreaterThan(near.last as number);
    expect((far.out as number) + (near.out as number)).toBe(80);
    expect(JSON.stringify(rooms)).not.toMatch(/Space \d|Room \d/);
  });
});

describe('replay: the exit each person leaves by (RES-04)', () => {
  it('everyone who got out has an exit, and the counts per exit are the run\'s own exit loads', () => {
    const r = replayTrial(plan, plan.masterSeed, 2);
    const counts = new Map<string, number>();
    r.exits.forEach((e, i) => {
      const out = r.trace[r.trace.length - 1]!.status[i] === 3;
      expect(e >= 0).toBe(out);
      if (e >= 0) counts.set(r.exitIds[e]!, (counts.get(r.exitIds[e]!) ?? 0) + 1);
    });
    for (const [id, n] of r.run.exitLoads) expect(counts.get(id) ?? 0).toBe(n);
  });
});

