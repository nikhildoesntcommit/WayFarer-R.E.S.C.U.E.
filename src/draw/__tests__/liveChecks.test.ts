import { describe, expect, it } from 'vitest';
import { rectWalls, vvPlan } from '../../engine/vv/build';
import { drawingIssues, gapIssues, overlapIssues, roomIssues } from '../liveChecks';
import { rebuildPlan } from '../tools';

// a clean building: one room, a door out
const clean = () => vvPlan({ walls: rectWalls(0, 0, 12, 8), doors: [{ id: 'out', wall: 'w-right', at: [12, 4], width: 1.2 }], areas: [{ rect: [1, 1, 10, 7], people: 20 }] });
const kinds = (p: ReturnType<typeof clean>) => drawingIssues(p).map((i) => i.kind).sort();

describe('live checks while drawing (EDIT-22)', () => {
  it('a clean plan has none', () => {
    expect(kinds(clean())).toEqual([]);
  });

  it('a gap in the outline: found, and one tap closes it', () => {
    const p = vvPlan({ walls: { a: [0, 0, 12, 0], b: [12, 0, 12, 8], c: [12, 8, 0, 8], d: [0, 8, 0, 0.6] }, doors: [], areas: [] });
    const g = gapIssues(p);
    expect(g.length).toBe(1);
    expect(g[0]!.text).toMatch(/0\.60 m/);
    const fixed = g[0]!.fix!.apply(p);
    expect(gapIssues(fixed)).toEqual([]);
    expect(fixed.buildingPerimeterWorld.length).toBeGreaterThanOrEqual(4);
  });

  it('walls lying on top of each other: found, and the doubled one removed', () => {
    const p = rebuildPlan({ ...clean(), wallSegments: [...clean().wallSegments!, { id: 'dup', a: { x: 3, y: 0 }, b: { x: 7, y: 0 } }] });
    const o = overlapIssues(p);
    expect(o.length).toBe(1);
    expect(overlapIssues(o[0]!.fix!.apply(p))).toEqual([]);
    expect(overlapIssues(clean())).toEqual([]);
  });

  it('a door in a wall that separates nothing leads nowhere', () => {
    const p = vvPlan({ walls: { ...rectWalls(0, 0, 12, 8), stub: [6, 2, 6, 6] }, doors: [{ id: 'out', wall: 'w-right', at: [12, 4], width: 1.2 }, { id: 'odd', wall: 'stub', at: [6, 4], width: 1 }], areas: [{ rect: [1, 1, 4, 7], people: 5 }] });
    const r = roomIssues(p).filter((i) => i.kind === 'door-nowhere');
    expect(r.length).toBe(1);
    const fixed = r[0]!.fix!.apply(p);
    expect(fixed.doors.map((d) => d.id)).toEqual(['out']);
  });

  it('a room with no door: found, and one tap gives it one', () => {
    const p = vvPlan({ walls: { ...rectWalls(0, 0, 20, 8), part: [10, 0, 10, 8] }, doors: [{ id: 'out', wall: 'w-right', at: [20, 4], width: 1.2 }], areas: [{ rect: [12, 1, 18, 7], people: 10 }] });
    const r = roomIssues(p).filter((i) => i.kind === 'no-door');
    expect(r.length).toBe(1);
    expect(r[0]!.at.x).toBeLessThan(10);
    const fixed = r[0]!.fix!.apply(p);
    expect(roomIssues(fixed).filter((i) => i.kind === 'no-door')).toEqual([]);
  });

  it('a long room with one way out is a dead end; a short one is not', () => {
    const long = vvPlan({ walls: { ...rectWalls(0, 0, 30, 4), part: [28, 0, 28, 4] }, doors: [{ id: 'mid', wall: 'part', at: [28, 2], width: 1 }, { id: 'out', wall: 'w-right', at: [30, 2], width: 1.2 }], areas: [{ rect: [1, 1, 26, 3], people: 10 }] });
    expect(roomIssues(long).map((i) => i.kind)).toContain('dead-end');
    const short = vvPlan({ walls: { ...rectWalls(0, 0, 14, 4), part: [12, 0, 12, 4] }, doors: [{ id: 'mid', wall: 'part', at: [12, 2], width: 1 }, { id: 'out', wall: 'w-right', at: [14, 2], width: 1.2 }], areas: [{ rect: [1, 1, 10, 3], people: 10 }] });
    expect(roomIssues(short).map((i) => i.kind)).not.toContain('dead-end');
  });
});
