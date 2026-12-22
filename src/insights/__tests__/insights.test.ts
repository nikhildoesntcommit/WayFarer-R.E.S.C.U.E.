import { describe, expect, it } from 'vitest';
import { analyseBuilding } from '../../analysis/analyse';
import { makeRoomPlan } from '../../engine/vv/rooms';
import { runMonteCarloSync } from '../../engine/pipeline';
import { changesFor, type Experiment } from '../../results/experiments';
import { measuresOf } from '../../results/measures';
import type { Plan } from '../../types';
import { EXAMPLES } from '../examples';
import { cardText, notesFor, type Note } from '../notes';
import { check, examplesFor, messagesFor, numbers, writeUp, type Engine } from '../write';

const RUNS = 24;
/** a building, what is measured on it, and every change tried on it, as the results page does it */
function study(plan: Plan) {
  const { result, trace } = runMonteCarloSync(plan, RUNS, plan.masterSeed);
  const measures = measuresOf(plan, result, analyseBuilding(plan, result, { trace }));
  const lost = (r: typeof result) => (r.casualties + r.remaining) / r.runs;
  const tried = changesFor(plan, measures).map((c): Experiment => { const r = runMonteCarloSync(c.plan, RUNS, plan.masterSeed).result; return { id: c.id, label: c.label, trouble: c.trouble, beforeS: result.p50, afterS: r.p50, lostBefore: lost(result), lostAfter: lost(r) }; });
  return { result, measures, tried, notes: notesFor(plan, result, measures, tried) };
}
const two = (people: number, width: number) => makeRoomPlan({ w: 16, h: 12, exits: [{ side: 'bottom', width }, { side: 'top', width }], clusters: [{ rect: [2, 2, 14, 10], people }] });

describe('the measures, the changes tried, and what the AI is given of them', () => {
  const full = study(two(120, 1)), quiet = study(two(8, 2));
  it('one usual time and one worst case, and people and waits that add up', () => {
    const { result, measures: m } = full;
    expect(m.usualS).toBe(result.p50);
    expect(m.worstS).toBe(result.p95);
    expect(m.exits.reduce((s, e) => s + e.people, 0)).toBeCloseTo(120, 5);
    expect(m.split!.wait).toBeGreaterThan(m.split!.walk);
    expect(m.farthestWalkM).toBeGreaterThan(4);
    expect(m.farthestWalkM).toBeLessThan(16);
  });
  it('the changes act the way they must', () => {
    const by = (id: string) => full.tried.find((e) => e.id === id)!;
    expect(by('fewer').afterS).toBeLessThan(by('fewer').beforeS);
    expect(by('both').afterS).toBeLessThan(by('both').beforeS);
    expect(by('both').afterS).toBeLessThanOrEqual(by('wider').afterS + 1);
    expect(by('shut').afterS).toBeGreaterThan(1.5 * by('shut').beforeS);
  });
  it('a crowded room and a quiet one give different findings, with no loose ends in them', () => {
    expect(full.notes.map((n) => n.kind)).toContain('crowd');
    expect(quiet.notes.map((n) => n.kind)).not.toContain('crowd');
    for (const n of [...full.notes, ...quiet.notes]) { expect(cardText(n.card)).not.toMatch(/undefined|NaN|\bexit-|zone-|[{}]/); expect(EXAMPLES[n.kind], n.kind).toBeDefined(); }
  });
  it('a blocked exit is named as blocked, and nobody is sent to it', () => {
    const plan = two(60, 1), shut = plan.doors.find((d) => d.isExit)!;
    const { notes, measures } = study({ ...plan, hazards: [{ id: 'b', kind: 'blocked_exit', doorId: shut.id, activeAtSeconds: 0 }] });
    const name = measures.exits.find((e) => e.blocked)!.name;
    expect(cardText(notes.find((n) => n.id === 'exits')!.card)).toContain(`blocked in this test: ${name}`);
    for (const n of notes) expect(cardText(n.card)).not.toMatch(new RegExp(`(leaves by|sign from .* to|${name} wider) ?${name}?\\b`));
  });
  it('people who do not get out come first', () => {
    const plan = two(40, 1);
    const { notes } = study({ ...plan, hazards: plan.doors.filter((d) => d.isExit).map((d, k) => ({ id: `b${k}`, kind: 'blocked_exit' as const, doorId: d.id, activeAtSeconds: 0 })) });
    expect(notes[0]!.id).toBe('left');
    expect(cardText(notes[0]!.card)).toContain('do not get out: 40 of 40');
  });
});

