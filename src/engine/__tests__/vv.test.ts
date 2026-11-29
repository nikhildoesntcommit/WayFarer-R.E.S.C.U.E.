import { describe, expect, it } from 'vitest';
import { ksDistance, normalCdf, VV_CASES } from '../vv/cases';
import { VV_MATRIX } from '../vv/matrix';

describe('verification cases from the published suites (VV-02)', () => {
  for (const c of VV_CASES) {
    it(`${c.id}: ${c.title}`, () => {
      const o = c.run();
      for (const [k, v] of Object.entries(o.values)) expect(Number.isFinite(v), `${c.id}.${k} is a number`).toBe(true);
      // a known deviation must still be one: if the model starts meeting the test, the note has to go (and the reverse is a regression)
      if (c.knownDeviation) expect(o.pass, `${c.id} is documented as not met: ${o.measured}`).toBe(false);
      else expect(o.pass, `${c.id}: expected ${o.expected}; measured ${o.measured}`).toBe(true);
    });
  }
});

describe('the test matrix (VV-01)', () => {
  it('every case it names exists, and every case is named by at least one published test', () => {
    const ids = new Set(VV_CASES.map((c) => c.id));
    for (const r of VV_MATRIX) {
      if (r.status === 'automated' || r.status === 'interim') expect(ids.has(r.case ?? ''), `${r.suite} ${r.test} names case "${r.case}"`).toBe(true);
      else expect(r.case, `${r.suite} ${r.test} has no case and must not name one`).toBeUndefined();
      if (r.status !== 'automated') expect((r.task ?? r.note ?? '').length, `${r.suite} ${r.test} says what is missing`).toBeGreaterThan(0);
    }
    const used = new Set(VV_MATRIX.map((r) => r.case));
    for (const id of ids) expect(used.has(id) || id === 'premovement-assigned', `case ${id} is mapped`).toBe(true);
  });

  it('accounts for every test of the three suites that were read', () => {
    const count = (s: string) => VV_MATRIX.filter((r) => r.suite === s).length;
    expect(count('NIST TN 1822')).toBe(17);
    expect(count('IMO MSC.1/Circ.1533')).toBe(12);
    expect(count('RiMEA 4.1.2')).toBe(19); // tests 1 to 16, test 12 in its four parts
  });
});

describe('the statistics the cases use', () => {
  it('normal distribution function and Kolmogorov-Smirnov distance', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(normalCdf(1.959964)).toBeCloseTo(0.975, 5);
    expect(normalCdf(-2.326348)).toBeCloseTo(0.01, 5);
    const uniform = Array.from({ length: 1000 }, (_, i) => (i + 0.5) / 1000);
    expect(ksDistance(uniform, (x) => x)).toBeLessThan(0.001);
    expect(ksDistance(uniform, (x) => x * x)).toBeGreaterThan(0.2);
  });
});

describe('analytical cases at other door widths (VV-04)', () => {
  it('the drain of a waiting crowd matches the hand calculation within 2 % at 0.8 m and 1.8 m too', async () => {
    const { doorDrain } = await import('../vv/cases');
    for (const w of [0.8, 1.8]) {
      const d = doorDrain(w);
      expect(Math.abs(d.measuredS - d.handS) / d.handS, `${w} m`).toBeLessThan(0.02);
    }
  });
});
