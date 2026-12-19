import { describe, expect, it } from 'vitest';
import { runMonteCarloSync } from '../../engine/pipeline';
import { rectWalls, vvPlan } from '../../engine/vv/build';
import { pairedComparison } from '../../uq/paired';
import { column, trialTable } from '../../uq/table';
import { effectSentences, planChanges } from '../planDiff';

const base = vvPlan({
  walls: rectWalls(0, 0, 14, 10),
  doors: [{ id: 'a', wall: 'w-left', at: [0, 5], width: 0.8 }, { id: 'b', wall: 'w-right', at: [14, 5], width: 0.8 }],
  areas: [{ id: 'hall', label: 'Hall', rect: [1, 1, 13, 9], people: 80 }],
});

describe('what changed and what it did (RES-07)', () => {
  it('names each change in words, with exit names and never identifiers', () => {
    const b = structuredClone(base);
    b.doors = b.doors.map((d) => (d.id === 'a' ? { ...d, widthM: 1.6 } : d));
    b.clusters = b.clusters.map((c) => ({ ...c, people: 60 }));
    b.response = 'drilled';
    const text = planChanges(base, b);
    expect(text).toContain('Exit A was widened from 0.80 m to 1.60 m.');
    expect(text).toContain('Hall: 80 people before, 60 after.');
    expect(text.join(' ')).toMatch(/Reaction to the alarm: Typical before, Practised drill after/);
    expect(text.join(' ')).not.toMatch(/\b(a|b|hall)\b(?![a-z])/);
    expect(planChanges(base, structuredClone(base))).toEqual([]);
  });

  it('a removed exit and a different seed are both reported', () => {
    const b = { ...structuredClone(base), masterSeed: base.masterSeed + 1 };
    b.doors = b.doors.filter((d) => d.id !== 'b');
    const text = planChanges(base, b).join(' ');
    expect(text).toContain('Exit B was removed');
    expect(text).toContain('not paired');
  });

  it('a wider exit, compared trial by trial, is measured as quicker', () => {
    const b = structuredClone(base);
    b.doors = b.doors.map((d) => ({ ...d, widthM: 1.6 }));
    const ra = runMonteCarloSync(base, 10, 5).result;
    const rb = runMonteCarloSync(b, 10, 5).result;
    const p = pairedComparison(column(trialTable(ra)!, 'lastOut'), column(trialTable(rb)!, 'lastOut'), 5)!;
    const said = effectSentences(ra, rb, p).join(' ');
    expect(p.meanDifference).toBeLessThan(0);
    expect(said).toMatch(/sooner on average/);
    expect(said).toMatch(/B is quicker in \d+ of 10 paired trials/);
  });
});
