import { describe, expect, it } from 'vitest';
import stored from '../field-tests.json';
import { FIELD_TESTS, predict } from '../fieldTests';

describe('real-world tests', () => {
  it('has a prediction with a range for every test', () => {
    for (const t of FIELD_TESTS) {
      const p = (stored as Record<string, { low: number; typical: number; high: number }>)[t.id]!;
      expect(p.low).toBeLessThanOrEqual(p.typical);
      expect(p.high).toBeGreaterThanOrEqual(p.typical);
    }
  });
  it('the stored predictions are what the simulator gives now (npm run field:predict)', () => {
    expect(JSON.parse(JSON.stringify(predict()))).toEqual(stored);
  }, 180_000);
});
