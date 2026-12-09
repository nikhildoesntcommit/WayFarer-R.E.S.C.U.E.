import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCapture } from '../capture';
import { convertCapture, redrawFromCapture } from '../convert';
import { hasCaptureEvidence, heightMeasured, MEASURED_LABEL, openingMeasured, wallMeasured } from '../measured';
import { parsePlanFile, planFileText } from '../../../model/load';
import { planHash } from '../../../uq/manifest';
import { setWallLength } from '../../../draw/model';
import { rebuildPlan } from '../../../draw/tools';
import { reprocessScan } from '../../planBuilder';
import { buildModel } from '../../../view3d/geometry';
import { inspect } from '../../../view3d/inspect';
import { TEMPLATES } from '../../../templates/catalogue';

// SYNTHETIC capture (fixtures/make.ts)
const capture = () => parseCapture(JSON.parse(readFileSync(join(__dirname, 'fixtures', 'flat-two-rooms.json'), 'utf8')));

describe('measured by device scan (SCAN-24)', () => {
  it('a converted plan keeps its capture, and every wall, opening and room height is as measured', () => {
    const { plan } = convertCapture(capture());
    expect(hasCaptureEvidence(plan)).toBe(true);
    for (const s of plan.wallSegments!) expect(wallMeasured(plan, s.id)).toBe(true);
    for (const d of plan.doors) expect(openingMeasured(plan, d.id).span).toBe(true);
    for (const w of plan.windows!) expect(openingMeasured(plan, w.id)).toEqual({ span: true, sill: true });
    for (const r of plan.rooms!) expect(heightMeasured(plan, r.id)).toBe(true);
    expect(heightMeasured(plan)).toBe(true);
  });

  it('what is changed afterwards is no longer labelled measured; the rest still is', () => {
    const { plan } = convertCapture(capture());
    const w0 = plan.wallSegments![0]!;
    const moved = rebuildPlan(setWallLength(plan, w0.id, 3));
    expect(wallMeasured(moved, w0.id)).toBe(false);
    // each wall is labelled measured exactly when its ends are where they were measured (walls joined to the one
    // changed move with it)
    const still = (id: string) => {
      const a = plan.wallSegments!.find((s) => s.id === id)!, b = moved.wallSegments!.find((s) => s.id === id)!;
      return Math.hypot(a.a.x - b.a.x, a.a.y - b.a.y) <= 0.01 && Math.hypot(a.b.x - b.b.x, a.b.y - b.b.y) <= 0.01;
    };
    const unchanged = plan.wallSegments!.filter((s) => still(s.id));
    expect(unchanged.length).toBeGreaterThan(0);
    expect(unchanged.length).toBeLessThan(plan.wallSegments!.length);
    for (const s of plan.wallSegments!) expect(wallMeasured(moved, s.id)).toBe(still(s.id));
    const win = plan.windows![0]!;
    const sill = { ...plan, windows: plan.windows!.map((w) => (w.id === win.id ? { ...w, sillM: 1.2 } : w)) };
    expect(openingMeasured(sill, win.id)).toEqual({ span: true, sill: false });
    const room = plan.rooms![0]!;
    const taller = { ...plan, rooms: plan.rooms!.map((r) => (r.id === room.id ? { ...r, heightM: 3.1 } : r)) };
    expect(heightMeasured(taller, room.id)).toBe(false);
    expect(heightMeasured(taller, plan.rooms![1]!.id)).toBe(true);
  });

  it('a drawn plan has nothing measured', () => {
    const plan = TEMPLATES.find((t) => t.id === 'classroom-block')!.build();
    expect(hasCaptureEvidence(plan)).toBe(false);
    expect(plan.wallSegments!.some((s) => wallMeasured(plan, s.id))).toBe(false);
    expect(heightMeasured(plan)).toBe(false);
  });

  it('the capture survives the project file; it does not change the plan hash (the simulation never reads it)', () => {
    const { plan } = convertCapture(capture());
    const again = parsePlanFile(planFileText(plan)).plan;
    expect(again.scanEvidence).toBe(plan.scanEvidence);
    expect(again.wallSegments!.every((s) => wallMeasured(again, s.id))).toBe(true);
    const { scanEvidence: _e, ...without } = plan;
    expect(planHash(without as typeof plan)).toBe(planHash(plan));
  });

  it('the 3-D panel says which figures are measured', () => {
    const { plan } = convertCapture(capture());
    const model = buildModel(plan);
    const wall = inspect(plan, model, 'wall', plan.wallSegments![0]!.id)!;
    expect(Object.fromEntries(wall.rows).Length).toContain(MEASURED_LABEL);
    expect(Object.fromEntries(wall.rows).Height).toBe(`2.70 m (${MEASURED_LABEL})`);
    const door = inspect(plan, model, 'door', plan.doors[0]!.id)!;
    expect(Object.fromEntries(door.rows)['Clear width']).toMatch(/measured by device scan; the clear width past the leaf can be smaller/);
    const moved = rebuildPlan(setWallLength(plan, plan.wallSegments![0]!.id, 3));
    expect(Object.fromEntries(inspect(moved, buildModel(moved), 'wall', plan.wallSegments![0]!.id)!.rows).Length).toBe('3.00 m');
  });

  it('"Redraw walls from scan" puts the measured walls back and keeps what was set on doors and rooms', () => {
    const { plan } = convertCapture(capture());
    const door = plan.doors[0]!;
    const edited = rebuildPlan({
      ...setWallLength(plan, plan.wallSegments![2]!.id, 2),
      doors: plan.doors.map((d) => (d.id === door.id ? { ...d, doorType: 'hinged' as const, swing: 'left' as const } : d)),
      rooms: plan.rooms!.map((r, i) => (i === 0 ? { ...r, label: 'Lounge', use: 'office' } : r)),
    });
    const r = reprocessScan(edited);
    if ('problem' in r) throw new Error(r.problem);
    expect(r.plan.wallSegments).toEqual(plan.wallSegments);
    expect(r.plan.doors.find((d) => d.id === door.id)).toMatchObject({ doorType: 'hinged', swing: 'left', widthM: door.widthM });
    expect(r.plan.rooms![0]).toMatchObject({ label: 'Lounge', use: 'office' });
    expect(redrawFromCapture({ ...plan, scanEvidence: '{"format":"wayfarer-roomplan","version":9}' })).toEqual({ problem: expect.stringContaining('format 9') });
  });
});
