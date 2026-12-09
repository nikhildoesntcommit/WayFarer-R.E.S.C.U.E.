import { describe, expect, it } from 'vitest';
import type { WorldPoint, WorldPolygon } from '../../../types';
import { polygonArea } from '../../../utils/geo';
import { Ingest } from '../evidence';
import { reconstructRoom } from '../reconstruct';
import { practiceRoom, rect, simulateScan, type SimOptions, type SimRoom } from '../simulate';
import { unproject } from '../xr';
import { buildScannedPlan, innerOutline } from '../../planBuilder';
import { validatePlan } from '../../../marking/validation';
import { computeCornerPosition } from '../../geometry';
import { SeededRandom } from '../../../utils/seeds';

function scan(room: SimRoom, o: SimOptions = {}, squareUp = true) {
  const ing = new Ingest();
  const s = simulateScan(room, ing, o);
  while (!s.step(50)) { /* walk the whole loop */ }
  return { result: reconstructRoom(ing.evidence, { squareUp }), ing };
}
/** Largest distance from a true corner to the nearest reconstructed corner. */
const cornerError = (truth: WorldPolygon, got: WorldPolygon): number => Math.max(...truth.map((t) => Math.min(...got.map((g: WorldPoint) => Math.hypot(g.x - t.x, g.y - t.y)))));
const room = (polygon: WorldPolygon, extra: Partial<SimRoom> = {}): SimRoom => ({ polygon, wallHeightM: 2.8, doors: [], boxes: [], ...extra });

