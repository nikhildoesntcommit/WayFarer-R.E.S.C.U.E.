import { describe, expect, it } from 'vitest';
import type { WorldPoint, WorldPolygon } from '../../../types';
import { polygonArea } from '../../../utils/geo';
import { Ingest } from '../evidence';
import { reconstructRoom } from '../reconstruct';
import { practiceRoom, rect, simulateScan, type SimOptions, type SimRoom } from '../simulate';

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
