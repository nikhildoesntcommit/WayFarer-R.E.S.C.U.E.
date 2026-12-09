import { describe, expect, it } from 'vitest';
import type { WorldPoint } from '../../../types';
import { compareScan, judge, referenceOutline, REFERENCE_FORMAT, type FieldReference } from '../compare';

const ref = (walls: FieldReference['walls'], extra: Partial<FieldReference> = {}): FieldReference => ({ format: REFERENCE_FORMAT, version: 1, room: 'test', walls, ...extra });
/** a 6 x 4 m room, measured from A clockwise: A=(0,0) east 6 m, then south 4 m ... */
const rect = ref([{ lengthM: 6 }, { lengthM: 4 }, { lengthM: 6 }, { lengthM: 4 }], { doors: [{ wall: 0, fromCornerM: 1, widthM: 0.9 }], ceilingM: [2.8, 2.82], diagonals: [{ from: 0, to: 2, lengthM: Math.hypot(6, 4) }] });
const move = (pts: WorldPoint[], deg: number, dx: number, dy: number, k = 1): WorldPoint[] => {
  const t = (deg * Math.PI) / 180;
  return pts.map((p) => ({ x: k * (Math.cos(t) * p.x - Math.sin(t) * p.y) + dx, y: k * (Math.sin(t) * p.x + Math.cos(t) * p.y) + dy }));
};

