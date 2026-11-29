import { describe, expect, it } from 'vitest';
import { runMonteCarloSync } from '../../engine/pipeline';
import { rectWalls, vvPlan } from '../../engine/vv/build';
import { parsePlanFile, planFileText } from '../../model/load';
import { deleteWall, moveWall, splitWall } from '../model';
import { dragDoorEnd, placeWindow, setDoorSpan, setWindowSpan, spanOf } from '../openings';
import { rebuildPlan } from '../tools';

const plan = () => vvPlan({
  walls: rectWalls(0, 0, 12, 8),
  doors: [{ id: 'd', wall: 'w-bottom', at: [6, 0], width: 1 }],
  areas: [{ rect: [1, 1, 11, 7], people: 20 }],
});

describe('openings as numbers (EDIT-14)', () => {
  it('a door is placed by its offset from the wall start and its width, and stays inside the wall', () => {
    let p = setDoorSpan(plan(), 'd', 2, 1.5);
    expect(spanOf(p, p.doors[0]!)).toMatchObject({ offsetM: 2, widthM: 1.5, wallM: 12 });
    p = setDoorSpan(p, 'd', 11.5, 1.5);
    expect(spanOf(p, p.doors[0]!)!.offsetM).toBeCloseTo(10.5, 9);
  });

  it('dragging one end resizes the door and the other end stays put', () => {
    const p = setDoorSpan(plan(), 'd', 5, 1);
    const q = dragDoorEnd(p, 'd', 'end', { x: 7.2, y: 0.3 });
    expect(spanOf(q, q.doors[0]!)).toMatchObject({ offsetM: 5, widthM: 2.2 });
    const tiny = dragDoorEnd(p, 'd', 'end', { x: 5.1, y: 0 });
    expect(spanOf(tiny, tiny.doors[0]!)!.widthM).toBeCloseTo(0.5, 9); // never narrower than half a metre
  });

  it('windows follow their wall when it moves or is split, and go when it is deleted', () => {
    let p = rebuildPlan(placeWindow(plan(), 'w-top', { x: 9, y: 8 }));
    expect(p.windows!.length).toBe(1);
    const before = spanOf(p, p.windows![0]!)!;
    p = rebuildPlan(moveWall(p, 'w-top', 0, 1));
    expect(p.windows![0]!.startWorld.y).toBeCloseTo(9, 6);
    expect(spanOf(p, p.windows![0]!)!.widthM).toBeCloseTo(before.widthM, 9);
    p = rebuildPlan(splitWall(p, 'w-top', { x: 6, y: 9 }, 'top-2'));
    expect(p.windows![0]!.wallId).toBe('w-top'); // the window is on the part the wall's id kept (from 12 to 6 is w-top: it runs right to left)
    p = rebuildPlan(setWindowSpan(p, p.windows![0]!.id, 1, 2));
    expect(spanOf(p, p.windows![0]!)!.widthM).toBeCloseTo(2, 9);
    expect(rebuildPlan(deleteWall(p, p.windows![0]!.wallId)).windows).toEqual([]);
  });

  it('a window is saved and read back, and is not a way out', () => {
    let p = rebuildPlan(placeWindow(plan(), 'w-right', { x: 12, y: 4 }, 2));
    p = { ...p, windows: p.windows!.map((w) => ({ ...w, sillM: 1.1 })) };
    const back = parsePlanFile(planFileText(p)).plan;
    expect(back.windows!.length).toBe(1);
    expect(back.windows![0]!.sillM).toBe(1.1);
    expect(back.windows![0]!.widthM).toBe(2);
    // with the only door removed, the window alone does not let anyone out
    const noDoor = rebuildPlan({ ...p, doors: [] });
    const { result } = runMonteCarloSync(noDoor, 2, 1);
    expect(result.evacuated).toBe(0);
  });
});
