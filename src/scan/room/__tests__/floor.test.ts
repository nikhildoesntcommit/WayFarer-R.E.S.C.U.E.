import { describe, expect, it } from 'vitest';
import { Ingest } from '../evidence';

/**
 * Feed an Ingest the heights of the surfaces below the phone, as a histogram of 4 cm levels, the way a depth camera
 * 1.4 m up reports them: count n at height h. The points spread round the phone so every one is in range.
 */
function settleFrom(levels: [number, number][]): number {
  const ing = new Ingest(1e9);
  let k = 0;
  for (const [h, n] of levels) for (let i = 0; i < n; i++, k++) { const a = k * 0.37; ing.point(0, 1.4, 0, Math.cos(a) * 2, h, Math.sin(a) * 2); }
  ing.settleFloor();
  return ing.floorY!;
}
const ramp = (from: number, to: number, n: number): [number, number][] => { const out: [number, number][] = []; for (let h = from; h <= to + 1e-9; h += 0.04) out.push([h, n]); return out; };

describe('finding the floor', () => {
  it('a classroom seen from its middle: desk tops outnumber the floor, and the desks’ sides make a ramp up to them', () => {
    // as measured in the simulated classroom (12 desks) when the person stands in the middle and turns
    const levels: [number, number][] = [[-0.04, 16], [0, 96], [0.04, 25], [0.08, 25], ...ramp(0.12, 0.72, 40), [0.76, 400], [0.8, 9]];
    // before: the lowest level with 35 % of the most points, which was the ramp at 0.64 m
    expect(Math.abs(settleFrom(levels))).toBeLessThan(0.03);
  });

  it('a small room: the foot of the walls makes a high ramp and the floor is a modest peak', () => {
    const levels: [number, number][] = [[-0.04, 22], [0, 67], [0.04, 45], [0.08, 18], [0.12, 36], [0.16, 30], ...ramp(0.2, 0.68, 48), [0.72, 103], [0.76, 230], [0.8, 30]];
    expect(Math.abs(settleFrom(levels))).toBeLessThan(0.03);
  });

  it('an open floor is the floor, a table top above it is not', () => {
    expect(Math.abs(settleFrom([[0, 500], [0.04, 120], [0.72, 80], [0.76, 300]]))).toBeLessThan(0.03);
  });
});
