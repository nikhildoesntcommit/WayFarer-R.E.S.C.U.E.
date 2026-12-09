import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCapture, RoomPlanFormatError, storiesOf, type RoomPlanCapture } from '../capture';
import { convertCapture, joinWalls, mergeFaces, SPACE_METHOD } from '../convert';
import { parsePlanFile, planFileText } from '../../../model/load';
import { dist, polygonArea } from '../../../utils/geo';
import { buildModel } from '../../../view3d/geometry';

// SYNTHETIC captures (fixtures/make.ts), in the format the plug-in writes; recordings from a phone join them later
const fixture = (name: string): RoomPlanCapture => parseCapture(JSON.parse(readFileSync(join(__dirname, 'fixtures', `${name}.json`), 'utf8')));
const NAMES = ['single-room-ios16', 'flat-two-rooms', 'office-two-faces'];

/** the whole capture turned about the vertical and moved, as another session's world frame would be */
function turned(cap: RoomPlanCapture, deg: number, dx: number, dz: number): RoomPlanCapture {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const rx = (x: number, z: number) => x * c - z * s, rz = (x: number, z: number) => x * s + z * c;
  const t = (m: number[]) => {
    const o = [...m];
    for (const k of [0, 4, 8]) { o[k] = rx(m[k]!, m[k + 2]!); o[k + 2] = rz(m[k]!, m[k + 2]!); }
    o[12] = rx(m[12]!, m[14]!) + dx; o[14] = rz(m[12]!, m[14]!) + dz;
    return o;
  };
  const surf = <S extends { t: number[] }>(l: S[]) => l.map((x) => ({ ...x, t: t(x.t) }));
  return {
    ...cap,
    rooms: cap.rooms.map((r) => ({ ...r, ...(r.floor ? { floor: r.floor.map(([x, y, z]) => [rx(x, z) + dx, y, rz(x, z) + dz] as [number, number, number]) } : {}) })),
    walls: surf(cap.walls), doors: surf(cap.doors), windows: surf(cap.windows), openings: surf(cap.openings), objects: surf(cap.objects),
  };
}

const lengths = (cap: RoomPlanCapture) => convertCapture(cap).plan.wallSegments!.map((s) => Math.round(dist(s.a, s.b) * 100)).sort((a, b) => a - b);

describe('RoomPlan capture file (SCAN-23)', () => {
  it('reads the format, keeps ids (lower case) and refuses what is not a capture', () => {
    const raw = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'flat-two-rooms.json'), 'utf8'));
    expect(raw.walls[0].id).toMatch(/[A-F]/); // RoomPlan writes UUIDs in capitals
    const cap = parseCapture(raw);
    expect(cap.walls[0]!.id).toBe(raw.walls[0].id.toLowerCase());
    expect(cap.rooms.map((r) => r.label)).toEqual(['livingRoom', 'bedroom']);
    expect(() => parseCapture({})).toThrow(RoomPlanFormatError);
    expect(() => parseCapture({ ...raw, version: 2 })).toThrow(/format 2/);
    expect(() => parseCapture({ ...raw, walls: [] })).toThrow(/no walls/);
    expect(() => parseCapture({ ...raw, walls: [{ ...raw.walls[0], t: [1, 2, 3] }] })).toThrow(/position/);
    expect(() => parseCapture({ ...raw, walls: [{ ...raw.walls[0], id: 'a b' }] })).toThrow(/id/);
    expect(() => parseCapture({ ...raw, walls: [{ ...raw.walls[0], w: Number.NaN }] })).toThrow(/size/);
  });

  it('lists the floors of a capture', () => {
    expect(storiesOf(fixture('office-two-faces'))).toEqual([{ story: 0, rooms: 2, walls: 8 }, { story: 1, rooms: 1, walls: 4 }]);
  });
});