describe('room reconstruction from simulated scans (true shape known)', () => {
  it('finds the floor height from the data, whatever height the device reports', () => {
    const ing = new Ingest();
    const s = simulateScan(room(rect(6, 5)), ing);
    while (!s.step(50)) { /* */ }
    expect(Math.abs(ing.floorY!)).toBeLessThan(0.05);
  });

  it('a rectangular room: four corners within 6 cm, area within 2%', () => {
    const { result } = scan(room(rect(7, 5)));
    expect(result.ok).toBe(true);
    expect(result.polygon.length).toBe(4);
    expect(cornerError(rect(7, 5), result.polygon)).toBeLessThan(0.06);
    expect(Math.abs(result.quality.areaM2 - 35) / 35).toBeLessThan(0.02);
    expect(result.quality.measuredShare).toBeGreaterThan(0.9);
    expect(result.quality.rmsM).toBeLessThan(0.05);
  });

  it('an L-shaped room keeps its inside corner', () => {
    const L: WorldPolygon = [{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 4 }, { x: 6, y: 4 }, { x: 6, y: 7 }, { x: 0, y: 7 }];
    const { result } = scan(room(L));
    expect(result.ok).toBe(true);
    expect(result.polygon.length).toBe(6);
    expect(cornerError(L, result.polygon)).toBeLessThan(0.08);
    expect(Math.abs(result.quality.areaM2 - polygonArea(L)) / polygonArea(L)).toBeLessThan(0.03);
  });

  it('a wall at a real angle is not squared away', () => {
    const P: WorldPolygon = [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 3 }, { x: 5, y: 6 }, { x: 0, y: 6 }];
    const { result } = scan(room(P));
    expect(result.ok).toBe(true);
    expect(result.polygon.length).toBe(5);
    expect(cornerError(P, result.polygon)).toBeLessThan(0.1);
  });

  it('a wall only 10 degrees off square is kept at its angle, and the short wall it meets is not swallowed', () => {
    const P: WorldPolygon = [{ x: 0, y: 0 }, { x: 7, y: 0 }, { x: 7, y: 5 }, { x: 1.5, y: 6 }, { x: 0, y: 6 }];
    for (const seed of [1, 2, 3]) {
      const { result } = scan(room(P), { seed });
      expect(result.polygon.length).toBe(5);
      expect(Math.abs(result.quality.areaM2 - polygonArea(P)) / polygonArea(P)).toBeLessThan(0.01);
      // the corner where the slant meets the short wall is the least sure by nature (a 1 cm offset moves it 6 cm)
      for (const c of [P[0]!, P[1]!, P[2]!, P[4]!]) expect(Math.min(...result.polygon.map((g) => Math.hypot(g.x - c.x, g.y - c.y)))).toBeLessThan(0.08);
      expect(Math.min(...result.polygon.map((g) => Math.hypot(g.x - P[3]!.x, g.y - P[3]!.y)))).toBeLessThan(0.1);
    }
  });

  it('a room that is not lined up with the device axes comes out the same shape', () => {
    const a = 0.4;
    const rot = rect(7, 5).map((p) => ({ x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) }));
    const { result } = scan(room(rot));
    expect(result.polygon.length).toBe(4);
    expect(cornerError(rot, result.polygon)).toBeLessThan(0.07);
  });

  it('a doorway is found on the right wall with about the right width; furniture becomes boxes; neither bends the walls', () => {
    const r = practiceRoom();
    const { result } = scan(r);
    expect(result.ok).toBe(true);
    expect(result.polygon.length).toBe(6);
    expect(cornerError(r.polygon, result.polygon)).toBeLessThan(0.08);
    expect(result.openings.length).toBe(1);
    const o = result.openings[0]!;
    expect(Math.abs((o.a.x + o.b.x) / 2 - 7.1)).toBeLessThan(0.15);
    expect(Math.abs((o.a.y + o.b.y) / 2)).toBeLessThan(0.08);
    expect(Math.abs(o.widthM - 1.0)).toBeLessThan(0.2);
    expect(result.obstacles.length).toBe(2);
    const centres = result.obstacles.map((b) => ({ x: (b[0]!.x + b[2]!.x) / 2, y: (b[0]!.y + b[2]!.y) / 2 })).sort((p, q) => p.y - q.y);
    expect(Math.hypot(centres[0]!.x - 2.3, centres[0]!.y - 2.6)).toBeLessThan(0.25);
    expect(Math.hypot(centres[1]!.x - 2.8, centres[1]!.y - 5.0)).toBeLessThan(0.25);
  });

  it('tall cupboards along a wall do not pull the wall in: the wall is seen above them (SCAN-05)', () => {
    const r = room(rect(8, 6), { wallHeightM: 3.0, boxes: [{ x0: 0.05, y0: 1.5, x1: 0.6, y1: 4.5, h: 2.0 }] });
    for (const seed of [1, 2, 3]) {
      const { result } = scan(r, { seed });
      expect(result.polygon.length).toBe(4);
      expect(cornerError(rect(8, 6), result.polygon)).toBeLessThan(0.08);
    }
  });

  it('an alcove 1 m deep is kept, not taken for the space behind a cupboard front', () => {
    const P = [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 6 }, { x: 5, y: 6 }, { x: 5, y: 7 }, { x: 2, y: 7 }, { x: 2, y: 6 }, { x: 0, y: 6 }];
    const { result } = scan(room(P, { wallHeightM: 3.0 }), { seed: 4 });
    expect(Math.abs(result.quality.areaM2 - polygonArea(P)) / polygonArea(P)).toBeLessThan(0.03);
    expect(result.polygon.length).toBe(8);
  });

  it('a false ceiling as low as 2.3 m (inside the band above the doors) is not mistaken for walls', () => {
    const { result } = scan(room(rect(7, 5), { wallHeightM: 2.3 }), { seed: 5 });
    expect(result.polygon.length).toBe(4);
    expect(cornerError(rect(7, 5), result.polygon)).toBeLessThan(0.08);
  });

  it('noisier depth still gives a usable room, with a larger error that is reported', () => {
    const clean = scan(room(rect(7, 5)), { noise: 0.002 }).result;
    const noisy = scan(room(rect(7, 5)), { noise: 0.012 }).result; // about 11 cm at 3 m
    expect(noisy.ok).toBe(true);
    expect(noisy.polygon.length).toBe(4);
    expect(cornerError(rect(7, 5), noisy.polygon)).toBeLessThan(0.2);
    expect(noisy.quality.rmsM).toBeGreaterThan(clean.quality.rmsM);
  });

  it('an unfinished scan is closed where the seen space ends, and says which walls it guessed', () => {
    const full = scan(room(rect(8, 6))).result;
    const { result } = scan(room(rect(8, 6)), { stopAt: 0.3 });
    expect(result.ok).toBe(true);
    expect(result.quality.measuredShare).toBeLessThan(full.quality.measuredShare);
    expect(Math.min(...result.edges.map((e) => e.support))).toBeLessThan(0.9); // at least one wall is only partly backed by data, and says so
  });

  it('with almost nothing seen it refuses to guess', () => {
    const ing = new Ingest();
    simulateScan(room(rect(7, 5)), ing).step(3);
    ing.settleFloor();
    const r = reconstructRoom(ing.evidence);
    expect(r.ok).toBe(false);
    expect(r.problem).toBeTruthy();
  });

  it('is fast enough to run while scanning', () => {
    const { ing } = scan(practiceRoom());
    const t0 = performance.now();
    reconstructRoom(ing.evidence, { outlineOnly: true });
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});

