/**
 * VV-05. Property-based and metamorphic tests: relations that must hold whatever the building, checked on random
 * buildings. Ten thousand random cases each for the two fast layers (the capacity network and the routing solver);
 * the full simulation is slower, so its relations are checked on fewer random rooms with a tolerance for chance.
 */
import { describe, expect, it } from 'vitest';
import { analyseCapacity } from '../../analysis/network';
import type { SpaceGraph } from '../../analysis/spaces';
import { SeededRandom } from '../../utils/seeds';
import { doorCapacity } from '../doors';
import { fastMarchingFlat } from '../fmm';
import { PLAIN, rectWalls, vvPlan } from '../vv/build';
import { runMonteCarloSync } from '../pipeline';
import { column, trialTable } from '../../uq/table';

const CASES = 10_000;

function randomGraph(rng: SeededRandom): SpaceGraph {
  const n = 1 + rng.int(5);
  const spaces = Array.from({ length: n }, (_, i) => ({ index: i, label: `S${i}`, areaM2: 20, centroid: { x: i, y: 0 }, people: rng.int(120) }));
  const openings: SpaceGraph['openings'] = [];
  let id = 0;
  // a tree so every room has a way out, plus a few extra links and exits
  for (let i = 1; i < n; i++) {
    const w = 0.7 + rng.next() * 1.8;
    openings.push({ doorId: `d${id++}`, isExit: false, widthM: w, capacity: doorCapacity(w), a: i, b: rng.int(i), mid: { x: 0, y: 0 } });
  }
  const exits = 1 + rng.int(3);
  for (let k = 0; k < exits; k++) {
    const w = 0.7 + rng.next() * 1.8;
    openings.push({ doorId: `x${id++}`, isExit: true, widthM: w, capacity: doorCapacity(w), a: k === 0 ? 0 : rng.int(n), b: -1, mid: { x: 0, y: 0 } });
  }
  return { spaceOf: new Int32Array(0), spaces, openings };
}

describe('capacity network properties (VV-05)', () => {
  it(`${CASES} random buildings: more people never drain sooner, a wider opening never slower, a closed one never quicker, people scale time`, () => {
    const rng = new SeededRandom(20261117);
    for (let c = 0; c < CASES; c++) {
      const g = randomGraph(rng);
      const base = analyseCapacity(g).drainTimeS;
      expect(Number.isFinite(base), `case ${c}`).toBe(true);
      // more people
      const k = rng.int(g.spaces.length);
      const more = { ...g, spaces: g.spaces.map((s, i) => (i === k ? { ...s, people: s.people + 1 + rng.int(50) } : s)) };
      expect(analyseCapacity(more).drainTimeS, `case ${c}: more people`).toBeGreaterThanOrEqual(base - 1e-6);
      // a wider opening
      const o = rng.int(g.openings.length);
      const wider = { ...g, openings: g.openings.map((x, i) => (i === o ? { ...x, widthM: x.widthM + 0.5, capacity: doorCapacity(x.widthM + 0.5) } : x)) };
      expect(analyseCapacity(wider).drainTimeS, `case ${c}: wider`).toBeLessThanOrEqual(base + 1e-6);
      // a closed opening: either everyone still gets out and it takes no less time, or some people are cut off
      const closed = analyseCapacity(g, new Set([g.openings[o]!.doorId]));
      if (closed.cutOff < 1e-9) expect(closed.drainTimeS, `case ${c}: closed`).toBeGreaterThanOrEqual(base - 1e-6);
      else expect(closed.cutOff, `case ${c}: cut off`).toBeGreaterThan(0);
      // twice the people, twice the time
      const twice = { ...g, spaces: g.spaces.map((s) => ({ ...s, people: 2 * s.people })) };
      expect(analyseCapacity(twice).drainTimeS, `case ${c}: scale`).toBeCloseTo(2 * base, 3);
    }
  });
});