describe('field comparison of a scan with hand measurements (SCAN-01)', () => {
  it('builds the measured outline from walls and corner angles, and checks it against the diagonals', () => {
    const o = referenceOutline(rect);
    expect(o.closureM).toBeLessThan(1e-9);
    expect(o.corners.map((p) => [Math.round(p.x * 1e6) / 1e6, Math.round(p.y * 1e6) / 1e6])).toEqual([[0, 0], [6, 0], [6, -4], [0, -4]]);
    const c = compareScan({ outline: o.corners, doors: [] }, rect);
    expect(c.reference.diagonals[0]!.fromWallsM).toBeCloseTo(c.reference.diagonals[0]!.measuredM, 9);
    expect(c.area.referenceM2).toBeCloseTo(24, 9);
    // an L: the fourth corner is an inside corner
    const L = referenceOutline(ref([{ lengthM: 6 }, { lengthM: 2 }, { lengthM: 3, cornerDeg: 270 }, { lengthM: 2 }, { lengthM: 3 }, { lengthM: 4 }]));
    expect(L.closureM).toBeLessThan(1e-9);
  });

  it('a perfect scan, anywhere and any way round, has no error', () => {
    const truth = referenceOutline(rect).corners;
    for (const [deg, dx, dy] of [[0, 0, 0], [37, 12, -3], [-120, -4, 9]] as const) {
      for (const outline of [move(truth, deg, dx, dy), [...move(truth, deg, dx, dy)].reverse(), [...move(truth, deg, dx, dy).slice(2), ...move(truth, deg, dx, dy).slice(0, 2)]]) {
        const c = compareScan({ outline, doors: [] }, rect);
        expect(Math.max(...c.corners.map((x) => x.errorM))).toBeLessThan(1e-6);
        expect(c.walls.map((w) => w.wall)).toEqual(['AB', 'BC', 'CD', 'DA']);
        for (const w of c.walls) expect(Math.abs(w.errorM)).toBeLessThan(1e-6);
        expect(c.area.relative).toBeCloseTo(0, 9);
      }
    }
  });

  it('measures a scale error on every wall and judges it against the targets', () => {
    const truth = referenceOutline(rect).corners;
    const noDoors = { ...rect, doors: [] };
    const c = compareScan({ outline: move(truth, 20, 3, 3, 1.015), doors: [] }, noDoors);
    const ab = c.walls.find((w) => w.wall === 'AB')!;
    expect(ab.scannedM).toBeCloseTo(6.09, 6);
    expect(ab.relative).toBeCloseTo(0.015, 6);
    expect(c.area.relative).toBeCloseTo(1.015 ** 2 - 1, 6);
    // 1.5 %: inside the depth target (2.5 %, area 3 % against 4 %), outside LiDAR (1 %)
    expect(judge(c, 'depth').met).toBe(true);
    expect(judge(c, 'lidar').met).toBe(false);
    expect(judge(c, 'lidar').reasons.join(' ')).toContain('walls outside the length tolerance');
    const far = compareScan({ outline: move(truth, 0, 0, 0, 1.06), doors: [] }, noDoors);
    expect(judge(far, 'no-ar').met).toBe(false);
  });

  it('finds doors, measures their width and position, and counts missed and invented ones', () => {
    const truth = referenceOutline(rect).corners;
    // door on AB: 1.0 to 1.9 m from A; scanned 3 cm too wide and 5 cm along, plus a doorway that is not there
    const door = { a: { x: 1.05, y: 0 }, b: { x: 1.98, y: 0 } };
    const fake = { a: { x: 6, y: -1 }, b: { x: 6, y: -2 } };
    const c = compareScan({ outline: move(truth, 90, 1, 1), doors: [door, fake].map((d) => ({ a: move([d.a], 90, 1, 1)[0]!, b: move([d.b], 90, 1, 1)[0]! })), ceilingM: 2.75 }, rect);
    expect(c.doors.found).toHaveLength(1);
    expect(c.doors.found[0]!.widthErrorM).toBeCloseTo(0.03, 6);
    expect(c.doors.found[0]!.positionErrorM).toBeCloseTo(0.065, 6);
    expect(c.doors.invented).toBe(1);
    expect(c.ceiling!.errorM).toBeCloseTo(2.75 - 2.81, 6);
    const none = compareScan({ outline: truth, doors: [] }, rect);
    expect(none.doors.missed).toEqual(['door on AB']);
  });

  it('a rectangle fits as well either way round: the doors decide which way it stands', () => {
    const truth = referenceOutline(rect).corners;
    const door = { a: { x: 1, y: 0 }, b: { x: 1.9, y: 0 } };
    for (const deg of [0, 180, 90 + 180]) {
      const c = compareScan({ outline: move(truth, deg, 5, 5), doors: [{ a: move([door.a], deg, 5, 5)[0]!, b: move([door.b], deg, 5, 5)[0]! }] }, rect);
      expect(c.doors.found).toHaveLength(1);
      expect(c.doors.found[0]!.positionErrorM).toBeCloseTo(0, 6);
    }
  });

  it('a scan that lost a corner still compares: the missing wall is named, the rest are measured', () => {
    const Lref = ref([{ lengthM: 6 }, { lengthM: 2 }, { lengthM: 3, cornerDeg: 270 }, { lengthM: 2 }, { lengthM: 3 }, { lengthM: 4 }]);
    const truth = referenceOutline(Lref).corners;
    // the inside corner D of the L was cut across: a straight wall from C to E
    const cut = truth.filter((_, i) => i !== 3);
    const c = compareScan({ outline: move(cut, 10, 2, 2), doors: [] }, Lref);
    expect(c.scannedCorners).toBe(5);
    expect(c.missingWalls).toEqual(expect.arrayContaining(['CD', 'DE']));
    expect(c.missingWalls.length).toBeGreaterThan(0);
    expect(c.walls.find((w) => w.wall === 'AB')!.errorM).toBeCloseTo(0, 6);
    expect(c.area.relative).toBeGreaterThan(0.1);
    expect(judge(c, 'depth').met).toBe(false);
  });

  it('measures how far the angle at each corner is from the measured one', () => {
    const Lref = ref([{ lengthM: 6 }, { lengthM: 2 }, { lengthM: 3, cornerDeg: 270 }, { lengthM: 2 }, { lengthM: 3 }, { lengthM: 4 }]);
    const truth = referenceOutline(Lref).corners;
    const exact = compareScan({ outline: move(truth, 33, 1, 2), doors: [] }, Lref);
    for (const c of exact.corners) expect(Math.abs(c.angleErrorDeg)).toBeLessThan(1e-6);
    // corner B pushed 10 cm out along the first wall: angles at A, B and C change
    const bent = truth.map((p, i) => (i === 1 ? { x: p.x + 0.1, y: p.y - 0.1 } : p));
    const c = compareScan({ outline: bent, doors: [] }, Lref);
    expect(Math.abs(c.corners.find((x) => x.corner === 'B')!.angleErrorDeg)).toBeGreaterThan(1);
    expect(c.corners.find((x) => x.corner === 'E')!.angleErrorDeg).toBeCloseTo(0, 6);
  });

  it('a mirror image is not mistaken for the room', () => {
    const Lref = ref([{ lengthM: 6 }, { lengthM: 2 }, { lengthM: 3, cornerDeg: 270 }, { lengthM: 2 }, { lengthM: 3 }, { lengthM: 4 }]);
    const truth = referenceOutline(Lref).corners;
    const mirrored = truth.map((p) => ({ x: -p.x, y: p.y }));
    const c = compareScan({ outline: mirrored, doors: [] }, Lref);
    expect(c.fit.rmsM).toBeGreaterThan(0.3);
  });
});
