import { describe, expect, it } from 'vitest';
import { SNAP_TOGGLES } from '../snap';
import { emptyPlan } from '../tools';
import type { Plan } from '../../types';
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

describe('snapping, extended (EDIT-13)', () => {
  const o = { scale: 40, grid: 0.25, angle: true };
  const withWalls = (walls: [number, number, number, number][]): Plan => {
    let p = emptyPlan('snap', 'draw');
    p = addWalls(p, walls.map(([ax, ay, bx, by], i) => ({ id: `s${i}`, a: { x: ax, y: ay }, b: { x: bx, y: by } })));
    return p;
  };
  // a wall at about 30 degrees, 5 m long, starting at the origin
  const c30 = Math.cos(Math.PI / 6);
  const s30 = Math.sin(Math.PI / 6);
  const slant = withWalls([[0, 0, 5 * c30, 5 * s30]]);

  it('the crossing of two walls', () => {
    const r = snapPoint(withWalls([[0, 0, 6, 0], [3, -2, 3, 2]]), { x: 3.08, y: 0.07 }, { ...o, off: { corners: true, midpoints: true } });
    expect(r.kind).toBe('intersection');
    expect(r.p.x).toBeCloseTo(3, 9);
    expect(r.p.y).toBeCloseTo(0, 9);
  });

  it('perpendicular and parallel to a wall at any angle', () => {
    const from = { x: 2 * c30, y: 2 * s30 }; // on the slanted wall
    const perp = snapPoint(slant, { x: from.x - 1.5 * s30 + 0.03, y: from.y + 1.5 * c30 + 0.02 }, { ...o, from, off: { walls: true } });
    expect(perp.kind).toBe('perpendicular');
    const v = { x: perp.p.x - from.x, y: perp.p.y - from.y };
    expect(v.x * c30 + v.y * s30).toBeCloseTo(0, 9); // at right angles to the wall
    const par = snapPoint(slant, { x: 1 + 3 * c30 + 0.04, y: 1.5 + 3 * s30 - 0.03 }, { ...o, from: { x: 1, y: 1.5 } });
    expect(par.kind).toBe('parallel');
    expect(par.angleDeg).toBeCloseTo(30, 9);
  });

  it('a length equal to another wall’s', () => {
    const plan = withWalls([[0, 0, 3.7, 0]]);
    const r = snapPoint(plan, { x: 10.05, y: 3.69 }, { ...o, from: { x: 10, y: 0 } });
    expect(r.kind).toBe('angle');
    expect(r.equalLength).toBeCloseTo(3.7, 9);
    expect(r.p.y).toBeCloseTo(3.7, 9);
  });

  it('the extension of a wall beyond its end', () => {
    const r = snapPoint(slant, { x: 7 * c30 + 0.02, y: 7 * s30 - 0.03 }, { ...o, grid: 0 });
    expect(r.kind).toBe('extension');
    expect(r.p.x * s30 - r.p.y * c30).toBeCloseTo(0, 9); // on the wall's line
  });

  it('a line found in the traced picture', () => {
    const line: [{ x: number; y: number }, { x: number; y: number }] = [{ x: 0, y: 7.3 }, { x: 10, y: 7.3 }];
    const r = snapPoint(withWalls([]), { x: 4.4, y: 7.27 }, { ...o, pictureLines: [line] });
    expect(r.kind).toBe('picture');
    expect(r.p.y).toBeCloseTo(7.3, 9);
  });

  it('every kind can be switched off, and with all off the point is where the pointer is', () => {
    const plan = withWalls([[0, 0, 6, 0], [3, -2, 3, 2]]);
    const off = Object.fromEntries(SNAP_TOGGLES.map((t) => [t.id, true]));
    const raw = { x: 3.03, y: 0.04 };
    expect(snapPoint(plan, raw, { ...o, off }).p).toEqual(raw);
    expect(snapPoint(plan, { x: 0.03, y: 0.02 }, { ...o, off: { corners: true } }).kind).not.toBe('vertex');
  });
});