describe('the check on what the model writes', () => {
  const doors: Note = { id: 'doors', kind: 'doorsVain', heading: 'Wider doors', weight: 1, card: { topic: 'wider doors', data: [['now', '78 s'], ['Exit B wider', '76 s'], ['next queue', 'the door of Class 2']], shows: 'the queue only moves to the door of Class 2', todo: 'no money for Exit B, let the rooms leave in turn' } };
  it('reads times as one number, and leaves the numbers in names alone', () => {
    expect(numbers('It takes 2 min 8 s.')).toEqual([128]);
    expect(numbers('Class 2 waits 14 seconds at a 1.2 m door with 30% of the queue')).toEqual([14, 1.2, 30]);
    expect(numbers('1,20,000 people and 9.9 hours')).toEqual([120000, 9.9]);
    expect(numbers('For 82% of them, and for 62,000 people. For 62,000 more, Class 3 waits')).toEqual([82, 62000, 62000]);
  });
  it('every worked example would pass the check itself', () => {
    for (const [kind, all] of Object.entries(EXAMPLES)) for (const x of all) expect(check({ id: kind, kind, heading: x.card.topic, card: x.card, weight: 1 }, x.say), `${kind}: ${x.say}`).toEqual({ never: null, doubt: 0, why: [] });
  });
  it('the examples of the same kind stand next to the question, and never on their own', () => {
    for (const seed of [0, 1, 5]) { const x = examplesFor(doors, seed); expect(x.length).toBeGreaterThanOrEqual(2); expect(EXAMPLES.doorsVain).toContain(x[x.length - 1]); expect(EXAMPLES.doorsVain).not.toContain(x[0]); }
    expect(messagesFor(doors).at(-1)!.content).toBe(cardText(doors.card));
  });
  it('a disaster: refuses swapped comparisons, a part larger than its whole, and places of the examples', () => {
    const wait: Note = { id: 'caught', kind: 'wait', heading: 'The price of waiting', weight: 1, card: { topic: 'the price of waiting', data: [['still in danger when it arrives', '945 people'], ['if people wait twice as long', '58,300 people'], ['if they leave twice as soon', '12 people']], shows: 'how soon people leave decides it', todo: 'the order to leave with the first warning' } };
    expect(check(wait, 'Leaving twice as soon would leave 58,300 people in danger, and 945 are there now. Give the order to leave with the first warning.').never).toBe('turned round');
    expect(check(wait, 'Of the 945 people here, 58,300 would still be in danger. Give the order to leave with the first warning, before it is too late.').never).toBe('a part larger than the whole');
    expect(check(wait, 'The road is NH 90, and 945 people are still in danger there. Give the order to leave with the first warning, before it is too late.').never).toBe('a place from an example');
    expect(check(wait, 'As it stands, 945 people are still in danger when it arrives. If they waited twice as long it would be 58,300, and twice as soon only 12. Give the order with the first warning.').never).toBeNull();
  });
  it('lets a passage in its own words through', () => {
    expect(check(doors, 'A wider Exit B gains you almost nothing: 76 seconds instead of 78, because the same people then queue at the door of Class 2. Keep the money and let the rooms leave in turn.')).toMatchObject({ never: null, doubt: 0 });
  });
  it.each([
    ['a number from nowhere', 'A wider Exit B would take you from 78 seconds to 61, because the queue moves on. Let the rooms leave in turn.'],
    ['another exit', 'Widening Exit A saves you 2 seconds, because the queue only moves on. Let the rooms leave in turn.'],
    ['a comparison turned round', 'With a wider Exit B it takes 78 seconds instead of 76, because the queue moves on. Let the rooms leave in turn.'],
    ['the same thing twice', 'Let the rooms leave in turn. A wider Exit B saves you 2 seconds and no more. Let the rooms leave in turn.'],
    ['the card read out', 'Topic: wider doors. A wider Exit B saves you 2 seconds and no more, so let the rooms leave in turn.'],
    ['a sentence cut off', 'A wider Exit B saves you 2 seconds and no more, because the queue only moves to the door of'],
  ])('refuses %s', (_, text) => { expect(check(doors, text).never).not.toBeNull(); });

  it('streams what it writes, tries again after a bad one, and shows nothing when no try passes', async () => {
    const good = 'A wider Exit B gains you almost nothing: 76 seconds instead of 78, because the same people then queue at the door of Class 2. Let the rooms leave in turn.';
    const says = (...texts: string[]): Engine => { let k = 0; return { chat: { completions: { create: () => { const t = texts[Math.min(k++, texts.length - 1)]!; return Promise.resolve((async function* () { for (const w of t.split(/(?<= )/)) yield { choices: [{ delta: { content: w } }] }; })()); } } } } as unknown as Engine; };
    const seen: string[] = [];
    expect(await writeUp(says('Everything is fine after 99 seconds, there is nothing to do here at all.', good), doors, 0, (t) => seen.push(t))).toBe(good);
    expect(seen.length).toBeGreaterThan(10);
    expect(await writeUp(says('Everything is fine after 99 seconds, there is nothing to do here at all.'), doors)).toBeNull();
  });
});
