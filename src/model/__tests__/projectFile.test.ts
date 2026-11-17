import { describe, expect, it } from 'vitest';
import { runMonteCarloSync } from '../../engine/pipeline';
import { buildManifest, isCurrent, planHash } from '../../uq/manifest';
import { TEMPLATES } from '../../templates/catalogue';
import { rebuildPlan } from '../../draw/tools';
import { asCopy, decodeResult, encodeResult, readProjectFile, writeProjectFile } from '../projectFile';
import { crc32, readZip, writeZip } from '../zip';

describe('zip (MODEL-08)', () => {
  it('round-trips entries, and the CRC matches the standard check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    const entries = [{ name: 'a.txt', data: new TextEncoder().encode('hello') }, { name: 'dir/ü.bin', data: Uint8Array.from([0, 1, 2, 255]) }];
    const back = readZip(writeZip(entries));
    expect(back.map((e) => e.name)).toEqual(['a.txt', 'dir/ü.bin']);
    expect(Array.from(back[1]!.data)).toEqual([0, 1, 2, 255]);
    const bytes = writeZip(entries);
    bytes[40] ^= 0xff; // inside the first entry's data
    expect(() => readZip(bytes)).toThrow(/damaged/);
  });
  it('typed arrays and non-finite numbers survive the JSON encoding exactly', () => {
    const v = { a: Float32Array.from([1.1, NaN, -0]), b: Infinity, c: [Uint32Array.from([7])] };
    const back = decodeResult<typeof v>(encodeResult(v));
    expect(back.a).toBeInstanceOf(Float32Array);
    expect(Array.from(back.a)).toEqual(Array.from(v.a));
    expect(back.b).toBe(Infinity);
    expect(back.c[0]).toBeInstanceOf(Uint32Array);
  });
});

describe('project file (MODEL-08)', () => {
  // a coordinate the plan file would round, with the outline re-derived as the editor does
  const built = TEMPLATES[0]!.build();
  const plan = rebuildPlan({ ...built, wallSegments: built.wallSegments!.map((w, i) => (i === 0 ? { ...w, b: { x: w.b.x + 1e-9, y: w.b.y } } : w)) });
  const { result } = runMonteCarloSync(plan, 3, plan.masterSeed);
  result.manifest = buildManifest(plan, result, plan.masterSeed, new Date(0));
  const project = { projectId: plan.id, name: plan.name, scenarios: [{ plan, scenarioName: 'Base', results: [{ id: 'r1', createdAt: 5, manifest: result.manifest, result, plan }] }] };

  it('export then import reproduces the plan and the result exactly, and the result is still current', async () => {
    const back = await readProjectFile(await writeProjectFile(project, 'test'));
    expect(back.name).toBe(plan.name);
    const s = back.scenarios[0]!;
    expect(planHash(s.plan)).toBe(planHash(plan));
    expect(s.results[0]!.result.p95).toBe(result.p95);
    expect(Array.from(s.results[0]!.result.completionTimes)).toEqual(Array.from(result.completionTimes));
    expect(Array.from(s.results[0]!.result.maps!.delayS)).toEqual(Array.from(result.maps!.delayS));
    expect(isCurrent(s.results[0]!.manifest, s.plan)).toBe(true);
  });

  it('an altered entry fails its checksum', async () => {
    const bytes = await writeProjectFile(project, 'test');
    const entries = readZip(bytes).map((e) => (e.name.endsWith('plan.exact.json') ? { ...e, data: new TextEncoder().encode(new TextDecoder().decode(e.data).replace('"people":31', '"people":3')) } : e));
    await expect(readProjectFile(writeZip(entries))).rejects.toThrow(/checksum/);
  });

  it('an import onto a device that has the project is a copy with new ids', async () => {
    const back = await readProjectFile(await writeProjectFile(project, 'test'));
    const copy = asCopy(back, new Set([plan.id, 'r1']));
    expect(copy.scenarios[0]!.plan.id).not.toBe(plan.id);
    expect(copy.scenarios[0]!.results[0]!.id).not.toBe('r1');
    expect(copy.scenarios[0]!.results[0]!.plan.id).toBe(copy.scenarios[0]!.plan.id);
    expect(copy.projectId).toBe(copy.scenarios[0]!.plan.id);
    expect(asCopy(back, new Set()).scenarios[0]!.plan.id).toBe(plan.id);
  });
});

describe('reopening a stored plan keeps everything (regression)', () => {
  it('door properties, assembly areas and the target time survive the storage load path', async () => {
    const { loadPlan } = await import('../load');
    const p = TEMPLATES[0]!.build();
    p.doors = p.doors.map((d, i) => (i === 0 ? { ...d, doorType: 'double' as const, leaves: 2 as const, lockedFromS: 90, capacityBasis: 'measured' as const, capacityPps: 1.1, capacitySource: 'drill' } : d));
    p.targetTimeS = 180;
    p.targetSource = 'school policy';
    const back = loadPlan(structuredClone(p)).plan;
    expect(back.doors[0]).toMatchObject({ doorType: 'double', leaves: 2, lockedFromS: 90, capacityBasis: 'measured', capacityPps: 1.1, capacitySource: 'drill' });
    expect(back.assemblyAreas).toEqual(p.assemblyAreas);
    expect(back.targetTimeS).toBe(180);
    expect(back.targetSource).toBe('school policy');
    expect(planHash(back)).toBe(planHash(p));
  });
});