describe('routing solver properties (VV-05)', () => {
  it(`${CASES} random floors: mirrored floors give mirrored fields within 1.5 %; times scale with cell size and inversely with speed`, () => {
    const rng = new SeededRandom(7);
    for (let c = 0; c < CASES; c++) {
      const rows = 6 + rng.int(10);
      const cols = 6 + rng.int(10);
      const walk = new Uint8Array(rows * cols).fill(1);
      for (let i = 0; i < walk.length; i++) if (rng.next() < 0.15) walk[i] = 0;
      const src = rng.int(walk.length);
      walk[src] = 1;
      const h = 0.25;
      const T = fastMarchingFlat(walk, rows, cols, [src], 1, h);
      expect(T[src], `case ${c}`).toBe(0);
      // mirror left-right
      const mw = new Uint8Array(walk.length);
      const mirror = (i: number) => { const r = (i / cols) | 0; return r * cols + (cols - 1 - (i - r * cols)); };
      for (let i = 0; i < walk.length; i++) mw[mirror(i)] = walk[i]!;
      const M = fastMarchingFlat(mw, rows, cols, [mirror(src)], 1, h);
      for (let i = 0; i < walk.length; i++) {
        const a = T[i]!; const b = M[mirror(i)]!;
        if (!Number.isFinite(a)) { expect(Number.isFinite(b), `case ${c} cell ${i}`).toBe(false); continue; }
        // the second-order scheme depends slightly on the order cells are visited, so a mirror image is equal only to within
        // the solver's accuracy band (ENG-05: 1.5 %); measured worst over these cases: 1.44 %
        expect(Math.abs(a - b), `case ${c} cell ${i}`).toBeLessThan(1e-3 + 0.015 * a);
      }
      // twice the cell size: twice the time; twice the speed: half the time
      const T2 = fastMarchingFlat(walk, rows, cols, [src], 1, 2 * h);
      const Tf = fastMarchingFlat(walk, rows, cols, [src], 2, h);
      for (let i = 0; i < walk.length; i += 3) {
        if (!Number.isFinite(T[i]!)) continue;
        expect(T2[i]!, `case ${c}`).toBeCloseTo(2 * T[i]!, 4);
        expect(Tf[i]!, `case ${c}`).toBeCloseTo(T[i]! / 2, 4);
      }
    }
  });
});

describe('simulation metamorphic relations (VV-05)', () => {
  const ROOMS = 24;
  const median = (r: ReturnType<typeof runMonteCarloSync>['result']) => {
    const v = column(trialTable(r)!, 'lastOut').sort((a, b) => a - b);
    return v[Math.floor(v.length / 2)]!;
  };
  it(`${ROOMS} random rooms: a wider exit never slows, more people never empty sooner, a mirrored room gives the same times, people are conserved`, () => {
    const rng = new SeededRandom(99);
    for (let c = 0; c < ROOMS; c++) {
      const w = 8 + rng.int(10);
      const h = 6 + rng.int(6);
      const width = 0.8 + rng.next();
      const people = 20 + rng.int(60);
      const ex = 2 + rng.next() * (h - 4);
      const make = (dw: number, n: number, mirror = false) => vvPlan({
        walls: rectWalls(0, 0, w, h),
        doors: [{ id: 'out', wall: mirror ? 'w-left' : 'w-right', at: [mirror ? 0 : w, ex], width: width + dw }],
        areas: [{ rect: mirror ? [w - 1 - (w - 3), 1, w - 1, h - 1] : [1, 1, w - 3, h - 1], people: n }],
      });
      const seed = 1000 + c;
      const base = runMonteCarloSync(make(0, people), 5, seed, undefined, PLAIN).result;
      const wider = runMonteCarloSync(make(0.6, people), 5, seed, undefined, PLAIN).result;
      const more = runMonteCarloSync(make(0, people + 15), 5, seed, undefined, PLAIN).result;
      const mirrored = runMonteCarloSync(make(0, people, true), 5, seed, undefined, PLAIN).result;
      for (const r of [base, wider, more, mirrored]) expect(r.conservationPass, `room ${c}`).toBe(true);
      const b = median(base);
      expect(median(wider), `room ${c}: wider`).toBeLessThanOrEqual(b * 1.02 + 0.5);
      expect(median(more), `room ${c}: more`).toBeGreaterThanOrEqual(b * 0.98 - 0.5);
      expect(Math.abs(median(mirrored) - b), `room ${c}: mirrored`).toBeLessThanOrEqual(0.05 * b + 1);
    }
  }, 300_000);
});
