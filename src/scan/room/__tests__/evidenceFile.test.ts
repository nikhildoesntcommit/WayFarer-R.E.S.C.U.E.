import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadPlan, parsePlanFile, planFileText } from '../../../model/load';
import { validatePlan } from '../../../marking/validation';
import { polygonArea } from '../../../utils/geo';
import { buildScannedPlan, innerOutline, reprocessScan } from '../../planBuilder';
import { withCalibration } from '../../scanInfo';
import { Ingest } from '../evidence';
import { EvidenceFormatError, parseEvidence, serializeEvidence } from '../evidenceFile';
import { reconstructRoom } from '../reconstruct';
import { practiceRoom, simulateScan } from '../simulate';

/** A practice scan's evidence as version 1 of the app stored it. It must go on reprocessing to a room. */
const FIXTURE = readFileSync('src/scan/room/__tests__/fixtures/practice-room.evidence-v1.json', 'utf8').trim();

function practice() {
  const ing = new Ingest();
  const s = simulateScan(practiceRoom(), ing);
  while (!s.step(50)) { /* walk the whole loop */ }
  return ing.evidence;
}
const nearest = (a: { x: number; y: number }[], b: { x: number; y: number }[]) => Math.max(...a.map((p) => Math.min(...b.map((q) => Math.hypot(p.x - q.x, p.y - q.y)))));

describe('scan evidence kept with the plan (SCAN-02)', () => {
  it('written and read back, it gives the same room to within a millimetre', () => {
    const ev = practice();
    const text = serializeEvidence(ev);
    const back = parseEvidence(text);
    expect(back.samples).toBe(ev.samples);
    expect(back.wall.size).toBe(ev.wall.size);
    expect(back.free.size).toBe(ev.free.size);
    expect(back.path.length).toBe(ev.path.length);
    const a = reconstructRoom(ev, { squareUp: true });
    const b = reconstructRoom(back, { squareUp: true });
    expect(b.ok).toBe(true);
    expect(b.polygon.length).toBe(a.polygon.length);
    expect(nearest(a.polygon, b.polygon)).toBeLessThan(0.001);
    expect(b.openings.length).toBe(a.openings.length);
    expect(serializeEvidence(back)).toBe(text); // stable: saving again changes nothing
  });

  it('a scan stored by version 1 still reprocesses to a valid plan', () => {
    const plan = buildScannedPlan(reconstructRoom(parseEvidence(FIXTURE), { squareUp: true }), { doors: [true], furniture: true, method: 'Practice scan (simulated room)', sensor: 'simulated', evidence: FIXTURE });
    const r = reprocessScan(plan);
    if (!('plan' in r)) throw new Error(r.problem);
    expect(r.plan.buildingPerimeterWorld.length).toBe(6); // the practice room is L-shaped
    expect(polygonArea(r.plan.buildingPerimeterWorld)).toBeGreaterThan(50);
    expect(r.plan.doors.length).toBeGreaterThanOrEqual(1);
    const v = validatePlan(r.plan);
    expect(v.perimeterClosed).toBe(true);
    expect(v.canMark).toBe(true);
  });

  it('reprocessing keeps what was marked, applies the calibration again, and says what it did', () => {
    const ev = practice();
    const text = serializeEvidence(ev);
    let plan = buildScannedPlan(reconstructRoom(ev, { squareUp: true }), { doors: [true], furniture: true, method: 'AR room scan', sensor: 'depth', evidence: text });
    const area0 = polygonArea(innerOutline(plan));
    const people = { id: 'area-1', label: 'Class', polygonWorld: [{ x: 1, y: 1 }, { x: 3, y: 1 }, { x: 3, y: 3 }, { x: 1, y: 3 }], people: 30, groupMix: { adult: 1 } } as unknown as typeof plan.clusters[number];
    plan = { ...plan, name: 'Room 12', clusters: [people], alarmTimeSeconds: 45, scanInfo: { ...withCalibration(plan.scanInfo!, 5, 5.5), device: 'Android phone, Chrome 131' } };
    const r = reprocessScan(plan);
    if (!('plan' in r)) throw new Error(r.problem);
    expect(r.plan.id).toBe(plan.id);
    expect(r.plan.name).toBe('Room 12');
    expect(r.plan.clusters).toEqual([people]);
    expect(r.plan.alarmTimeSeconds).toBe(45);
    // the measured room is scaled, not the wall centre lines
    expect(polygonArea(innerOutline(r.plan)) / area0).toBeCloseTo(1.1 ** 2, 2);
    expect(r.plan.scanInfo!.calibration!.scale).toBeCloseTo(1.1, 9);
    expect(r.plan.scanInfo!.device).toBe('Android phone, Chrome 131');
    expect(r.plan.scanInfo!.reconstruction).toBe(10);
    expect(r.plan.scanInfo!.note).toMatch(/drawn again from the stored scan evidence/);
    expect(r.plan.scanEvidence).toBe(text);
  });

  it('travels in the plan file', () => {
    const ev = practice();
    const plan = buildScannedPlan(reconstructRoom(ev, { squareUp: true }), { doors: [], furniture: false, method: 'AR room scan', sensor: 'depth', evidence: serializeEvidence(ev) });
    expect(parsePlanFile(planFileText(plan)).plan.scanEvidence).toBe(plan.scanEvidence);
    // and in the plan as the device stores it (a bare plan, read through the same loader)
    expect(loadPlan(JSON.parse(JSON.stringify(plan))).plan.scanEvidence).toBe(plan.scanEvidence);
  });

  it('refuses anything it cannot read, with a reason', () => {
    const bad = (t: string) => { try { parseEvidence(t); return 'read'; } catch (e) { return e instanceof EvidenceFormatError ? e.message : 'other error'; } };
    expect(bad('not json')).toMatch(/not readable/);
    expect(bad('{"format":"something-else"}')).toMatch(/not scan evidence/);
    const f = JSON.parse(FIXTURE) as Record<string, unknown>;
    expect(bad(JSON.stringify({ ...f, version: 2 }))).toMatch(/newer version/);
    expect(bad(JSON.stringify({ ...f, cellM: 0.1 }))).toMatch(/0\.1 m grid/);
    expect(bad(JSON.stringify({ ...f, wall: [1, 2, 3] }))).toMatch(/damaged/);
    expect(bad(JSON.stringify({ ...f, path: [1, 'x'] }))).toMatch(/damaged/);
    expect(reprocessScan({ ...buildScannedPlan(reconstructRoom(parseEvidence(FIXTURE)), { doors: [], furniture: false, method: 'x' }), scanEvidence: undefined })).toEqual({ problem: 'This plan has no stored scan evidence to draw it again from.' });
  });
});
