import { describe, expect, it } from 'vitest';
import { makeRoomPlan } from '../../engine/__tests__/helpers';
import { APP } from '../../constants';
import { constantsHash, planHash } from '../../uq/manifest';
import { approxSize, defaultMeta, duplicateAsProject, duplicateAsScenario, groupProjects, searchProjects, summaryCurrent, type LibraryMeta } from '../library';

const room = (name: string, t: number) => ({ ...makeRoomPlan({ w: 8, h: 6, exits: [{ side: 'bottom', width: 1 }], clusters: [{ rect: [1, 1, 7, 5], people: 10 }] }), name, createdAt: t, updatedAt: t });

describe('project library (MODEL-05, RES-08)', () => {
  it('groups scenarios under their project, base first, newest project first, deleted ones hidden', () => {
    const a = room('Block A', 1);
    const b = room('Block B', 5);
    const a2 = { ...duplicateAsScenario(a, 3), name: 'Block A' };
    const gone = room('Old', 9);
    const metas: LibraryMeta[] = [
      defaultMeta(a), defaultMeta(b), { id: a2.id, projectId: a.id, scenarioName: 'Stair closed' }, { ...defaultMeta(gone), deletedAt: 10 },
    ];
    const p = groupProjects([a2, b, a, gone], metas);
    expect(p.map((x) => x.name)).toEqual(['Block B', 'Block A']);
    expect(p[1]!.scenarios.map((s) => s.meta.scenarioName)).toEqual(['Base', 'Stair closed']);
    expect(p[1]!.updatedAt).toBe(3);
    expect(searchProjects(p, 'stair').map((x) => x.name)).toEqual(['Block A']);
    expect(searchProjects(p, '  ').length).toBe(2);
  });

  it('a scenario copy keeps the seed (paired trials); a project copy is a new project with a new id', () => {
    const a = room('Hall', 1);
    const s = duplicateAsScenario(a);
    const c = duplicateAsProject(a);
    expect(s.id).not.toBe(a.id);
    expect(s.masterSeed).toBe(a.masterSeed);
    expect(c.name).toBe('Hall (copy)');
    expect(planHash(s)).toBe(planHash(a)); // nothing the simulation reads differs
  });

  it('a stored result is current only while the plan is unchanged', () => {
    const a = room('Hall', 1);
    const summary = { id: 'r', createdAt: 1, planHash: planHash(a), engine: '', constantsHash: '', p50: 1, p95: 2, runs: 4, people: 10, notOut: 0 };
    const s = { ...summary, engine: APP.modelVersion, constantsHash: constantsHash() };
    expect(summaryCurrent(s, a)).toBe(true);
    expect(summaryCurrent(s, { ...a, alarmTimeSeconds: a.alarmTimeSeconds + 10 })).toBe(false);
    expect(summaryCurrent(undefined, a)).toBe(false);
  });

  it('size counts a traced picture by its bytes, not its text', () => {
    const a = room('Hall', 1);
    const big = { ...a, underlay: { dataUrl: `data:image/png;base64,${'A'.repeat(4000)}`, x: 0, y: 0, widthM: 1, heightM: 1, opacity: 0.5 } };
    expect(approxSize(big) - approxSize(a)).toBeGreaterThan(2900);
    expect(approxSize(big) - approxSize(a)).toBeLessThan(3300);
  });
});

describe('a stored result survives reading the plan back (MODEL-07)', () => {
  it('reading a plan back from storage does not change what the simulation reads', async () => {
    const { buildDemoPlan } = await import('../../demo/demoPlan');
    const { loadPlan } = await import('../../model/load');
    for (const p of [buildDemoPlan(), room('Hall', 1)]) {
      expect(planHash(loadPlan(structuredClone(p)).plan), p.name).toBe(planHash(p));
    }
  });
});

describe('backup and restore (MODEL-09)', () => {
  it('round-trips every plan with its scenario grouping, never overwriting what is already there', async () => {
    const { makeBackup, readBackup } = await import('../library');
    const { parsePlanFile, planFileText } = await import('../../model/load');
    const a = room('Block A', 1);
    const s = duplicateAsScenario(a, 2);
    const gone = room('Gone', 3);
    const metas: LibraryMeta[] = [defaultMeta(a), { id: s.id, projectId: a.id, scenarioName: 'Stair closed' }, { ...defaultMeta(gone), deletedAt: 4 }];
    const text = JSON.stringify(makeBackup([a, s, gone], metas, planFileText));
    const parse = (t: string) => parsePlanFile(t).plan;
    const fresh = readBackup(text, parse, new Set());
    expect(fresh.map((x) => x.plan.id)).toEqual([a.id, s.id]);
    expect(fresh[1]!.meta).toMatchObject({ projectId: a.id, scenarioName: 'Stair closed' });
    expect(planHash(fresh[1]!.plan)).toBe(planHash(s));
    // restoring onto a library that already holds them: copies, regrouped under the copied project
    const again = readBackup(text, parse, new Set([a.id, s.id]));
    expect(again.every((x) => x.plan.id !== a.id && x.plan.id !== s.id)).toBe(true);
    expect(again[1]!.meta.projectId).toBe(again[0]!.plan.id);
    expect(() => readBackup('{"format":"other"}', parse, new Set())).toThrow(/not a WayFarer backup/);
  });
});
