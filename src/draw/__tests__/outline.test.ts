import { describe, expect, it } from 'vitest';
import { emptyPlan as blank } from '../tools';
const emptyPlan = () => blank('Test', 'draw');
import { addDoorByNumbers, addRoomByNumbers, doorText, outlineRooms, sideOf, wallText } from '../outline';

describe('the plan as words, edited by numbers (EDIT-21)', () => {
  it('a room and a door added by numbers make a building with a way out; each is described in words', () => {
    let p = addRoomByNumbers(emptyPlan(), 0, 0, 12, 8);
    if (typeof p === 'string') throw new Error(p);
    expect(p.wallSegments!.length).toBe(4);
    const east = p.wallSegments!.find((w) => sideOf(p as never, w) === 'east')!;
    expect(east).toBeDefined();
    expect(wallText(p, east, p.wallSegments!.indexOf(east))).toMatch(/east side, 8\.0 m/);
    const q = addDoorByNumbers(p, east.id, 4, 1.2);
    if (typeof q === 'string') throw new Error(q);
    expect(q.doors.length).toBe(1);
    expect(q.doors[0]!.isExit).toBe(true);
    expect(doorText(q, q.doors[0]!, 0)).toMatch(/^Exit 1, 1\.20 m wide, in wall \d, 4\.0 m from its start, leads outside$/);
    const rooms = outlineRooms(q);
    expect(rooms.length).toBe(1);
    expect(rooms[0]!.doors).toBe(1);
    // a second room beside it shares the wall, and is a second room
    p = addRoomByNumbers(q, 12, 0, 6, 8);
    if (typeof p === 'string') throw new Error(p);
    expect(outlineRooms(p).length).toBe(2);
  });

  it('impossible numbers are refused in words', () => {
    expect(addRoomByNumbers(emptyPlan(), 0, 0, 0.2, 8)).toMatch(/at least 0\.5 m/);
    const p = addRoomByNumbers(emptyPlan(), 0, 0, 3, 3) as ReturnType<typeof emptyPlan>;
    expect(addDoorByNumbers(p, p.wallSegments![0]!.id, 1, 5)).toMatch(/only 3\.0 m long/);
    expect(addDoorByNumbers(p, 'nope', 1, 1)).toBe('Choose a wall.');
  });
});
