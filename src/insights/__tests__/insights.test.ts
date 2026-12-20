import { describe, expect, it } from 'vitest';
import { analyseBuilding } from '../../analysis/analyse';
import { makeRoomPlan } from '../../engine/__tests__/helpers';
import { runMonteCarloSync } from '../../engine/pipeline';
import { measuresOf } from '../../results/measures';
import type { Plan } from '../../types';
import { notesFor, noteText, type Note } from '../notes';
import { figures, problemWith, writeUp, type Engine } from '../write';

function study(plan: Plan) {
  const { result, trace } = runMonteCarloSync(plan, 24, plan.masterSeed);
  const measures = measuresOf(plan, result, analyseBuilding(plan, result, { trace }));
  return { result, measures, notes: notesFor(plan, result, measures) };
}
const two = (people: number, width: number) => makeRoomPlan({ w: 16, h: 12, exits: [{ side: 'bottom', width }, { side: 'top', width }], clusters: [{ rect: [2, 2, 14, 10], people }] });

describe('the measures and the notes made from them', () => {
  it('one usual time and one worst case, and people and waits that add up', () => {
    const { result, measures: m } = study(two(120, 1));
    expect(m.usualS).toBe(result.p50);
    expect(m.worstS).toBe(result.p95);
    expect(m.exits.reduce((s, e) => s + e.people, 0)).toBeCloseTo(120, 5);
    expect(m.split!.wait).toBeGreaterThan(m.split!.walk);
    expect(m.farthestWalkM).toBeGreaterThan(4);
    expect(m.farthestWalkM).toBeLessThan(16);
  }, 60_000);

  it('a crowded room and a quiet one get different notes', () => {
    const a = study(two(120, 1)).notes, b = study(two(8, 2)).notes;
    const time = (n: Note[]) => n.find((x) => x.id === 'time')!.so;
    expect(time(a)).toMatch(/^Waiting/);
    expect(time(b)).not.toMatch(/^Waiting/);
    expect(a.map((n) => n.id)).toContain('queue');
    expect(b.map((n) => n.id)).not.toContain('queue');
    for (const n of [...a, ...b]) expect(noteText(n)).not.toMatch(/undefined|NaN|\bexit-|zone-|[{}]/);
    expect(a[a.length - 1]!.id).toBe('worst');
  }, 60_000);

  it('nobody is ever told to leave by an exit that is blocked', () => {
    const plan = two(60, 1);
    const shut = plan.doors.find((d) => d.isExit)!;
    const { notes, measures } = study({ ...plan, hazards: [{ id: 'b', kind: 'blocked_exit', doorId: shut.id, activeAtSeconds: 0 }] });
    const name = measures.exits.find((e) => e.blocked)!.name;
    const exits = notes.find((n) => n.id === 'exits')!;
    expect(exits.facts.join(' ')).toMatch(new RegExp(`${name} .*is blocked`));
    for (const n of notes) expect(noteText(n)).not.toMatch(new RegExp(`(leave by|sign to) ${name}\\b|${name} has room`));
  }, 60_000);

  it('people who do not get out come first', () => {
    const plan = two(40, 1);
    const { notes } = study({ ...plan, hazards: plan.doors.filter((d) => d.isExit).map((d, k) => ({ id: `b${k}`, kind: 'blocked_exit' as const, doorId: d.id, activeAtSeconds: 0 })) });
    expect(notes[0]!.id).toBe('left');
    expect(notes[0]!.facts[0]).toContain('40 of the 40 people');
  }, 60_000);
});

describe('the check on what the model writes', () => {
  const time: Note = {
    id: 'time', heading: 'Where the time goes', weight: 1,
    facts: ['An average person spends 3 seconds getting ready, 16 seconds walking and 22 seconds waiting behind others.'],
    so: 'Waiting takes the most time, so the doors decide how long this takes, not the distance.', advice: 'Shorten the queue at Exit B first.',
    ties: [['3', /ready|react|prepar/i], ['16', /walk/i], ['22', /wait|queue|behind/i]],
  };
  it('reads figures with their units, and leaves the numbers in names alone', () => {
    expect(figures('It takes 2 min 8 s.').map((f) => [f.n, f.unit])).toEqual([['128', 's']]);
    expect(figures('Class 2 waits 14 seconds at a 1.2 m door with 30% of the queue').map((f) => [f.n, f.unit])).toEqual([['14', 's'], ['1.2', 'm'], ['30', '%']]);
  });
  it('lets a faithful passage through', () => {
    expect(problemWith(time, 'Waiting is what slows you down: an average person spends 22 seconds behind others, against 16 seconds walking and 3 seconds getting ready. So the doors decide how long this takes, not the distance. Shorten the queue at Exit B first.')).toBeNull();
  });
  it.each([
    ['figures that have changed places', 'An average person spends 22 seconds walking and 16 seconds waiting behind others, not much else. Shorten the queue at Exit B first.'],
    ['a figure from nowhere', 'People wait 25 seconds, so the doors decide it and not the distance. Shorten the queue at Exit B first.'],
    ['another exit', 'People spend 22 seconds waiting, so it is not the distance. Shorten the queue at Exit A first.'],
    ['a "not" that is lost', 'An average person spends 22 seconds waiting behind others, so the distance and the doors decide how long this takes. Shorten the queue at Exit B first.'],
    ['a judgement the note does not make', 'An average person spends 22 seconds waiting, not walking, which is dangerous. Shorten the queue at Exit B first.'],
    ['advice turned round', 'An average person spends 22 seconds waiting behind others. Waiting takes the most time, not the distance. Do not shorten the queue at Exit B first.'],
    ['no figures at all', 'Waiting takes the most time, not the distance, so shorten the queue at Exit B first.'],
  ])('refuses %s', (_, text) => { expect(problemWith(time, text)).not.toBeNull(); });

  it('nothing is shown when no try passes', async () => {
    const says = (text: string): Engine => ({ chat: { completions: { create: () => Promise.resolve({ choices: [{ message: { content: text } }] }) } } });
    expect(await writeUp(says('Everything is fine, 99 seconds.'), time)).toBeNull();
    expect(await writeUp(says(noteText(time)), time)).toBe(noteText(time));
  });
});
