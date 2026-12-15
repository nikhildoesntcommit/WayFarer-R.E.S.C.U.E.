import { describe, expect, it } from 'vitest';
import { RoomPlanFormatError } from '../capture';
import { capturePlanes } from '../planes';
import { CAMERA_METHOD, convertCapture, readScan } from '../convert';
import { polygonArea } from '../../../utils/geo';
import { buildModel } from '../../../view3d/geometry';

// SYNTHETIC scans as the app writes them on a phone without LiDAR: a 5 x 4 m room, x across and z down, the floor at -1.4
const Y = -1.4;
type P = [number, number];
const c3 = (p: P) => [p[0], Y, p[1]];
/** an upright surface from a to b, from y0 to y1 above the floor */
const wall = (id: string, a: P, b: P, kind = 'wall', y0 = 0.2, y1 = 2.4) => {
  const w = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / w, (b[1] - a[1]) / w] as const;
  return { id, kind, vertical: true, w, h: y1 - y0, t: [u[0], 0, u[1], 0, 0, 1, 0, 0, -u[1], 0, u[0], 0, (a[0] + b[0]) / 2, Y + (y0 + y1) / 2, (a[1] + b[1]) / 2, 1] };
};
const level = (id: string, kind: string, c: P, w: number, d: number, y: number) => ({ id, kind, vertical: false, w, h: d, t: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, c[0], Y + y, c[1], 1] });
const file = (p: Record<string, unknown> = {}) => ({ format: 'wayfarer-planes', version: 1, capturedAt: 1, device: 'Synthetic', floorY: Y, planes: [], rooms: [], doors: [], ...p });
const NO_DOOR = [expect.stringMatching(/has no door/)]; // the outline closed, and nothing else wrong
const ROOM: P[] = [[0, 0], [5, 0], [5, 4], [0, 4]];
/** the corners as a hand puts them: each up to 8 cm out */
const TAPPED: P[] = [[0.06, -0.05], [4.93, 0.07], [5.08, 3.94], [-0.07, 4.06]];
const WALLS = [wall('n', [0.5, 0], [4.2, 0]), wall('e', [5, 0.6], [5, 3.4]), wall('s', [4.4, 4], [1, 4]), wall('w', [0, 3.5], [0, 0.4])];

describe('a scan without LiDAR', () => {
  it('marked corners alone make the room', () => {
    const { plan, report } = convertCapture(readScan(file({ rooms: [ROOM.map(c3)] })));
    expect(report).toMatchObject({ rooms: 1, walls: 4, issues: NO_DOOR });
    // the marked lines are the inner faces; the plan's walls are centred half a wall (10 cm) further out
    expect(polygonArea(plan.wallSegments!.map((s) => s.a))).toBeCloseTo(5.2 * 4.2, 1);
    expect(plan.scanInfo).toMatchObject({ method: CAMERA_METHOD, sensor: 'rays' });
    expect(plan.scanInfo!.note).toContain('no LiDAR');
    // no ceiling was seen: no height is claimed
    expect(plan.container!.heightM).toBeUndefined();
    expect(buildModel(plan).assumed.levelHeight).toBe(true);
  });

  it('walls ARKit found correct corners marked a few centimetres out', () => {
    const tapped = capturePlanes(file({ rooms: [TAPPED.map(c3)] })), fitted = capturePlanes(file({ rooms: [TAPPED.map(c3)], planes: WALLS }));
    const worst = (c: typeof tapped) => Math.max(...c.rooms[0]!.floor!.map((p, i) => Math.hypot(p[0] - ROOM[i]![0], p[2] - ROOM[i]![1])));
    expect(worst(tapped)).toBeGreaterThan(0.07);
    expect(worst(fitted)).toBeLessThan(0.001);
  });

  it('with no corners marked, the walls found are carried on to where they meet', () => {
    const { plan, report } = convertCapture(readScan(file({ planes: [...WALLS, level('c', 'ceiling', [2.5, 2], 3, 2, 2.8)] })));
    expect(report).toMatchObject({ walls: 4, issues: NO_DOOR });
    // every wall runs the full side of the room, centre line to centre line
    expect(plan.wallSegments!.map((s) => Math.round(Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) * 100)).sort()).toEqual([420, 420, 520, 520]);
    expect(plan.container!.heightM).toBeCloseTo(2.8, 2);
  });

  it('a marked way out is certain; a door ARKit found by itself is asked about', () => {
    const { plan, report } = convertCapture(readScan(file({
      rooms: [ROOM.map(c3)], planes: [...WALLS, wall('arkit-door', [0, 2.6], [0, 1.8], 'door', 0.1, 1.5)],
      doors: [{ id: 'A1', a: c3([2, 4.03]), b: c3([2.95, 3.98]), exit: true }],
    })));
    expect(plan.doors).toHaveLength(2);
    expect(report.doorChecks.find((d) => d.id === 'a1')).toMatchObject({ verdict: 'door', isExit: true });
    expect(plan.doors.find((d) => d.id === 'a1')!.widthM).toBeCloseTo(0.95, 2);
    expect(report.doorChecks.find((d) => d.id === 'arkit-door')).toMatchObject({ verdict: 'ask', isExit: true });
  });

  it('furniture becomes rough blocks: a table to its top, a cupboard from its front back to the wall; its door is no way out', () => {
    const { plan, report } = convertCapture(readScan(file({
      rooms: [ROOM.map(c3)],
      planes: [...WALLS, level('t', 'table', [2.5, 2], 1.4, 0.8, 0.74), level('s', 'seat', [1, 2.4], 0.45, 0.45, 0.46), level('f', 'floor', [2.5, 2], 4, 3, 0),
        wall('front', [3.2, 0.5], [4.4, 0.5], 'none', 0.1, 1.9), wall('leaf', [3.4, 0.5], [4.2, 0.5], 'door', 0.1, 1.8)],
    })));
    const blocks = plan.obstacleLabels!.map((l, k) => [l, plan.obstacleHeights![k], Math.round(polygonArea(plan.obstaclesWorld[k]!) * 100) / 100]);
    expect(blocks).toEqual([['Storage cabinet', 1.9, 0.6], ['Table', 0.74, 1.12], ['Chair', 0.46, 0.2]]);
    expect(plan.doors).toHaveLength(0);
    expect(report.doorChecks).toEqual([expect.objectContaining({ id: 'leaf', verdict: 'cupboard' })]);
  });

  it('says in words what was missing', () => {
    expect(() => capturePlanes(file({ floorY: undefined }))).toThrow(/did not find the floor/);
    expect(() => capturePlanes(file({ planes: WALLS.slice(0, 2) }))).toThrow(/mark each corner/);
    expect(() => capturePlanes({ ...file(), version: 2 })).toThrow(RoomPlanFormatError);
  });
});
