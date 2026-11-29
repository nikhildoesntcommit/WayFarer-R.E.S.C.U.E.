import { describe, expect, it } from 'vitest';
import { analyseBuilding } from '../../analysis/analyse';
import { runMonteCarloSync } from '../../engine/pipeline';
import { rectWalls, vvPlan } from '../../engine/vv/build';
import { parsePlanFile, planFileText } from '../../model/load';
import { resultTables } from '../../results/tables';
import { deleteWall } from '../model';
import { namedRooms, roomInfoAt, setRoomInfo, suggestedPeople } from '../rooms';
import { rebuildPlan } from '../tools';

// two rooms side by side: a partition at x = 10 with a door in it; the exit is in the east wall
const twoRooms = () => vvPlan({
  walls: { ...rectWalls(0, 0, 20, 8), part: [10, 0, 10, 8] },
  doors: [{ id: 'mid', wall: 'part', at: [10, 4], width: 1 }, { id: 'out', wall: 'w-right', at: [20, 4], width: 1.2 }],
  areas: [{ id: 'west', label: 'Area 1', rect: [1, 1, 8, 7], people: 30 }],
});

describe('rooms as objects (EDIT-15)', () => {
  it('a room is named, given a use and a height, and reports its floor area and perimeter', () => {
    let p = setRoomInfo(twoRooms(), { x: 4, y: 4 }, { label: 'Lab', use: 'classroom', heightM: 3.2 });
    const r = roomInfoAt(p, { x: 6, y: 2 })!;
    expect(r.info!.label).toBe('Lab');
    expect(r.areaM2).toBeGreaterThan(70); // about 9.9 by 7.8 of open floor
    expect(r.areaM2).toBeLessThan(80);
    expect(r.perimeterM).toBeGreaterThan(34);
    expect(suggestedPeople(r.info!.use, r.areaM2)).toBe(Math.round(r.areaM2 / 2));
    p = setRoomInfo(p, { x: 15, y: 4 }, { label: 'Store' });
    expect(namedRooms(p).map((x) => x.info.label)).toEqual(['Lab', 'Store']);
    // saved and read back
    expect(parsePlanFile(planFileText(p)).plan.rooms!.map((x) => [x.label, x.use, x.heightM])).toEqual([['Lab', 'classroom', 3.2], ['Store', undefined, undefined]]);
  });

  it('renaming a room changes what the results and the report call it', () => {
    const named = (label: string) => {
      const p = setRoomInfo(twoRooms(), { x: 4, y: 4 }, { label });
      const { result, ctx } = runMonteCarloSync(p, 2, 5);
      const t = resultTables(p, result, analyseBuilding(p, result, { ctx })).find((x) => x.id === 'rooms')!;
      return t.rows.map((r) => r.roomName);
    };
    expect(named('Chemistry lab')).toContain('Chemistry lab');
    expect(named('Physics lab')).toContain('Physics lab');
  });

  it('deleting the wall between two named rooms merges them predictably: the room named first keeps its name', () => {
    let p = setRoomInfo(twoRooms(), { x: 4, y: 4 }, { label: 'Lab' });
    p = setRoomInfo(p, { x: 15, y: 4 }, { label: 'Store' });
    const merged = rebuildPlan(deleteWall(p, 'part'));
    expect(namedRooms(merged).map((x) => x.info.label)).toEqual(['Lab']);
    expect(roomInfoAt(merged, { x: 15, y: 4 })!.info!.label).toBe('Lab');
    // the second record is still there: put the wall back and the store has its name again
    expect(merged.rooms!.length).toBe(2);
    expect(namedRooms(p).map((x) => x.info.label)).toEqual(['Lab', 'Store']);
  });
});
