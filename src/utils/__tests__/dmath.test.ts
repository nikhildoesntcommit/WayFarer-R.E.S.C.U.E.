import { describe, expect, it } from 'vitest';
import { datan, datan2, dcbrt, dcos, dexp, dlog, dpow, dsin, fastExp, hyp } from '../dmath';
import { SeededRandom } from '../seeds';

const rel = (a: number, b: number) => (b === 0 ? Math.abs(a) : Math.abs(a - b) / Math.abs(b));

describe('deterministic mathematics agrees with the built-in functions to about 1e-15', () => {
  const rng = new SeededRandom(1);
  const u = (lo: number, hi: number) => lo + (hi - lo) * rng.next();
  it('exp', () => {
    for (let k = 0; k < 20000; k++) { const x = u(-700, 700); expect(rel(dexp(x), Math.exp(x))).toBeLessThan(4e-15); }
    for (let k = 0; k < 5000; k++) { const x = u(-3, 3); expect(rel(dexp(x), Math.exp(x))).toBeLessThan(1.5e-15); }
    expect(dexp(0)).toBe(1);
    expect(dexp(1000)).toBe(Infinity);
    expect(dexp(-1000)).toBe(0);
    expect(dexp(-740)).toBeGreaterThan(0);
    expect(Number.isNaN(dexp(NaN))).toBe(true);
  });
  it('log', () => {
    for (let k = 0; k < 20000; k++) { const x = Math.exp(u(-700, 700)); expect(Math.abs(dlog(x) - Math.log(x))).toBeLessThan(2e-13 + 4e-16 * Math.abs(Math.log(x))); }
    for (let k = 0; k < 5000; k++) { const x = u(1e-6, 10); expect(Math.abs(dlog(x) - Math.log(x))).toBeLessThan(2e-15); }
    expect(dlog(1)).toBe(0);
    expect(dlog(0)).toBe(-Infinity);
    expect(Number.isNaN(dlog(-1))).toBe(true);
    expect(Math.abs(dlog(5e-324) - Math.log(5e-324))).toBeLessThan(1e-12);
  });
  it('sin and cos', () => {
    for (let k = 0; k < 20000; k++) {
      const x = u(-50, 50);
      expect(Math.abs(dsin(x) - Math.sin(x))).toBeLessThan(2e-15);
      expect(Math.abs(dcos(x) - Math.cos(x))).toBeLessThan(2e-15);
    }
    expect(dsin(0)).toBe(0);
    expect(dcos(0)).toBe(1);
  });
  it('atan, atan2, pow, cbrt, hyp', () => {
    for (let k = 0; k < 10000; k++) {
      const x = u(-30, 30), y = u(-30, 30);
      expect(Math.abs(datan(x) - Math.atan(x))).toBeLessThan(1.5e-15);
      expect(Math.abs(datan2(y, x) - Math.atan2(y, x))).toBeLessThan(2e-15);
      const a = u(0.001, 500), b = u(-3, 3);
      expect(rel(dpow(a, b), Math.pow(a, b))).toBeLessThan(2e-14);
      expect(rel(dcbrt(x), Math.cbrt(x))).toBeLessThan(3e-15);
      expect(rel(hyp(x, y), Math.hypot(x, y))).toBeLessThan(5e-16);
    }
    expect(dcbrt(27)).toBeCloseTo(3, 14);
    expect(dpow(2, 10)).toBeCloseTo(1024, 9);
  });
  it('the exponential table used in the movement loop is within 2 parts in a million', () => {
    for (let k = 0; k < 20000; k++) { const x = u(-11.9, 3.9); expect(rel(fastExp(x), Math.exp(x))).toBeLessThan(2e-6); }
    expect(fastExp(-50)).toBe(0);
  });
});