describe('RoomPlan capture -> plan (SCAN-23)', () => {
  for (const name of NAMES) {
    it(`${name}: closed walls, no open drawing issues, RoomPlan's ids kept, valid as a project file`, () => {
      const cap = fixture(name);
      const { plan, report } = convertCapture(cap);
      expect(report.issues).toEqual([]);
      expect(report.dropped).toEqual([]);
      expect(plan.buildingPerimeterWorld.length).toBeGreaterThanOrEqual(4);
      const ids = new Set([...cap.walls, ...cap.doors, ...cap.openings, ...cap.windows, ...cap.objects].map((x) => x.id));
      for (const s of plan.wallSegments!) expect(ids.has(s.id)).toBe(true);
      for (const d of plan.doors) expect(ids.has(d.id)).toBe(true);
      for (const w of plan.windows ?? []) expect(ids.has(w.id)).toBe(true);
      for (const o of plan.obstacleIds ?? []) expect(ids.has(o)).toBe(true);
      expect((plan.rooms ?? []).map((r) => r.id)).toEqual(cap.rooms.filter((r) => r.story === report.story).map((r) => r.id));
      expect(plan.doors.filter((d) => d.isExit)).toHaveLength(1);
      expect(plan.scanInfo).toMatchObject({ method: SPACE_METHOD, sensor: 'depth', measuredFace: 'inner' });
      expect(plan.scanInfo!.note).toMatch(/^Measured by device scan/);
      expect(plan.origin).toBe('scan');
      // the file round trip changes nothing
      const again = parsePlanFile(planFileText(plan)).plan;
      expect(again.wallSegments).toEqual(plan.wallSegments);
      expect(again.doors).toEqual(plan.doors);
      // it can be drawn in 3-D, at the scanned height
      const model = buildModel(plan);
      expect(model.assumed.levelHeight).toBeFalsy();
      expect(model.openings.length).toBe(plan.doors.length + (plan.windows?.length ?? 0));
    });

    it(`${name}: the same plan from the same capture in another world frame`, () => {
      const cap = fixture(name);
      expect(lengths(turned(cap, 137, 12.5, -40))).toEqual(lengths(cap));
      const a = convertCapture(cap).plan, b = convertCapture(turned(cap, -71, -3, 8)).plan;
      // the outline is traced on a grid, so it can differ by a few cells' worth
      expect(Math.abs(polygonArea(b.buildingPerimeterWorld) / polygonArea(a.buildingPerimeterWorld) - 1)).toBeLessThan(0.01);
    });

    it(`${name}: converting twice gives the same plan`, () => {
      const a = convertCapture(fixture(name)).plan, b = convertCapture(fixture(name)).plan;
      for (const k of ['wallSegments', 'doors', 'windows', 'obstaclesWorld', 'obstacleLabels', 'obstacleIds', 'zones', 'rooms', 'buildingPerimeterWorld'] as const) expect(b[k]).toEqual(a[k]);
    });
  }

  it('one room without floor outlines (iOS 16): the room measured is the room drawn, with its height, door and window', () => {
    const { plan, report } = convertCapture(fixture('single-room-ios16'));
    expect(report).toMatchObject({ rooms: 0, walls: 4, doors: 1, windows: 1, furniture: 4 });
    // the inner faces measured, 5.2 x 4.1 m, stand half a wall inside the centre lines
    const centre = plan.wallSegments!.map((s) => s.a);
    const inner = polygonArea(centre) - 0.2 * (5.2 + 4.1) * 2 * 0.5 - 4 * 0.01;
    expect(inner).toBeGreaterThan(5.2 * 4.1 * 0.97);
    expect(inner).toBeLessThan(5.2 * 4.1 * 1.03);
    expect(plan.container!.heightM).toBe(2.6);
    expect(plan.windows![0]!.sillM).toBeCloseTo(0.9, 1);
    expect(plan.doors[0]!.widthM).toBeCloseTo(0.92, 2);
    expect(plan.obstacleLabels).toEqual(['Table', 'Chair', 'Chair', 'Sofa']);
    expect(report.assumed.join(' ')).toMatch(/no floor outlines/);
  });

  it('two rooms merged by StructureBuilder: the shared wall stays centred, rooms keep their names and heights', () => {
    const cap = fixture('flat-two-rooms');
    const { plan, report } = convertCapture(cap);
    expect(report).toMatchObject({ rooms: 2, walls: 7, doors: 2, windows: 2, furniture: 5 });
    expect(plan.rooms!.map((r) => [r.label, r.heightM])).toEqual([['Living room', 2.7], ['Bedroom', 2.7]]);
    const mid = cap.walls[cap.walls.length - 1]!.id;
    const inner = plan.doors.find((d) => d.wallId === mid)!;
    expect(inner.isExit).toBe(false);
    expect(plan.doors.find((d) => d.wallId !== mid)!.isExit).toBe(true);
    // the 12 cm partition was measured on its centre: the two rooms' floors are 6.0 and 4.0 m wide either side of it
    const s = plan.wallSegments!.find((w) => w.id === mid)!;
    const west = plan.wallSegments!.find((w) => w.id === cap.walls[1]!.id)!;
    const east = plan.wallSegments!.find((w) => w.id === cap.walls[4]!.id)!;
    const across = (w: typeof s) => (w.a.x + w.b.x) / 2;
    expect(across(s) - across(west) - 0.1).toBeCloseTo(6.06, 1);
    expect(across(east) - across(s) - 0.1).toBeCloseTo(4.06, 1);
    expect(plan.windows!.map((w) => w.sillM)).toEqual([0.9, 1]);
  });

  it('a partition captured from both rooms is drawn once, its doorway counted once; stairs slow people; other floors are listed', () => {
    const cap = fixture('office-two-faces');
    const { plan, report } = convertCapture(cap);
    expect(report).toMatchObject({ walls: 7, doors: 2, stairs: 1, furniture: 2 });
    expect(report.otherStories).toEqual([{ story: 1, rooms: 1, walls: 4 }]);
    expect(report.assumed.join(' ')).toMatch(/seen from both sides drawn once.*doorway\(s\) seen from both sides counted once.*other floor/s);
    expect(plan.zones).toEqual([expect.objectContaining({ kind: 'stairs', speedFactor: 0.5 })]);
    expect(plan.doors.find((d) => d.doorType === 'opening')!.isExit).toBe(true);
    const up = convertCapture(cap, { story: 1 });
    expect(up.report).toMatchObject({ story: 1, rooms: 1, walls: 4, doors: 0 });
  });

  it('furniture can be left out', () => {
    const { plan, report } = convertCapture(fixture('flat-two-rooms'), { furniture: false });
    expect(plan.obstaclesWorld).toEqual([]);
    expect(report.furniture).toBe(0);
  });
});

