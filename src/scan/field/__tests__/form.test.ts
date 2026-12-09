import { describe, expect, it } from 'vitest';
import { EMPTY_FORM, formFromReference, referenceFromForm } from '../form';
import { parseReference } from '../session';

describe('the reference sheet as typed on site (SCAN-01)', () => {
  it('an L-shaped room with its inside corner, diagonals, two doors and the ceiling', () => {
    const r = referenceFromForm({ ...EMPTY_FORM, room: 'L room', walls: '6, 2, 3, 2, 3m, 4', angles: 'D=270', diagonals: 'AC=6.32, B-E=4.47', doors: 'BC 0.5 0.9\nfa 1 1.2', ceiling: '2.8 2.82' });
    if (!('ref' in r)) throw new Error(r.problems.join(' '));
    expect(r.ref.walls.map((w) => w.lengthM)).toEqual([6, 2, 3, 2, 3, 4]);
    expect(r.ref.walls[2]!.cornerDeg).toBe(270); // the angle at D ends wall CD
    expect(r.ref.diagonals).toEqual([{ from: 0, to: 2, lengthM: 6.32 }, { from: 1, to: 4, lengthM: 4.47 }]);
    expect(r.ref.doors).toEqual([{ wall: 1, fromCornerM: 0.5, widthM: 0.9 }, { wall: 5, fromCornerM: 1, widthM: 1.2 }]);
    expect(r.ref.ceilingM).toEqual([2.8, 2.82]);
    // through the file and back into the form unchanged
    const again = referenceFromForm(formFromReference(parseReference(JSON.stringify(r.ref))));
    expect(again).toEqual(r);
  });

  it('names every problem in what was typed', () => {
    const r = referenceFromForm({ ...EMPTY_FORM, walls: '6, x, 6', angles: 'Q=90', diagonals: 'AC', doors: 'AB 5.5 0.9', ceiling: '0.28' });
    expect('problems' in r && r.problems).toEqual([
      'Name the room.',
      'Wall BC: "x" is not a length in metres.',
      'Angles: "Q=90" should be a corner and its inside angle, like D=270.',
      'Diagonals: "AC" should be two corners and the distance, like AC=7.25.',
      'Doors: "AB 5.5 0.9" does not fit on wall AB (6 m).',
      'Ceiling: type the heights in metres, like 2.80, 2.81.',
    ]);
  });
});
