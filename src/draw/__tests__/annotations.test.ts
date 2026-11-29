import { describe, expect, it } from 'vitest';
import { runMonteCarloSync } from '../../engine/pipeline';
import { rectWalls, vvPlan } from '../../engine/vv/build';
import { parsePlanFile, planFileText } from '../../model/load';
import { pointsOf, translate } from '../selection';

describe('notes on the drawing (EDIT-17)', () => {
  const base = () => vvPlan({ walls: rectWalls(0, 0, 10, 8), doors: [{ id: 'd', wall: 'w-right', at: [10, 4], width: 1 }], areas: [{ rect: [1, 1, 8, 7], people: 20 }] });
  const withNotes = () => ({
    ...base(),
    northDeg: 30,
    annotations: [
      { id: 'n1', kind: 'text' as const, a: { x: 2, y: 2 }, text: 'Chemistry store' },
      { id: 'n2', kind: 'dimension' as const, a: { x: 0, y: -1 }, b: { x: 10, y: -1 } },
      { id: 'n3', kind: 'arrow' as const, a: { x: 12, y: 4 }, b: { x: 10.5, y: 4 }, text: 'Main exit' },
      { id: 'n4', kind: 'title' as const, a: { x: -3, y: 11 }, text: 'Block A, ground floor' },
    ],
  });

  it('are saved and read back with the north direction', () => {
    const back = parsePlanFile(planFileText(withNotes())).plan;
    expect(back.northDeg).toBe(30);
    expect(back.annotations!.map((n) => [n.kind, n.text ?? null])).toEqual([['text', 'Chemistry store'], ['dimension', null], ['arrow', 'Main exit'], ['title', 'Block A, ground floor']]);
  });

  it('move with a selection like any object', () => {
    const p = translate(withNotes(), ['n2'], 0, -0.5);
    expect(pointsOf(p, 'n2')).toEqual([{ x: 0, y: -1.5 }, { x: 10, y: -1.5 }]);
  });

  it('are never read by the simulation', () => {
    const a = runMonteCarloSync(base(), 3, 7).result;
    const b = runMonteCarloSync(withNotes(), 3, 7).result;
    expect(Array.from(b.exitTimes)).toEqual(Array.from(a.exitTimes));
  });
});