describe('the other ends of the scan', () => {
  it('un-projects a depth pixel through the projection matrix and the camera pose', () => {
    // a camera at (1, 1.4, 2) looking along -z, 60 degree vertical field of view, 3:4 picture
    const f = 1 / Math.tan(Math.PI / 6);
    const P = [f / 0.75, 0, 0, 0, 0, f, 0, 0, 0, 0, -1, -1, 0, 0, -0.2, 0];
    const M = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 1.4, 2, 1];
    const c = unproject(0.5, 0.5, 3, P, M);
    expect(c.x).toBeCloseTo(1, 9);
    expect(c.y).toBeCloseTo(1.4, 9);
    expect(c.z).toBeCloseTo(-1, 9);
    const top = unproject(0.5, 0, 3, P, M); // top edge of the picture: 30 degrees up
    expect(top.y - 1.4).toBeCloseTo(3 * Math.tan(Math.PI / 6), 9);
    const right = unproject(1, 0.5, 2, P, M);
    expect(right.x - 1).toBeCloseTo(2 * 0.75 * Math.tan(Math.PI / 6), 9);
    // turned 90 degrees to the left (looking along -x): forward is now -x
    const Mleft = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1.4, 0, 1];
    const l = unproject(0.5, 0.5, 2, P, Mleft);
    expect(l.x).toBeCloseTo(-2, 9);
    expect(l.z).toBeCloseTo(0, 9);
  });

  it('a scan becomes a plan the rest of the app accepts: closed outline, the doorway as an exit, furniture as obstacles', () => {
    const { result } = scan(practiceRoom());
    const plan = buildScannedPlan(result, { doors: result.openings.map(() => true), furniture: true, method: 'test' });
    expect(validatePlan(plan).perimeterClosed).toBe(true);
    expect(plan.doors.length).toBe(1);
    expect(plan.doors[0]!.isExit).toBe(true);
    expect(plan.obstaclesWorld.length).toBe(2);
    // the room's inner faces start at the origin; the walls' centre lines are half a wall thickness outside them
    expect(Math.min(...innerOutline(plan).flatMap((p) => [p.x, p.y]))).toBeCloseTo(0, 6);
    expect(Math.min(...plan.wallSegments!.flatMap((w) => [w.a.x, w.a.y]))).toBeCloseTo(-0.1, 6);
    expect(plan.scanInfo?.wallSupport).toBeGreaterThan(0.8);
    expect(buildScannedPlan(result, { doors: [false], furniture: false, method: 'test' }).doors.length).toBe(0);
  });

  it('tracing the foot of the walls from one spot (tilt and compass only) recovers the room', () => {
    // a 6 x 4.5 m room, the person stands off-centre; phone at 1.4 m; 0.5 degree tilt noise, 1.5 degree compass noise
    const rng = new SeededRandom(3);
    const ing = new Ingest(1e9);
    ing.floorY = 0;
    ing.evidence.visit(0, 0);
    const x0 = -2.2, x1 = 3.8, y0 = -1.5, y1 = 3.0;
    for (let k = 0; k < 720; k++) {
      const heading = k * 0.5; // degrees clockwise from north (+y)
      const h = (heading * Math.PI) / 180;
      const dx = Math.sin(h), dy = Math.cos(h);
      const t = Math.min(dx > 0 ? x1 / dx : dx < 0 ? x0 / dx : Infinity, dy > 0 ? y1 / dy : dy < 0 ? y0 / dy : Infinity);
      const below = (Math.atan(1.4 / t) * 180) / Math.PI;
      const p = computeCornerPosition({ beta: 90 - below + rng.normal() * 0.5, headingDeg: heading + rng.normal() * 1.5, phoneHeightM: 1.4, videoWidth: 2, videoHeight: 2, tapX: 1, tapY: 1 });
      ing.evidence.add(0, 0, p.x, p.y, 'wall', 1);
    }
    const r = reconstructRoom(ing.evidence);
    expect(r.ok).toBe(true);
    expect(r.polygon.length).toBe(4);
    const truth = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
    expect(cornerError(truth, r.polygon)).toBeLessThan(0.15);
    expect(Math.abs(r.quality.areaM2 - 27) / 27).toBeLessThan(0.05);
  });
});
