import { describe, expect, it } from 'vitest';
import { makeRoomPlan } from '../../engine/__tests__/helpers';
import { twoRoomPlan } from '../../engine/__tests__/cases';
import { rebuildPlan } from '../tools';
import { addWalls, furnitureGrid, moveVertex, moveWall, rectangleWalls, roomAt, setWallLength, slideDoor, snapPoint, splitWall } from '../model';
import { buildSimContext } from '../../engine/agents';
import { validatePlan } from '../../marking/validation';
import { polygonArea } from '../../utils/geo';

const room = () => makeRoomPlan({ w: 10, h: 8, exits: [{ side: 'bottom', width: 1.2 }], clusters: [{ rect: [2, 2, 8, 6], people: 20 }] });

describe('snapping', () => {
  const plan = room();
  const o = { scale: 40, grid: 0.25, angle: true };
  it('lands on an existing corner, then a wall middle, then a point on a wall', () => {
    expect(snapPoint(plan, { x: 0.1, y: 0.12 }, o)).toMatchObject({ kind: 'vertex', p: { x: 0, y: 0 } });
    expect(snapPoint(plan, { x: 5.1, y: 0.1 }, o)).toMatchObject({ kind: 'midpoint', p: { x: 5, y: 0 } });
    const w = snapPoint(plan, { x: 3.13, y: 0.15 }, o);
    expect(w.kind).toBe('wall');
    expect(w.p.y).toBeCloseTo(0, 9);
    expect(w.p.x).toBeCloseTo(3.13, 9);
  });
  it('snaps a wall being drawn to a round angle with a length on the grid', () => {
    const r = snapPoint(plan, { x: 5.03, y: 4.07 }, { ...o, from: { x: 2, y: 4 } });
    expect(r.kind).toBe('angle');
    expect(r.p).toEqual({ x: 5, y: 4 });
    expect(r.angleDeg).toBe(0);
    const d = snapPoint(plan, { x: 4.1, y: 6.0 }, { ...o, from: { x: 2, y: 4 } });
    expect(d.angleDeg).toBe(45);
    expect(d.p.x - 2).toBeCloseTo(d.p.y - 4, 9);
  });
  it('lines up with another corner and otherwise falls on the grid', () => {
    const a = snapPoint(plan, { x: 4.37, y: 3.1 }, { ...o, angle: false });
    expect(a.p).toEqual({ x: 4.25, y: 3 });
    const b = snapPoint(plan, { x: 3.07, y: 5.6 }, { ...o, angle: false, from: { x: 3, y: 3.1 } });
    expect(b.kind).toBe('align');
    expect(b.p.x).toBe(3);
    expect(snapPoint(plan, { x: 10.08, y: 3.6 }, { ...o, angle: false }).kind).toBe('wall');
    expect(snapPoint(plan, { x: 4.37, y: 3.11 }, { scale: 40, grid: 0, angle: false }).p).toEqual({ x: 4.37, y: 3.11 });
  });
});

