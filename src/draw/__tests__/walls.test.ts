import { describe, expect, it } from 'vitest';
import { runMonteCarloSync } from '../../engine/pipeline';
import type { Plan, WallSegment } from '../../types';
import { pointInPolygon, polygonArea } from '../../utils/geo';
import { bendWall, curveOf, joinCollinear, rebendCurve, splitAtJunctions } from '../junctions';
import { deleteWall } from '../model';
import { deriveGeometry, emptyPlan, placeDoor } from '../tools';
import { thicknessOf, wallPolygons } from '../walls';

const wall = (id: string, ax: number, ay: number, bx: number, by: number, extra: Partial<WallSegment> = {}): WallSegment => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, ...extra });
const planOf = (walls: WallSegment[]): Plan => ({ ...emptyPlan('walls', 'draw'), wallSegments: walls });
let n = 0;
const nid = () => `new-${n++}`;

describe('walls as shapes (EDIT-11)', () => {
  it('a square corner is mitred: no notch outside, the inside faces where they were', () => {
    const [h, v] = wallPolygons([wall('h', 0, 0, 4, 0), wall('v', 0, 0, 0, 3)]);
    // the outer corner square (-0.1..0, -0.1..0) is now covered
    expect(pointInPolygon({ x: -0.05, y: -0.05 }, h!) || pointInPolygon({ x: -0.05, y: -0.05 }, v!)).toBe(true);
    // the inside face of the horizontal wall still runs at y = 0.1 from the inside corner on
    expect(pointInPolygon({ x: 2, y: 0.09 }, h!)).toBe(true);
    expect(pointInPolygon({ x: 2, y: 0.11 }, h!)).toBe(false);
  });

  it('each wall has its own thickness', () => {
    const [p] = wallPolygons([wall('t', 0, 0, 5, 0, { thicknessM: 0.4 })]);
    expect(polygonArea(p!)).toBeCloseTo(5 * 0.4, 9);
    expect(thicknessOf({})).toBe(0.2);
  });

  it('a wall drawn to the middle of another splits it in two (a T); deleting it joins them again', () => {
    const p = splitAtJunctions(planOf([wall('through', 0, 0, 10, 0), wall('stem', 4, 0, 4, 5)]), nid);
    expect(p.wallSegments!.length).toBe(3);
    const ends = p.wallSegments!.filter((s) => s.id !== 'stem').map((s) => [s.a.x, s.b.x].sort((a, b) => a - b));
    expect(ends).toEqual([[0, 4], [4, 10]]);
    const back = joinCollinear(deleteWall(p, 'stem'), [{ x: 4, y: 0 }]);
    expect(back.wallSegments!.length).toBe(1);
    expect([back.wallSegments![0]!.a.x, back.wallSegments![0]!.b.x].sort((a, b) => a - b)).toEqual([0, 10]);
  });

  it('a door in the second half keeps its place when the halves join', () => {
    let p = splitAtJunctions(planOf([wall('through', 0, 0, 10, 0), wall('stem', 4, 0, 4, 5)]), nid);
    const second = p.wallSegments!.find((s) => s.id !== 'stem' && s.id !== 'through')!;
    p = { ...p, doors: [placeDoor(p, second.id, { x: 7, y: 0 }, 1)!] };
    const back = joinCollinear(deleteWall(p, 'stem'), [{ x: 4, y: 0 }]);
    expect(back.doors[0]!.wallId).toBe('through');
    expect((back.doors[0]!.startWorld.x + back.doors[0]!.endWorld.x) / 2).toBeCloseTo(7, 9);
  });

  it('a bend makes an arc of short pieces with its true radius, and can be changed or straightened', () => {
    const p = bendWall(planOf([wall('w', 0, 0, 8, 0)]), 'w', 2, (k) => `piece-${k}`);
    const pieces = p.wallSegments!;
    expect(pieces.length).toBeGreaterThanOrEqual(6);
    const R = (8 * 8) / (8 * 2) + 1; // chord 8, bulge 2: radius 5
    expect(pieces[0]!.curve!.radiusM).toBeCloseTo(R, 9);
    for (const s of pieces) for (const q of [s.a, s.b]) expect(Math.hypot(q.x - s.curve!.cx, q.y - s.curve!.cy)).toBeCloseTo(R, 9);
    // it bulges to the left of a -> b, that is upwards
    expect(Math.max(...pieces.map((s) => s.a.y))).toBeCloseTo(2, 1);
    const cv = curveOf(p, pieces[2]!.id)!;
    expect(cv.sagittaM).toBeCloseTo(2, 6);
    const flat = rebendCurve(p, pieces[2]!.id, 0, (k) => `x-${k}`);
    expect(flat.wallSegments!.length).toBe(1);
    expect(flat.wallSegments![0]!.curve).toBeUndefined();
    const deeper = rebendCurve(p, pieces[2]!.id, 3, (k) => `y-${k}`);
    expect(curveOf(deeper, deeper.wallSegments![0]!.id)!.sagittaM).toBeCloseTo(3, 6);
  });

  it('a curved wall simulates correctly: people walk round a curved corridor to the exit', () => {
    // a room with a curved east wall: chord from (10, 0) to (10, 8), bulging east by 3 m; the exit is in the west wall
    let p = planOf([wall('s', 0, 0, 10, 0), wall('e', 10, 0, 10, 8), wall('n', 10, 8, 0, 8), wall('w', 0, 8, 0, 0)]);
    p = bendWall(p, 'e', -3, (k) => `e-${k}`); // the wall runs north, so its left is west: a bulge east is negative
    p = deriveGeometry(p);
    p = { ...p, doors: [placeDoor(p, 'w', { x: 0, y: 4 }, 1.2)!] };
    p = deriveGeometry(p);
    // people standing in the bulge, beyond x = 10
    p = { ...p, clusters: [{ id: 'bulge', label: 'In the bulge', polygonWorld: [{ x: 10.3, y: 3 }, { x: 11.8, y: 3 }, { x: 11.8, y: 5 }, { x: 10.3, y: 5 }], people: 12, groupMix: { adult: 1, child: 0, elderly: 0, wheelchair: 0 } }] };
    expect(p.buildingPerimeterWorld.some((q) => q.x > 12.5)).toBe(true); // the outline follows the curve
    const { result } = runMonteCarloSync(p, 4, 3);
    expect(result.conservationPass).toBe(true);
    expect(result.evacuated).toBe(4 * 12);
    expect(result.trapped ?? 0).toBe(0);
  });
});

