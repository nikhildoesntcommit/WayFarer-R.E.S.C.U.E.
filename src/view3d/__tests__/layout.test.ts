import { describe, expect, it } from 'vitest';
import { emptyPlan } from '../../draw/tools';
import { drawingIssues } from '../../draw/liveChecks';
import { parsePlanFile, planFileText } from '../../model/load';
import type { Plan } from '../../types';
import { boundingBox, polygonArea } from '../../utils/geo';
import { addBlock, BLOCKS, copyFurniture, doorAt, firstRoom, furnitureSize, moveDoor, moveFurniture, raiseFurniture, removePicked, roomOnWall, sizeFurniture, turnFurniture, type Edit } from '../layout';

const ok = (e: Edit): Plan => { if ('problem' in e) throw new Error(e.problem); return e.plan; };
const why = (e: Edit): string => ('problem' in e ? e.problem : 'done');
const room = () => ok(firstRoom(emptyPlan('L', 'draw'), 6, 4));
const east = (p: Plan) => p.wallSegments!.find((s) => s.a.x > 6 && s.b.x > 6)!;

describe('the 3-D layout', () => {
  it('a room of the size typed, inside its walls', () => {
    const p = room();
    expect(p.wallSegments).toHaveLength(4);
    expect(polygonArea(p.wallSegments!.map((s) => s.a))).toBeCloseTo(6.2 * 4.2, 6);
    expect(why(firstRoom(emptyPlan('L', 'draw'), NaN, 4))).toMatch(/width and a depth/);
  });

  it('a room beyond a wall shares it; a door between is inside, a door in the outer wall is a way out', () => {
    let p = room();
    const shared = east(p).id;
    p = ok(roomOnWall(p, shared, 3));
    expect(p.wallSegments).toHaveLength(7);
    p = ok(doorAt(p, shared, { x: 6.2, y: 2 }));
    const far = p.wallSegments!.find((s) => s.a.x > 9 && s.b.x > 9)!;
    p = ok(doorAt(p, far.id, { x: far.a.x, y: 2 }, 1.2));
    expect(p.doors.map((d) => [d.wallId === shared, d.isExit])).toEqual([[true, false], [false, true]]);
    expect(drawingIssues(p)).toEqual([]);
    expect(why(roomOnWall(p, shared, 3))).toMatch(/both sides/);
    expect(why(doorAt(p, shared, { x: 6.2, y: 2.3 }))).toMatch(/already a door/);
    expect(parsePlanFile(planFileText(p)).plan.doors).toEqual(p.doors);
  });

  it('a door slides along its wall, no further than its end, and is widened about its middle', () => {
    let p = room();
    const w = east(p);
    p = ok(doorAt(p, w.id, { x: 6.2, y: 2 }));
    const id = p.doors[0]!.id, mid = (q: Plan) => (q.doors[0]!.startWorld.y + q.doors[0]!.endWorld.y) / 2;
    expect(mid(ok(moveDoor(p, id, { x: 7, y: 3 })))).toBeCloseTo(3, 2);
    expect(mid(ok(moveDoor(p, id, { x: 6.2, y: 40 })))).toBeCloseTo(4.2 - 0.5, 2);
    const wide = ok(moveDoor(p, id, null, 1.4));
    expect(wide.doors[0]!.widthM).toBeCloseTo(1.4, 6);
    expect(mid(wide)).toBeCloseTo(2, 2);
    expect(why(moveDoor(p, id, null, 0.4))).toMatch(/narrower/);
  });

  it('furniture blocks are added, moved, turned, raised, copied and deleted, and survive the file', () => {
    let p = room();
    const cupboard = BLOCKS.find((b) => b.label === 'Cupboard')!;
    expect(why(addBlock(emptyPlan('L', 'draw'), cupboard, { x: 0, y: 0 }))).toMatch(/Add a room/);
    p = ok(addBlock(p, cupboard, { x: 2, y: 2 }));
    const id = p.obstacleIds![0]!;
    p = ok(moveFurniture(p, id, 0.5, -0.25));
    expect(Math.min(...p.obstaclesWorld[0]!.map((q) => q.x))).toBeCloseTo(2, 6);
    p = ok(turnFurniture(p, id, 90));
    const xs = p.obstaclesWorld[0]!.map((q) => q.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(0.5, 6);
    p = ok(raiseFurniture(p, id, 0.1));
    p = ok(copyFurniture(p, id));
    expect(p.obstacleHeights).toEqual([2, 2]);
    expect(parsePlanFile(planFileText(p)).plan.obstacleHeights).toEqual([2, 2]);
    p = ok(removePicked(p, 'furniture', id));
    expect(p.obstaclesWorld).toHaveLength(1);
    expect(p.obstacleHeights).toEqual([2]);
    expect(p.obstacleIds).not.toContain(id);
  });

  it('a block put outside the building lands in the middle of it', () => {
    const p = ok(addBlock(room(), BLOCKS[0]!, { x: 50, y: 50 }));
    expect(Math.max(...p.obstaclesWorld[0]!.map((q) => q.x))).toBeLessThan(6);
  });

  it('pieces added at the same place stand side by side, off the walls and clear of the door', () => {
    let p = room();
    p = ok(doorAt(p, east(p).id, { x: 6.2, y: 2 }));
    for (const b of BLOCKS.slice(0, 6)) p = ok(addBlock(p, b, { x: 5.4, y: 2 }));
    const boxes = p.obstaclesWorld.map((o) => boundingBox(o));
    boxes.forEach((a, i) => {
      expect(a.minX).toBeGreaterThan(0.1); expect(a.maxX).toBeLessThan(6.1);
      expect(a.minY).toBeGreaterThan(0.1); expect(a.maxY).toBeLessThan(4.1);
      expect(a.maxX < 6.2 - 0.85 || a.maxY < 1.5 - 0.85 || a.minY > 2.5 + 0.85).toBe(true);
      for (const b of boxes.slice(i + 1)) expect(a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY).toBe(false);
    });
  });

  it('a turned piece keeps its own width and depth, and is resized about its middle', () => {
    let p = ok(addBlock(room(), BLOCKS[0]!, { x: 3, y: 2 }));
    const id = p.obstacleIds![0]!, middle = (q: Plan) => { const b = boundingBox(q.obstaclesWorld[0]!); return [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2]; };
    p = ok(turnFurniture(p, id, 45));
    expect(furnitureSize(p, id)).toMatchObject({ label: 'Table', h: 0.75 });
    expect(furnitureSize(p, id)!.w).toBeCloseTo(1.2, 6);
    const q = ok(sizeFurniture(p, id, 2, 0.5)), f = furnitureSize(q, id)!;
    expect([f.w, f.d]).toEqual([expect.closeTo(2, 6), expect.closeTo(0.5, 6)]);
    expect(middle(q)).toEqual(middle(p).map((v) => expect.closeTo(v, 6)));
    expect(why(sizeFurniture(p, id, 0, 1))).toMatch(/between/);
  });
});
