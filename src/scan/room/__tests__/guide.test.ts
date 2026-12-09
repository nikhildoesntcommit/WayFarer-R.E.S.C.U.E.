import { describe, expect, it } from 'vitest';
import { Ingest } from '../evidence';
import { direction, guide, warning } from '../guide';
import { reconstructRoom } from '../reconstruct';
import { practiceRoom, rect, simulateAlong, simulateLook, simulateScan, simulateTurn, type SimRoom } from '../simulate';

function walk(room: SimRoom, stopAt = 1, seed = 1) {
  const ing = new Ingest();
  const s = simulateScan(room, ing, { seed, stopAt });
  while (!s.step(50)) { /* walk */ }
  return { ev: ing.evidence, live: reconstructRoom(ing.evidence, { squareUp: true, outlineOnly: true }), pose: s.pose() };
}

describe('guidance while scanning (SCAN-08)', () => {
  it('says which way to turn', () => {
    const p = { x: 0, y: 0, heading: 0 }; // looking along +x
    expect(direction(p, { x: 3, y: 0.5 })).toBe('ahead');
    expect(direction(p, { x: 0, y: 3 })).toBe('on your left');
    expect(direction(p, { x: 0.2, y: -3 })).toBe('on your right');
    expect(direction(p, { x: -3, y: 0.3 })).toBe('behind you');
    expect(direction({ x: 0, y: 0 }, { x: 1, y: 0 })).toBeNull();
  });

  it('warns first about lost tracking, then about moving too fast', () => {
    expect(warning({ tracking: false })?.text).toMatch(/Tracking lost/);
    expect(warning({ tracking: true, speed: { linear: 1.4, angular: 0.2 } })?.text).toMatch(/Walk more slowly/);
    expect(warning({ tracking: true, speed: { linear: 0.3, angular: 2.5 } })?.text).toMatch(/Turn more slowly/);
    expect(warning({ tracking: true, speed: { linear: 0.4, angular: 0.6 } })).toBeNull();
  });

  it('part of the way round, it points at the wall not seen yet', () => {
    const { ev, live, pose } = walk(practiceRoom(), 0.4);
    const g = guide({ live, ev, pose, tracking: true });
    expect(g.tone).toBe('info');
    expect(g.text).toMatch(/^(The wall (ahead|on your left|on your right|behind you) has not been seen yet|Walk along the wall (ahead|on your left|on your right|behind you), about 2 metres from it, .* most of it has not been seen yet)/);
    expect(g.target).toBeDefined();
    expect(g.coverage).toBeLessThan(0.9);
  });

  it('all the way round a room, it says the room is done', () => {
    for (const room of [practiceRoom(), { polygon: rect(16, 9), wallHeightM: 4.5, doors: [], boxes: [] }]) {
      const { ev, live, pose } = walk(room);
      const g = guide({ live, ev, pose, tracking: true });
      expect(g.tone).toBe('done');
      expect(g.text).toBe('The whole room has been measured. Press Finish.');
    }
  });

  it('a doorway nothing was seen through is pointed out, so the person looks through it', () => {
    const room: SimRoom = { polygon: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 3.5 }, { x: 4.5, y: 3.5 }, { x: 4.5, y: 8 }, { x: 0, y: 8 }], wallHeightM: 2.7, doors: [{ edge: 1, from: 1.2, to: 2.2 }], boxes: [] };
    const { ev, live, pose } = walk(room);
    const g = guide({ live, ev, pose, tracking: true });
    expect(g.text).toMatch(/if it is a doorway, look through it/);
    expect(g.target!.x).toBeCloseTo(10, 0);
    expect(g.target!.y).toBeGreaterThan(1.1);
    expect(g.target!.y).toBeLessThan(2.3);
  });

  it('a wall hidden by tall cupboards is not asked for again and again', () => {
    const room: SimRoom = { polygon: rect(8, 6), wallHeightM: 3, doors: [], boxes: [{ x0: 0.05, y0: 1.5, x1: 0.6, y1: 4.5, h: 2.0 }] };
    const { ev, live, pose } = walk(room);
    expect(guide({ live, ev, pose, tracking: true }).tone).toBe('done');
  });

  it('a doorway by a corner, half seen through, is pointed out rather than "keep going"', () => {
    const room: SimRoom = { polygon: rect(3.5, 3), wallHeightM: 2.6, doors: [{ edge: 0, from: 0.3, to: 1.15 }], boxes: [{ x0: 2.4, y0: 2.2, x1: 3.4, y1: 2.9, h: 0.75 }] };
    for (const seed of [1, 2, 3]) {
      const ing = new Ingest();
      const s = simulateScan(room, ing, { seed, inset: 0.7 });
      while (!s.step(50)) { /* walk */ }
      const g = guide({ live: reconstructRoom(ing.evidence, { squareUp: true, outlineOnly: true }), ev: ing.evidence, pose: s.pose(), tracking: true });
      expect(g.text).toMatch(/if it is a doorway, look through it/);
      expect(g.target!.x).toBeGreaterThan(0.3);
      expect(g.target!.x).toBeLessThan(1.15);
    }
  });

  it('doing what it says finds the doorway the walk missed', () => {
    const room: SimRoom = { polygon: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 3.5 }, { x: 4.5, y: 3.5 }, { x: 4.5, y: 8 }, { x: 0, y: 8 }], wallHeightM: 2.7, doors: [{ edge: 1, from: 1.2, to: 2.2 }], boxes: [] };
    const ing = new Ingest();
    const s = simulateScan(room, ing, { seed: 1 });
    while (!s.step(50)) { /* walk */ }
    expect(reconstructRoom(ing.evidence, { squareUp: true }).openings).toHaveLength(0);
    const g = guide({ live: reconstructRoom(ing.evidence, { squareUp: true, outlineOnly: true }), ev: ing.evidence, pose: s.pose(), tracking: true });
    simulateLook(room, ing, s.pose(), g.target!, { seed: 1 });
    const after = reconstructRoom(ing.evidence, { squareUp: true });
    expect(after.openings).toHaveLength(1);
    expect(after.openings[0]!.widthM).toBeGreaterThan(0.9);
    expect(after.openings[0]!.widthM).toBeLessThan(1.1);
    expect(guide({ live: reconstructRoom(ing.evidence, { squareUp: true, outlineOnly: true }), ev: ing.evidence, pose: s.pose(), tracking: true }).tone).toBe('done');
  });

  it('a doorway half seen through (too little of it seen to count yet) is asked for again, and then found', () => {
    const room: SimRoom = { polygon: [{ x: 0, y: 0 }, { x: 7, y: 0 }, { x: 7, y: 5 }, { x: 1.5, y: 6 }, { x: 0, y: 6 }], wallHeightM: 2.8, doors: [{ edge: 0, from: 1, to: 1.9 }], boxes: [] };
    const ing = new Ingest();
    const s = simulateScan(room, ing, { seed: 3 });
    while (!s.step(50)) { /* walk */ }
    expect(reconstructRoom(ing.evidence, { squareUp: true }).openings).toHaveLength(0);
    const g = guide({ live: reconstructRoom(ing.evidence, { squareUp: true, outlineOnly: true }), ev: ing.evidence, pose: s.pose(), tracking: true });
    expect(g.text).toMatch(/if it is a doorway, look through it/);
    expect(g.target!.x).toBeGreaterThan(1);
    expect(g.target!.x).toBeLessThan(1.9);
    simulateLook(room, ing, s.pose(), g.target!, { seed: 30 });
    expect(reconstructRoom(ing.evidence, { squareUp: true }).openings).toHaveLength(1);
  });

  it('standing in the middle and turning, a wall seen only from across the room is to be walked along, and its doors are then found', () => {
    const room: SimRoom = { polygon: rect(8, 6), wallHeightM: 3, doors: [{ edge: 0, from: 0.6, to: 1.6 }, { edge: 0, from: 6.4, to: 7.4 }], boxes: [] };
    const ing = new Ingest();
    simulateTurn(room, ing, { x: 4, y: 3 }, { seed: 1 });
    // from the middle one door is seen in part (65 cm of its 1 m) and the other not at all
    expect(reconstructRoom(ing.evidence, { squareUp: true }).openings.length).toBeLessThan(2);
    let walked = 0;
    for (let k = 0; k < 6; k++) {
      const g = guide({ live: reconstructRoom(ing.evidence, { squareUp: true, outlineOnly: true }), ev: ing.evidence, pose: { x: 4, y: 3, heading: 0 }, tracking: true });
      if (g.tone === 'done') break;
      if (g.along) {
        expect(g.text).toMatch(/^Walk along the wall .*, about 2 metres from it/);
        simulateAlong(room, ing, g.along[0], g.along[1], { seed: 10 + k });
        walked++;
      } else simulateLook(room, ing, { x: 4, y: 3 }, g.target!, { seed: 10 + k });
    }
    expect(walked).toBeGreaterThan(0);
    const doors = reconstructRoom(ing.evidence, { squareUp: true }).openings;
    expect(doors).toHaveLength(2);
    for (const d of doors) expect(Math.abs(d.widthM - 1)).toBeLessThanOrEqual(0.1);
  });

  it('in a hall too big to see from the middle, it says which way nothing has been measured, and following it maps the hall', () => {
    const room: SimRoom = { polygon: rect(16, 9), wallHeightM: 4.5, doors: [{ edge: 0, from: 2, to: 3.8 }, { edge: 2, from: 2, to: 3.8 }], boxes: [] };
    const ing = new Ingest();
    let at: { x: number; y: number } = simulateTurn(room, ing, { x: 8, y: 4.5 }, { seed: 1 });
    const first = guide({ live: reconstructRoom(ing.evidence, { squareUp: true, outlineOnly: true }), ev: ing.evidence, pose: { ...at, heading: 0 }, tracking: true });
    expect(first.text).toMatch(/^Nothing has been measured (ahead of you|on your left|on your right|behind you) yet\./);
    expect(first.text).toMatch(/it measures up to about 5 metres/);
    let g = first;
    for (let k = 0; k < 12 && g.tone !== 'done'; k++) {
      at = g.along ? simulateAlong(room, ing, g.along[0], g.along[1], { seed: 10 + k }) : simulateLook(room, ing, at, g.target!, { seed: 10 + k });
      g = guide({ live: reconstructRoom(ing.evidence, { squareUp: true, outlineOnly: true }), ev: ing.evidence, pose: { ...at, heading: 0 }, tracking: true });
    }
    expect(g.tone).toBe('done');
    const r = reconstructRoom(ing.evidence, { squareUp: true });
    expect(r.polygon).toHaveLength(4);
    expect(Math.abs(r.quality.areaM2 - 144) / 144).toBeLessThan(0.01);
    expect(r.openings).toHaveLength(2);
  });
});