describe('wall edits', () => {
  it('moving a corner keeps the walls joined, the room closed and the door on its wall', () => {
    const p = rebuildPlan(moveVertex(room(), { x: 10, y: 0 }, { x: 12, y: 0 }));
    expect(validatePlan(p).perimeterClosed).toBe(true);
    const bottom = p.wallSegments!.find((s) => s.id === 'wall-bottom')!;
    const right = p.wallSegments!.find((s) => s.id === 'wall-right')!;
    expect(bottom.b).toEqual({ x: 12, y: 0 });
    expect(right.a).toEqual({ x: 12, y: 0 });
    const d = p.doors[0]!;
    expect(d.widthM).toBe(1.2);
    expect(d.startWorld.y).toBeCloseTo(0, 9);
    expect((d.startWorld.x + d.endWorld.x) / 2).toBeCloseTo(6, 6); // still half-way along the (longer) wall
    expect(d.isExit).toBe(true);
  });
  it('sliding a wall stretches its neighbours; an exact length can be typed', () => {
    const p = rebuildPlan(moveWall(room(), 'wall-top', 0, 2));
    expect(p.wallSegments!.find((s) => s.id === 'wall-right')!.b).toEqual({ x: 10, y: 10 });
    expect(polygonArea(p.buildingPerimeterWorld)).toBeGreaterThan(100);
    const q = rebuildPlan(setWallLength(room(), 'wall-bottom', 7.5));
    expect(q.wallSegments!.find((s) => s.id === 'wall-bottom')!.b.x).toBeCloseTo(7.5, 9);
    expect(q.wallSegments!.find((s) => s.id === 'wall-right')!.a.x).toBeCloseTo(7.5, 9);
    expect(validatePlan(q).perimeterClosed).toBe(true);
  });
  it('a door is dropped when its wall becomes shorter than the door, and slides only within its wall', () => {
    const short = rebuildPlan(setWallLength(room(), 'wall-bottom', 1.0));
    expect(short.doors.length).toBe(0);
    const slid = slideDoor(room(), 'exit-A', { x: 99, y: 0 });
    expect(slid.doors[0]!.endWorld.x).toBeCloseTo(10, 9);
    expect(slid.doors[0]!.startWorld.x).toBeCloseTo(8.8, 9);
  });
  it('splitting a wall keeps each door on the half it is in', () => {
    const p = splitWall(room(), 'wall-bottom', { x: 3, y: 0 }, 'wall-new');
    expect(p.wallSegments!.length).toBe(5);
    expect(p.doors[0]!.wallId).toBe('wall-new');
    expect(validatePlan(rebuildPlan(p)).perimeterClosed).toBe(true);
  });
  it('the room tool makes a closed room, and a second room can share a wall with the first', () => {
    let p = makeRoomPlan({ w: 6, h: 5, exits: [], clusters: [] });
    let n = 0;
    p = rebuildPlan(addWalls(p, rectangleWalls({ x: 6, y: 0 }, { x: 11, y: 5 }, () => `r-${n++}`)));
    expect(validatePlan(p).perimeterClosed).toBe(true);
    expect(p.wallSegments!.length).toBe(7); // the shared wall is not drawn twice
    expect(polygonArea(p.buildingPerimeterWorld)).toBeGreaterThan(55);
  });
});

describe('rooms and furniture', () => {
  it('finds the room around a point, bounded by walls and closed doors', () => {
    const plan = twoRoomPlan(0.9, 10);
    const left = roomAt(plan, { x: 4, y: 4 })!;
    const right = roomAt(plan, { x: 16, y: 4 })!;
    expect(left.areaM2).toBeGreaterThan(70);
    expect(left.areaM2).toBeLessThan(80);
    expect(Math.max(...left.polygon.map((q) => q.x))).toBeLessThan(10.2);
    expect(Math.min(...right.polygon.map((q) => q.x))).toBeGreaterThan(9.8);
    expect(roomAt(plan, { x: 50, y: 50 })).toBeNull();
  });
  it('rows of desks fit the box with equal aisles, and people have to walk round them', () => {
    const desks = furnitureGrid([{ x: 2, y: 2 }, { x: 8, y: 2 }, { x: 8, y: 6 }, { x: 2, y: 6 }], 3, 4, 1.2, 0.6);
    expect(desks.length).toBe(12);
    expect(furnitureGrid([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }, { x: 0, y: 1 }], 2, 4, 1.2, 0.6)).toEqual([]);
    const open = buildSimContext(room());
    const blocked = buildSimContext({ ...room(), obstaclesWorld: [[{ x: 1, y: 1.2 }, { x: 9, y: 1.2 }, { x: 9, y: 1.8 }, { x: 1, y: 1.8 }]] });
    const far = (ctx: typeof open) => Math.max(...ctx.clusters[0]!.cells.map((i) => ctx.hazards.epochs[0]!.T[0]![i]!));
    expect(far(blocked)).toBeGreaterThan(far(open) + 1); // the long counter in front of the door forces a detour
  });
});
