import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildDemoPlan } from '../../demo/demoPlan';
import { makeRoomPlan } from '../../engine/__tests__/helpers';
import { twoRoomPlan } from '../../engine/__tests__/cases';
import { rasterize } from '../../engine/grid';
import { runMonteCarloSync } from '../../engine/pipeline';
import { validatePlan } from '../../marking/validation';
import { SeededRandom } from '../../utils/seeds';
import { planToProject, serializeProject } from '../convert';
import { projectSchema } from '../format';
import { loadPlan, parsePlanFile, planFileText, PlanFormatError } from '../load';
import { validate } from '../schema';
import { schemaDocument } from '../schemaDoc';

const fixture = (name: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const examples = () => [
  buildDemoPlan(),
  makeRoomPlan({ w: 10, h: 8, exits: [{ side: 'bottom', width: 1.2 }], clusters: [{ rect: [2, 2, 8, 6], people: 20 }] }),
  twoRoomPlan(0.9, 60),
  { ...twoRoomPlan(1.0, 10), hazards: [{ id: 'z', kind: 'no_go_zone' as const, effect: 'slow' as const, speedFactor: 0.4, activeAtSeconds: 5, polygonWorld: [{ x: 1, y: 1 }, { x: 3, y: 1 }, { x: 3, y: 3 }, { x: 1, y: 3 }] }], maxTimeS: 900, response: 'slow' as const },
];

describe('MODEL-01 format version 3', () => {
  it('every example plan is a valid project, and saving what was loaded gives the same bytes', () => {
    for (const plan of examples()) {
      const text = planFileText(plan);
      expect(validate(projectSchema, JSON.parse(text)).errors).toEqual([]);
      const again = planFileText(parsePlanFile(text).plan);
      expect(again).toBe(text);
      // and a third time, to be sure the first load did not merely normalise something
      expect(planFileText(parsePlanFile(again).plan)).toBe(text);
    }
  });

  it('a loaded plan simulates to exactly the result of the plan it was saved from', () => {
    const plan = examples()[1]!;
    const loaded = parsePlanFile(planFileText(plan)).plan;
    const a = runMonteCarloSync(plan, 6, 3).result;
    const b = runMonteCarloSync(loaded, 6, 3).result;
    expect(Array.from(b.exitTimes)).toEqual(Array.from(a.exitTimes));
  });

  it('the file stores nothing that can be derived', () => {
    const file = planToProject(buildDemoPlan());
    const text = serializeProject(file);
    expect(text).not.toContain('isExit');
    expect(text).not.toContain('wallsWorld');
    expect(text).not.toContain('wallPolygons'); // only for version-1 plans without centre-lines
    expect(parsePlanFile(text).plan.doors.filter((d) => d.isExit).length).toBe(4); // worked out again on load
  });

  it('the published JSON Schema is the one generated from the format description', () => {
    expect(readFileSync('docs/format/plan-v3.schema.json', 'utf8')).toBe(schemaDocument());
  });
});

describe('MODEL-03 migrations', () => {
  it('a version-1 plan: zones become people areas, hand-ticked exits are worked out again, odd ids are replaced, references survive', () => {
    const { plan, notes, from } = loadPlan(fixture('v1-hall.json'));
    expect(from).toBe(1);
    expect(plan.version).toBe(3);
    expect(plan.clusters.map((c) => c.label)).toEqual(['Left', 'Right']);
    expect(plan.clusters[0]!.groupMix.adult).toBeCloseTo(0.8, 9); // 80 / 20 was a percentage: normalised
    // the door in the partition was ticked "exit" by hand in version 1; it is an interior door
    expect(plan.doors.map((d) => d.isExit)).toEqual([true, false]);
    expect(plan.wallSegments!.every((w) => /^[A-Za-z0-9_.:-]+$/.test(w.id))).toBe(true);
    expect(plan.doors[0]!.wallId).toBe(plan.wallSegments![0]!.id);
    expect(plan.hazards[0]!.doorId).toBe(plan.doors[0]!.id);
    expect(plan.clusterExitAssignment).toEqual({ [plan.clusters[1]!.id]: plan.doors[0]!.id });
    expect(notes.join(' ')).toMatch(/version 1/);
    expect(validatePlan(plan).perimeterClosed).toBe(true);
    expect(runMonteCarloSync(plan, 3, 1).result.conservationPass).toBe(true);
  });

  it('a version-2 plan keeps its hotspot, fire and (lethal-at-once) no-go zone', () => {
    const { plan } = loadPlan(fixture('v2-classroom.json'));
    expect(plan.hotspots.length).toBe(1);
    expect(plan.hazards.map((h) => h.kind).sort()).toEqual(['fire_origin', 'no_go_zone']);
    expect(plan.hazards.find((h) => h.kind === 'no_go_zone')!.effect).toBeUndefined(); // = lethal at once, as it always was
    expect(plan.source).toBe('camera');
    expect(runMonteCarloSync(plan, 3, 1).result.conservationPass).toBe(true);
  });

  it('a V4 file that says "version 2" keeps its V4 fields', () => {
    const { plan } = loadPlan(fixture('v4-as-v2.json'));
    expect(plan.zones!.length).toBe(1);
    expect(plan.response).toBe('drilled');
    expect(plan.obstacleLabels).toEqual(['Desk', 'Desk']);
    expect(plan.obstacleIds!.length).toBe(2);
    expect(plan.underlay!.dataUrl.startsWith('data:image/png')).toBe(true);
    expect(plan.scanInfo!.wallSupport).toBeCloseTo(0.93, 9);
  });

  it('loading is idempotent: a migrated plan loaded again is unchanged', () => {
    for (const f of ['v1-hall.json', 'v2-classroom.json', 'v4-as-v2.json']) {
      const once = loadPlan(fixture(f)).plan;
      const twice = loadPlan(JSON.parse(JSON.stringify(once))).plan; // as it comes back from the device's storage
      expect(planFileText(twice)).toBe(planFileText(once));
    }
  });

  it('a file from a newer format is refused with a message that says what to do', () => {
    expect(() => loadPlan({ format: 'wayfarer-project', formatVersion: 4 })).toThrow(/newer version/);
    expect(() => loadPlan({ hello: 'world' })).toThrow(PlanFormatError);
    expect(() => parsePlanFile('not json')).toThrow(/not valid JSON/);
  });
});

describe('MODEL-02 strict validation', () => {
  const good = () => JSON.parse(planFileText(buildDemoPlan())) as Record<string, unknown>;
  const level = (f: Record<string, unknown>) => ((f.buildings as { levels: Record<string, unknown>[] }[])[0]!.levels[0]!);
  const problems = (f: unknown): string[] => { try { loadPlan(f); return []; } catch (e) { return (e as PlanFormatError).problems; } };

  it('says where and why a file is wrong', () => {
    const a = good(); (level(a).walls as { a: { x: unknown } }[])[2]!.a.x = 'seven';
    expect(problems(a)[0]).toMatch(/walls\[2\]\.a\.x: must be a number/);
    const b = good(); (level(b).openings as { widthM: number }[])[0]!.widthM = 5000;
    expect(problems(b)[0]).toMatch(/openings\[0\]\.widthM: must be between/);
    const c = good(); (level(c).peopleAreas as { people: number }[])[0]!.people = 2.5;
    expect(problems(c)[0]).toMatch(/people: must be a whole number/);
    const d = good(); (level(d).walls as { id: string }[])[1]!.id = (level(d).walls as { id: string }[])[0]!.id;
    expect(problems(d)[0]).toMatch(/used more than once/);
    const e = good(); (level(e).hazards as Record<string, unknown>[])[0] = { id: 'h', kind: 'no_go_zone', activeAtS: 3 };
    expect(problems(e)[0]).toMatch(/needs an outline/);
  });

  it('accepts only PNG or JPEG data in a traced picture', () => {
    const f = good();
    level(f).underlay = { dataUrl: 'data:text/html;base64,PHNjcmlwdD4=', x: 0, y: 0, widthM: 5, heightM: 5, opacity: 0.5 };
    expect(problems(f)[0]).toMatch(/underlay\.dataUrl/);
    level(f).underlay = { dataUrl: 'javascript:alert(1)', x: 0, y: 0, widthM: 5, heightM: 5, opacity: 0.5 };
    expect(problems(f)[0]).toMatch(/underlay\.dataUrl/);
  });

  it('drops fields it does not know (and says how many) but keeps the "extras" a later version left', () => {
    const f = good();
    f.injected = { run: 'me' };
    level(f).onload = 'x';
    f.extras = { futureThing: [1, 2, 3] };
    const { plan, notes } = loadPlan(f);
    expect(notes.join(' ')).toMatch(/2 field\(s\)/);
    const out = JSON.parse(planFileText(plan)) as Record<string, unknown>;
    expect(out.injected).toBeUndefined();
    expect(out.extras).toEqual({ futureThing: [1, 2, 3] });
  });

  it('10,000 damaged files: the loader either refuses with reasons or returns a plan the engine can rasterise', () => {
    const rng = new SeededRandom(2026);
    const base = planFileText(examples()[3]!);
    const junk: unknown[] = [null, true, -1, 0, 1e308, -1e308, NaN, 1.5, '', 'x'.repeat(5000), [], {}, [[[[]]]], { x: 1 }, '__proto__', 99999999, '2', [1, 2, 3], { length: 5 }];
    // every path to a value in the file
    const paths: (string | number)[][] = [];
    const walk = (v: unknown, p: (string | number)[]) => {
      paths.push(p);
      if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...p, i]));
      else if (typeof v === 'object' && v !== null) for (const k of Object.keys(v)) walk((v as Record<string, unknown>)[k], [...p, k]);
    };
    walk(JSON.parse(base), []);
    let refused = 0;
    let accepted = 0;
    for (let n = 0; n < 10_000; n++) {
      const doc = JSON.parse(base) as unknown;
      const edits = 1 + rng.int(3);
      for (let e = 0; e < edits; e++) {
        const path = paths[1 + rng.int(paths.length - 1)]!;
        let node = doc as Record<string | number, unknown>;
        let ok = true;
        for (let k = 0; k < path.length - 1; k++) {
          const next = node?.[path[k]!];
          if (typeof next !== 'object' || next === null) { ok = false; break; }
          node = next as Record<string | number, unknown>;
        }
        if (!ok || typeof node !== 'object' || node === null) continue;
        const key = path[path.length - 1]!;
        const kind = rng.int(4);
        if (kind === 0) delete node[key];
        else if (kind === 1 && Array.isArray(node[key])) (node[key] as unknown[]).length = rng.int(3);
        else if (kind === 2 && typeof node[key] === 'number') node[key] = (node[key] as number) * (rng.next() < 0.5 ? -1e6 : 1e-9) + (rng.next() - 0.5) * 1e5;
        else node[key] = junk[rng.int(junk.length)];
      }
      let plan;
      try {
        plan = loadPlan(doc).plan;
      } catch (err) {
        expect(err).toBeInstanceOf(PlanFormatError); // never any other kind of failure
        refused++;
        continue;
      }
      accepted++;
      // whatever got through must be safe to hand to the engine: it rasterises, or says plainly that there is no floor
      try {
        const g = rasterize(plan);
        expect(g.rows * g.cols).toBeLessThan(400_000);
      } catch (err) {
        expect((err as Error).message).toBe('The plan has no closed perimeter.');
      }
    }
    expect(refused).toBeGreaterThan(3000);
    expect(accepted).toBeGreaterThan(200); // damage that happens to be harmless (a removed optional field, a dropped unknown key)
  });
});

describe('numbers in the file', () => {
  it('a time in milliseconds is written exactly; other numbers to a thousandth of a millimetre', () => {
    // 1796643941618 times a million passes 2^53: rounding it there wrote 1796643941617.9998
    const at = 1796643941618;
    const plan = { ...twoRoomPlan(null), createdAt: at, updatedAt: at + 1, scanInfo: { method: 'Size', capturedAt: at, wallSupport: 0.1234567891, rmsM: 0.02, walls: 4, inferredWalls: [], samples: 1, squared: false } };
    const back = parsePlanFile(planFileText(plan)).plan;
    expect(back.createdAt).toBe(at);
    expect(back.updatedAt).toBe(at + 1);
    expect(back.scanInfo!.capturedAt).toBe(at);
    expect(back.scanInfo!.wallSupport).toBe(0.123457);
    expect(serializeProject(planToProject(back))).toBe(planFileText(plan));
  });
});