describe('walls in the plan file (EDIT-11)', () => {
  it('thickness, kind and curve are saved and read back', async () => {
    const { planFileText, parsePlanFile } = await import('../../model/load');
    let p = planOf([wall('s', 0, 0, 10, 0, { thicknessM: 0.35, kind: 'glazed' }), wall('e', 10, 0, 10, 8), wall('n', 10, 8, 0, 8, { kind: 'fence' }), wall('w', 0, 8, 0, 0)]);
    p = deriveGeometry(bendWall(p, 'e', -2, (k) => `e-${k}`));
    const back = parsePlanFile(planFileText(p)).plan;
    const by = new Map(back.wallSegments!.map((s) => [s.id, s]));
    expect(by.get('s')!.thicknessM).toBe(0.35);
    expect(by.get('s')!.kind).toBe('glazed');
    expect(by.get('n')!.kind).toBe('fence');
    expect(by.get('e')!.curve!.radiusM).toBeCloseTo(p.wallSegments!.find((x) => x.id === 'e')!.curve!.radiusM, 3);
    expect(back.wallSegments!.filter((x) => x.curve).length).toBe(p.wallSegments!.filter((x) => x.curve).length);
  });
});

describe('mitred corners at scale (ENG-17)', () => {
  // a grid of rooms whose shared corners are drawn up to 1.5 cm apart (within the 2 cm "same point" tolerance), in
  // every direction, so that ends that belong together often fall in neighbouring cells of the hash
  const jittered = (): WallSegment[] => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.015;
    const out: WallSegment[] = [];
    for (let r = 0; r < 12; r++) for (let c = 0; c < 12; c++) {
      const x = c * 4, y = r * 4;
      out.push(wall(`h${r}-${c}`, x + rnd(), y + rnd(), x + 4 + rnd(), y + rnd()), wall(`v${r}-${c}`, x + rnd(), y + rnd(), x + rnd(), y + 4 + rnd()));
    }
    return out;
  };
  it('finds the same neighbours wherever the walls lie relative to the hash cells', () => {
    const segs = jittered();
    const base = wallPolygons(segs);
    for (const shift of [0.003, 0.0101, 0.0199]) {
      const moved = wallPolygons(segs.map((s) => ({ ...s, a: { x: s.a.x + shift, y: s.a.y - shift }, b: { x: s.b.x + shift, y: s.b.y - shift } })));
      moved.forEach((q, i) => q.forEach((p, j) => {
        expect(p.x - shift).toBeCloseTo(base[i]![j]!.x, 9);
        expect(p.y + shift).toBeCloseTo(base[i]![j]!.y, 9);
      }));
    }
  });
  it('grows in proportion to the number of walls, not its square', () => {
    const grid = (rows: number, cols: number): WallSegment[] => {
      const segs: WallSegment[] = [];
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const x = c * 4, y = r * 4;
        segs.push(wall(`a${r}-${c}`, x, y, x + 3.6, y), wall(`b${r}-${c}`, x + 3.6, y, x + 3.6, y + 3.6), wall(`c${r}-${c}`, x + 3.6, y + 3.6, x, y + 3.6), wall(`d${r}-${c}`, x, y + 3.6, x, y));
      }
      return segs;
    };
    // the best of several runs, so that other tests sharing the processor do not decide the result
    const best = (segs: WallSegment[]) => {
      let t = Infinity;
      for (let k = 0; k < 7; k++) { const t0 = performance.now(); wallPolygons(segs); t = Math.min(t, performance.now() - t0); }
      return t;
    };
    const small = best(grid(10, 12)); // 480 walls
    const large = best(grid(20, 24)); // 1,920 walls: four times as many
    // in proportion: about 4 times as long; the search over every wall it replaced took about 16 times
    expect(large / small).toBeLessThan(9);
  });
});
