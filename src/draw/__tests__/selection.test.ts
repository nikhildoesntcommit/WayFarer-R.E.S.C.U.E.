import { describe, expect, it } from 'vitest';
import { rectWalls, vvPlan } from '../../engine/vv/build';
import type { Plan } from '../../types';
import { addObstacles, rectPoly } from '../model';
import {
  align, boxOf, copySelection, distribute, idsInBox, kindOf, mirror, pasteFragment, pointsOf, removeSelection, rotate, similarIds, translate,
} from '../selection';

const base = (): Plan => {
  let p = vvPlan({
    walls: { ...rectWalls(0, 0, 20, 10), part: [10, 0, 10, 10] },
    doors: [{ id: 'mid', wall: 'part', at: [10, 5], width: 1 }, { id: 'out', wall: 'w-right', at: [20, 5], width: 1.2 }],
    areas: [{ id: 'a1', rect: [1, 1, 4, 4], people: 10 }, { id: 'a2', rect: [12, 2, 16, 8], people: 20 }],
  });
  let n = 0;
  p = addObstacles(p, [rectPoly({ x: 2, y: 6 }, { x: 3, y: 7 }), rectPoly({ x: 5, y: 6 }, { x: 6, y: 8 }), rectPoly({ x: 7, y: 2 }, { x: 8.5, y: 3 })], 'desk', () => `ob-${n++}`);
  return p;
};
const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 9);

describe('selection operations (EDIT-10)', () => {
  it('knows what each id is, and selects all of a kind', () => {
    const p = base();
    expect(kindOf(p, 'part')).toBe('wall');
    expect(kindOf(p, 'mid')).toBe('door');
    expect(kindOf(p, 'obstacle-1')).toBe('obstacle');
    expect(kindOf(p, 'a2')).toBe('area');
    expect(kindOf(p, 'nothing')).toBeNull();
    expect(similarIds(p, 'obstacle-0')).toEqual(['obstacle-0', 'obstacle-1', 'obstacle-2']);
    expect(similarIds(p, 'mid')).toEqual(['mid']); // interior doors, not exits
  });

  it('box-select takes what lies wholly inside, from the layer in use', () => {
    const p = base();
    expect(idsInBox(p, { x: 1.5, y: 5.5 }, { x: 6.5, y: 8.5 }, 'draw').sort()).toEqual(['obstacle-0', 'obstacle-1']);
    expect(idsInBox(p, { x: 0.5, y: 0.5 }, { x: 17, y: 9 }, 'mark').sort()).toEqual(['a1', 'a2']);
  });

  it('moves any mix of objects, and the doors of moved walls go with them', () => {
    const p = translate(base(), ['part', 'obstacle-2', 'a1'], 1, 0.5);
    const wall = p.wallSegments!.find((s) => s.id === 'part')!;
    close(wall.a.x, 11); close(wall.a.y, 0.5);
    const door = p.doors.find((d) => d.id === 'mid')!;
    close(door.startWorld.x, 11);
    close(pointsOf(p, 'obstacle-2')[0]!.x, 8);
    close(pointsOf(p, 'a1')[0]!.x, 2);
    // nothing else moved
    expect(p.doors.find((d) => d.id === 'out')!.startWorld).toEqual(base().doors.find((d) => d.id === 'out')!.startWorld);
    expect(pointsOf(p, 'obstacle-0')).toEqual(pointsOf(base(), 'obstacle-0'));
  });

  it('four quarter turns and two mirrors bring a selection back exactly; one turn swaps width and depth', () => {
    const ids = ['obstacle-1', 'a2'];
    let p = base();
    const b0 = boxOf(p, ids)!;
    const one = boxOf(rotate(p, ['obstacle-1'], 90), ['obstacle-1'])!;
    close(one.maxX - one.minX, 2); close(one.maxY - one.minY, 1); // was 1 wide and 2 deep
    for (let k = 0; k < 4; k++) p = rotate(p, ids, 90);
    expect(boxOf(p, ids)).toEqual(b0);
    p = mirror(mirror(p, ids, 'x'), ids, 'x');
    expect(boxOf(p, ids)).toEqual(b0);
    const m = mirror(base(), ['obstacle-0', 'obstacle-1'], 'x');
    // mirrored left to right: the left desk is now where the right one was, as a mirror image
    close(boxOf(m, ['obstacle-0'])!.maxX, 6);
  });

  it('aligns on an edge and distributes evenly', () => {
    const ids = ['obstacle-0', 'obstacle-1', 'obstacle-2'];
    const left = align(base(), ids, 'left');
    for (const id of ids) close(boxOf(left, [id])!.minX, 2);
    const top = align(base(), ids, 'top');
    for (const id of ids) close(boxOf(top, [id])!.maxY, 8);
    const d = distribute(base(), ids, 'x');
    const cs = ids.map((id) => { const b = boxOf(d, [id])!; return (b.minX + b.maxX) / 2; }).sort((a, b) => a - b);
    close(cs[1]! - cs[0]!, cs[2]! - cs[1]!);
  });

  it('copy and paste make new objects with new ids, shifted; a wall comes with its door', () => {
    const p = base();
    let n = 0;
    const { plan: q, ids } = pasteFragment(p, copySelection(p, ['part', 'obstacle-0', 'a1']), 0.5, -0.5, (pre) => `${pre}-new${n++}`);
    expect(ids.length).toBe(3);
    expect(q.wallSegments!.length).toBe(p.wallSegments!.length + 1);
    expect(q.doors.length).toBe(p.doors.length + 1);
    const newDoor = q.doors[q.doors.length - 1]!;
    expect(newDoor.wallId).toBe(ids[0]);
    expect(q.obstaclesWorld.length).toBe(4);
    expect(q.obstacleLabels![3]).toBe('desk');
    expect(new Set([...q.clusters.map((c) => c.id)]).size).toBe(3);
    close(pointsOf(q, ids[1]!)[0]!.x, 2.5);
  });

  it('delete removes the selection, the doors of removed walls and what referred to them', () => {
    const p = { ...base(), hazards: [{ id: 'b', kind: 'blocked_exit' as const, activeAtSeconds: 10, doorId: 'mid' }] };
    const q = removeSelection(p, ['part', 'obstacle-1', 'a2']);
    expect(q.wallSegments!.some((s) => s.id === 'part')).toBe(false);
    expect(q.doors.map((d) => d.id)).toEqual(['out']);
    expect(q.hazards).toEqual([]);
    expect(q.obstaclesWorld.length).toBe(2);
    expect(q.obstacleIds!.length).toBe(2);
    expect(q.clusters.map((c) => c.id)).toEqual(['a1']);
  });
});
