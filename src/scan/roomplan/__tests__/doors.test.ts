import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCapture, type RoomPlanCapture, type RPObject, type RPSurface } from '../capture';
import { judgeDoor } from '../doors';
import { convertCapture, readScan } from '../convert';
import { wallMeasured } from '../measured';

const fixture = (name: string): RoomPlanCapture => parseCapture(JSON.parse(readFileSync(join(__dirname, 'fixtures', `${name}.json`), 'utf8')));

/** a doorway standing on the floor (y = 0) at (x, z), its width along x */
const door = (p: Partial<RPSurface> = {}): RPSurface => {
  const h = p.h ?? 2.05;
  return { id: 'd', w: 0.9, h, t: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, h / 2, 0, 1], ...p };
};
const cap = (p: Partial<RoomPlanCapture> = {}): RoomPlanCapture => ({ format: 'wayfarer-roomplan', version: 1, capturedAt: 0, rooms: [], walls: [], doors: [], windows: [], openings: [], objects: [], ...p });
const thing = (category: string, x: number, z: number, w = 1, h = 1.9, d = 0.5): RPObject => ({ id: 'o', category, w, h, d, t: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, h / 2, z, 1] });

describe('door or cupboard', () => {
  it('a shut full-height door cannot be told from a cupboard: the person is asked', () => {
    expect(judgeDoor(door(), false, cap(), 0).verdict).toBe('ask');
  });

  it('a cupboard, fridge or oven standing in it makes it no door; one beside it, or a table in front, does not', () => {
    for (const c of ['storage', 'refrigerator', 'oven']) expect(judgeDoor(door(), false, cap({ objects: [thing(c, 0.1, 0.3)] }), 0)).toMatchObject({ verdict: 'cupboard' });
    expect(judgeDoor(door(), false, cap({ objects: [thing('storage', 1.2, 0.3)] }), 0).verdict).toBe('ask');
    expect(judgeDoor(door(), false, cap({ objects: [thing('storage', 0, 1.5)] }), 0).verdict).toBe('ask');
    expect(judgeDoor(door(), false, cap({ objects: [thing('table', 0, 0.4, 1, 0.75)] }), 0).verdict).toBe('ask');
  });

  it('too low, too narrow, or starting above the floor: not a door', () => {
    expect(judgeDoor(door({ h: 1.4 }), false, cap(), 0).verdict).toBe('cupboard');
    expect(judgeDoor(door({ w: 0.45 }), false, cap(), 0).verdict).toBe('cupboard');
    expect(judgeDoor(door(), false, cap(), -0.9)).toMatchObject({ verdict: 'cupboard', why: 'It starts 0.9 m above the floor.' });
    // a hatch in the wall is an opening, and still no way through
    expect(judgeDoor(door(), true, cap(), -0.9).verdict).toBe('cupboard');
  });

  it('what the scan saw through it decides when it was open', () => {
    expect(judgeDoor(door({ isOpen: true, beyondM: 2.4 }), false, cap(), 0).verdict).toBe('door');
    expect(judgeDoor(door({ isOpen: true, beyondM: 0.5 }), false, cap(), 0).verdict).toBe('cupboard');
    expect(judgeDoor(door({ isOpen: false, beyondM: 0.5 }), false, cap(), 0).verdict).toBe('ask');
  });

  it('a person outranks every rule, and walking through outranks the cupboard rules', () => {
    const low = door({ h: 1.4 });
    expect(judgeDoor(low, false, cap({ marks: [{ kind: 'walked', at: [0, 1, 0] }] }), 0).verdict).toBe('door');
    expect(judgeDoor(low, false, cap({ marks: [{ kind: 'exit', at: [0.2, 1, 0.1] }] }), 0).verdict).toBe('door');
    expect(judgeDoor(door({ beyondM: 3 }), false, cap({ marks: [{ kind: 'cupboard', at: [0, 1, 0] }] }), 0).verdict).toBe('cupboard');
    // a mark on another doorway says nothing about this one
    expect(judgeDoor(door(), false, cap({ marks: [{ kind: 'exit', at: [2, 1, 0] }] }), 0).verdict).toBe('ask');
    // the answer at the review is the last word
    expect(judgeDoor(door(), false, cap({ marks: [{ kind: 'exit', at: [0, 1, 0] }], answers: { d: 'none' } }), 0).verdict).toBe('cupboard');
  });

  it('in a plan: the door between two scanned rooms is certain, the shut outer one is asked about, and a "no" removes the way out', () => {
    const c = fixture('flat-two-rooms');
    const { plan, report } = convertCapture(c);
    const outer = report.doorChecks.find((d) => d.isExit)!, inner = report.doorChecks.find((d) => !d.isExit)!;
    expect(outer.verdict).toBe('ask');
    expect(inner.verdict).toBe('door');
    expect(plan.doors).toHaveLength(2);
    const no = convertCapture({ ...c, answers: { [outer.id]: 'none' } });
    expect(no.plan.doors.map((d) => d.id)).toEqual([inner.id]);
    expect(no.report.doorChecks.find((d) => d.id === outer.id)!.verdict).toBe('cupboard');
    // the answer is kept with the plan: drawing it again from the scan does not bring the cupboard back as a way out
    const again = convertCapture(parseCapture(JSON.parse(no.plan.scanEvidence!)));
    expect(again.plan.doors.map((d) => d.id)).toEqual([inner.id]);
    expect(wallMeasured(no.plan, no.plan.wallSegments![0]!.id)).toBe(true);
  });

  it('a cupboard against the outer wall that RoomPlan took for a door is never a way out', () => {
    const c = fixture('flat-two-rooms');
    const outer = convertCapture(c).report.doorChecks.find((d) => d.isExit)!;
    const d = c.doors.find((x) => x.id === outer.id)!;
    const cupboard: RPObject = { id: 'almirah', category: 'storage', w: 1, h: 1.9, d: 0.5, t: [...d.t], story: 0 };
    const { plan, report } = convertCapture({ ...c, objects: [...c.objects, cupboard] });
    expect(plan.doors.some((x) => x.isExit)).toBe(false);
    expect(report.doorChecks.find((x) => x.id === outer.id)).toMatchObject({ verdict: 'cupboard', why: 'A cupboard stands in it.' });
  });

  it('furniture keeps the height it was measured at', () => {
    const { plan } = convertCapture(fixture('flat-two-rooms'));
    expect(Object.fromEntries(plan.obstacleLabels!.map((l, k) => [l, plan.obstacleHeights![k]]))).toMatchObject({ Bed: 0.5, 'Storage cabinet': 2, Table: 0.75 });
    expect(readScan(JSON.parse(plan.scanEvidence!)).objects).toHaveLength(5);
  });
});
