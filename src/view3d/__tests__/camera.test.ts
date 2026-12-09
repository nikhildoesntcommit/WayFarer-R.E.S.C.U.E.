import { describe, expect, it } from 'vitest';
import { dollhouseFaded, glide, levelLift, levelShown } from '../camera';

describe('3-D camera aids (RES-17, A4)', () => {
  // a 10 x 6 building centred on (5, 3): four outer walls and one wall across the middle
  const walls = [{ x: 5, y: 0 }, { x: 10, y: 3 }, { x: 5, y: 6 }, { x: 0, y: 3 }, { x: 5.2, y: 3 }];
  const centre = { x: 5, y: 3 };

  it('dollhouse fades the walls on the camera\'s side only, never the middle one', () => {
    expect(dollhouseFaded(walls, centre, { x: 5, y: -20 }, 5)).toEqual([true, false, false, false, false]); // from the south
    expect(dollhouseFaded(walls, centre, { x: 30, y: 3 }, 5)).toEqual([false, true, false, false, false]); // from the east
    expect(dollhouseFaded(walls, centre, { x: -20, y: -20 }, 5)).toEqual([true, false, false, true, false]); // from the south-west
  });

  it('from straight above nothing is faded', () => {
    expect(dollhouseFaded(walls, centre, centre, 5).some(Boolean)).toBe(false);
  });

  it('exploded view lifts each level by its share of a storey', () => {
    expect(levelLift(0, 1, 3)).toBe(0);
    expect(levelLift(2, 0.5, 3)).toBe(3);
    expect(levelLift(1, 0, 3)).toBe(0);
    expect(levelLift(1, 7, 3)).toBe(3);
  });

  it('a chosen floor shows itself and the floors below', () => {
    expect([0, 1, 2].map((k) => levelShown(k, 1))).toEqual([true, true, false]);
    expect([0, 1, 2].map((k) => levelShown(k, 'all'))).toEqual([true, true, true]);
  });

  it('reduced motion jumps; otherwise the glide eases in and out', () => {
    expect(glide(0, 400, true)).toBe(1);
    expect(glide(0, 400, false)).toBe(0);
    expect(glide(200, 400, false)).toBeCloseTo(0.5, 9);
    expect(glide(400, 400, false)).toBe(1);
    expect(glide(100, 400, false)).toBeLessThan(0.25);
  });
});
