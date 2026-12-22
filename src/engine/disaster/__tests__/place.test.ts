import { describe, expect, it } from 'vitest';
import type { MapScenario } from '../../../types';
import { cardText, regionNotes } from '../../../insights/notes';
import { analyseScenario, riversOf } from '../analyse';
import { runMapMonteCarlo } from '../evacuation';
import { computeFloodAffected } from '../flood';
import { checkPlace } from '../place';
import { buildMapSimInput } from '../roadGraph';
import { loadFromDisk } from './disk';

const data = loadFromDisk();
const rivers = riversOf(data);
const at = (kind: MapScenario['disasterKind'], lat: number, lon: number) => checkPlace(kind, lat, lon, data.grid, rivers);
const run = (kind: MapScenario['disasterKind'], lat: number, lon: number, extra: Partial<MapScenario>) => {
  const scenario: MapScenario = { id: 't', disasterKind: kind, originLat: lat, originLon: lon, masterSeed: 42, createdAt: 0, ...extra };
  const a = analyseScenario(scenario, data);
  if (a.status !== 'ok') throw new Error(a.reason);
  return { a: a.data, scenario, result: runMapMonteCarlo(buildMapSimInput(a.data, data), 12, 42) };
};

describe('where a disaster can begin', () => {
  it('a flood needs a river on the map, and a tap near one is moved onto it', () => {
    expect(at('flood', 27, 71)).toMatchObject({ ok: false }); // the Thar desert
    const near = at('flood', 25.75, 85.1); // north of the Ganga at Patna
    expect(near.ok).toBe(true);
    if (near.ok) expect(near.movedKm).toBeLessThan(25);
  });
  it('a cyclone needs a coast', () => {
    expect(at('cyclone', 26.9, 75.8)).toMatchObject({ ok: false }); // Jaipur
    expect(at('cyclone', 19.8, 85.83)).toMatchObject({ ok: true }); // Puri
  });
  it('an earthquake may lie just outside India, not in Afghanistan', () => {
    const kabul = at('earthquake', 33, 69);
    expect(kabul).toMatchObject({ ok: false });
    if (!kabul.ok) expect(kabul.reason).toMatch(/India/);
    expect(at('earthquake', 28.6, 77.2)).toMatchObject({ ok: true, offLandKm: 0 });
    const nepal = at('earthquake', 28.2, 84.7);
    expect(nepal.ok && nepal.offLandKm > 0).toBe(true);
  });
  it('the edge of a flood follows the ground: it is not a box round the river', () => {
    const f = computeFloodAffected(25.6, 85.1, 60, data.grid, rivers);
    if (!f.ok) throw new Error(f.reason);
    const cols = f.floodedCellIndices.map((i) => i % data.grid.cols), rows = f.floodedCellIndices.map((i) => (i / data.grid.cols) | 0);
    const box = (Math.max(...cols) - Math.min(...cols) + 1) * (Math.max(...rows) - Math.min(...rows) + 1);
    expect(f.floodedCellIndices.length / box).toBeLessThan(0.85);
  });
});

describe('the figures of a regional result agree with each other', () => {
  const cases = [
    ['cyclone with 3 hours of warning', run('cyclone', 19.8, 85.83, { category: 4, leadHours: 3 })],
    ['a great earthquake at Delhi', run('earthquake', 28.6, 77.2, { magnitude: 8.2 })],
  ] as const;
  it.each(cases)('%s: everybody who has to leave is accounted for', (_, { result }) => {
    const ms = result.mapStats!;
    expect(ms.mustLeave).toBe(result.totalPeople! + ms.unreachablePopulation);
    expect((result.evacuated + result.casualties + result.remaining) / result.runs).toBeCloseTo(result.totalPeople!, 0);
  });
  it.each(cases)('%s: nobody is without a place while a shelter they can reach has one', (_, { result }) => {
    const ms = result.mapStats!;
    const free = ms.shelterLoads.reduce((s, x) => s + Math.max(0, x.capacity - x.load), 0);
    expect(ms.shelterLoads.every((x) => x.load <= x.capacity + 1)).toBe(true);
    if (free > 1000) expect(ms.plannedOverflow).toBe(0);
    const placed = ms.shelterLoads.reduce((s, x) => s + x.load, 0) + ms.plannedOverflow! + ms.noRoadToShelter! + ms.localSafe!;
    expect(Math.abs(placed - result.evacuated / result.runs) / placed).toBeLessThan(0.001);
  });
  it.each([['cyclone with a day of warning', run('cyclone', 19.8, 85.83, { category: 4, leadHours: 24 })], cases[1]] as const)('%s: each busy road has its own name', (_, { result }) => {
    const roads = result.mapStats!.edgeFlowShare, names = roads.map((e) => e.label);
    expect(names.length).toBeGreaterThan(1);
    for (const e of roads) expect(e.share).toBeLessThanOrEqual(1);
    expect(new Set(names).size).toBe(names.length);
  });
  it.each(cases)('%s: the AI is told of the people with no road out, in the page\'s own figures', (_, { result, scenario }) => {
    const notes = regionNotes(result, scenario);
    const ms = result.mapStats!, near = (text: string, v: number) => Math.min(...[...text.replace(/,/g, '').matchAll(/\d+/g)].map((m) => Math.abs(Number(m[0]) - v))) / v;
    const card = cardText(notes.find((x) => x.id === 'noroad')!.card);
    expect(near(card, ms.unreachablePopulation)).toBeLessThan(0.05);
    expect(near(card, ms.mustLeave!)).toBeLessThan(0.01);
    for (const x of notes) expect(cardText(x.card)).not.toMatch(/undefined|NaN|Infinity/);
  });
});