describe('repair of RoomPlan walls (SCAN-23)', () => {
  it('joins ends a few centimetres apart into corners and T-junctions, and leaves walls far apart alone', () => {
    const segs = [
      { a: { x: 0.03, y: 0 }, b: { x: 4.02, y: 0.01 } }, // south
      { a: { x: 4, y: 0.05 }, b: { x: 3.98, y: 3 } }, // east
      { a: { x: 2, y: 0.08 }, b: { x: 2, y: 2.9 } }, // a partition stopping 8 cm short of the south wall
      { a: { x: 10, y: 10 }, b: { x: 12, y: 10 } }, // far away
    ];
    const moved = joinWalls(segs);
    expect(moved).toBe(3);
    expect(segs[0]!.b).toEqual(segs[1]!.a);
    expect(segs[2]!.a.y).toBeCloseTo(0.005, 2);
    expect(segs[3]!.a).toEqual({ x: 10, y: 10 });
  });

  it('merges two faces of one wall, keeping the longer one\'s id; leaves parallel walls a corridor apart', () => {
    const { segs, alias } = mergeFaces([
      { id: 'a', a: { x: 0, y: 0 }, b: { x: 4, y: 0 }, room: 'r1' },
      { id: 'b', a: { x: 3.9, y: 0.14 }, b: { x: 0.1, y: 0.14 }, room: 'r2' },
      { id: 'c', a: { x: 0, y: 1.5 }, b: { x: 4, y: 1.5 }, room: 'r2' },
    ]);
    expect(segs.map((s) => s.id)).toEqual(['a', 'c']);
    expect(alias.get('b')).toBe('a');
    expect(segs[0]!.a.y).toBeCloseTo(0.07, 5);
    expect(segs[0]!.room).toBeUndefined();
  });
});
