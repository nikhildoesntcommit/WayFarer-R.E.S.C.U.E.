import { describe, expect, it } from 'vitest';
import { evalExpr } from '../expr';

describe('typed numbers and expressions (EDIT-12)', () => {
  it('reads plain numbers, arithmetic and units', () => {
    expect(evalExpr('3.6')).toBe(3.6);
    expect(evalExpr('3.6+0.9')).toBeCloseTo(4.5, 12);
    expect(evalExpr(' (12 - 0.2) / 2 ')).toBeCloseTo(5.9, 12);
    expect(evalExpr('2*1.2+0.1')).toBeCloseTo(2.5, 12);
    expect(evalExpr('-1.5+3')).toBeCloseTo(1.5, 12);
    expect(evalExpr('450 cm')).toBeCloseTo(4.5, 12);
    expect(evalExpr('2400mm')).toBeCloseTo(2.4, 12);
    expect(evalExpr('3,5')).toBeCloseTo(3.5, 12); // a decimal comma
    expect(evalExpr('2×3')).toBe(6);
  });
  it('refuses anything that is not arithmetic', () => {
    for (const bad of ['', 'abc', '3+', '(2', '2)', 'alert(1)', '1/0', '3 m m', '2**3', 'Infinity']) expect(evalExpr(bad), bad).toBeNaN();
  });
});
