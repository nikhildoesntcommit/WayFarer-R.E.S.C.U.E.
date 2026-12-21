import { describe, expect, it } from 'vitest';
import type { TraceFrame } from '../../engine/agents';
import { bodyRadius, frameAt, heldColour } from '../visualiser';

/** One person's recorded states, half a second apart. */
const trace = (states: number[]): TraceFrame[] => states.map((s, k) => ({ t: k / 2, pos: new Float32Array([k, 0]), status: new Uint8Array([s]) }));
const heldOver = (tr: TraceFrame[], step = 0.05) => Array.from({ length: Math.round(tr[tr.length - 1]!.t / step) + 1 }, (_, k) => frameAt(tr, k * step)!.held[0]!);
/** How often the colour turns round: 0 for one that only ever goes one way. */
const turns = (v: number[]) => { let dir = 0, n = 0; for (let k = 1; k < v.length; k++) { const d = Math.sign(v[k]! - v[k - 1]!); if (d && dir && d !== dir) n++; if (d) dir = d; } return n; };

describe('the colour of people in a queue', () => {
  it('does not blink while somebody shuffles forward in stops and starts', () => {
    const queue = trace([1, 1, 1, 1, ...Array.from({ length: 60 }, (_, k) => (k % 4 === 3 ? 1 : 2))]);
    const v = heldOver(queue);
    expect(turns(v)).toBe(0);
    expect(v[0]).toBe(0);
    expect(v[v.length - 1]).toBe(1);
  });

  it('ignores a single slow moment on the way', () => {
    expect(Math.max(...heldOver(trace([1, 1, 1, 1, 1, 1, 1, 2, 1, 1, 1, 1, 1, 1])))).toBe(0);
  });

  it('goes back to walking once the way is clear', () => {
    const v = heldOver(trace([...Array<number>(12).fill(2), ...Array<number>(14).fill(1)]));
    expect(Math.max(...v)).toBe(1);
    expect(v[v.length - 1]).toBe(0);
    expect(turns(v)).toBe(1);
  });

  it('fades: never more than a small step in a twentieth of a second', () => {
    const v = heldOver(trace([...Array<number>(8).fill(1), ...Array<number>(12).fill(2), ...Array<number>(14).fill(1)]));
    for (let k = 1; k < v.length; k++) expect(Math.abs(v[k]! - v[k - 1]!)).toBeLessThanOrEqual(0.026);
  });

  it('leaves the recorded state and the positions alone', () => {
    const tr = trace([1, 2, 1, 3]);
    expect([0, 0.5, 1, 1.5].map((t) => frameAt(tr, t)!.status[0])).toEqual([1, 2, 1, 3]);
    expect(frameAt(tr, 0.25)!.pos[0]).toBeCloseTo(0.5);
    expect(heldColour(0, '#0e1726', '#e08600')).toBe('rgb(14, 23, 38)');
    expect(heldColour(1, '#0e1726', '#e08600')).toBe('rgb(224, 134, 0)');
  });
});

describe('the size people are drawn at', () => {
  it('follows the scale of the plan: 0.4 m for an adult, less for a child, more for a wheelchair', () => {
    expect(2 * bodyRadius(65)).toBeCloseTo(0.4 * 65, 6); // a small room on a phone
    expect(bodyRadius(130)).toBeCloseTo(2 * bodyRadius(65), 6); // twice the zoom, twice the size
    expect(bodyRadius(65, 1)).toBeLessThan(bodyRadius(65));
    expect(bodyRadius(65, 3)).toBeGreaterThan(bodyRadius(65));
  });

  it('never gets too small to see', () => {
    expect(bodyRadius(1)).toBe(1.5);
  });
});
