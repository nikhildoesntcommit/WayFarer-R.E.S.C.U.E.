import { describe, expect, it } from 'vitest';
import { PRE_MOVEMENT, RESPONSE_PRESETS } from '../../constants';
import { SeededRandom } from '../../utils/seeds';
import { roomReactionS } from '../reaction';
import { buildSimContext, sampleAgents, simulateRun } from '../agents';
import { runMonteCarloSync } from '../pipeline';
import { kindCounts } from '../sampling';
import { deriveGeometry } from '../../draw/tools';
import type { Plan } from '../../types';
import { makeRoomPlan } from '../vv/rooms';

const small = (people: number, response?: 'immediate' | 'drilled' | 'typical' | 'slow') =>
  ({ ...makeRoomPlan({ w: 4, h: 4, exits: [{ side: 'right', width: 0.9 }], clusters: [{ rect: [0.5, 0.5, 3.5, 3.5], people }] }), response });

describe('a small room', () => {
  it('two people who already know are out in seconds; after a typical alarm nearly all of the time is the start, as in recorded drills', () => {
    const now = runMonteCarloSync(small(2, 'immediate'), 60, 3).result;
    expect(now.p95).toBeLessThan(15);
    const typical = runMonteCarloSync(small(2), 60, 3).result;
    expect(typical.p50).toBeLessThan(25);
    expect(typical.p95).toBeLessThan(40);
    expect(typical.timeSplit!.react).toBeGreaterThan(9);
    expect(typical.timeSplit!.react).toBeLessThan(18);
    expect(typical.timeSplit!.free).toBeLessThan(5);
  });
});

describe('reaction', () => {
  it('a room sets off together: everyone in it is moving within a few seconds of the first', () => {
    const plan = makeRoomPlan({ w: 10, h: 8, exits: [{ side: 'right', width: 1.2 }], clusters: [{ rect: [1, 1, 9, 7], people: 40 }] });
    const ctx = buildSimContext(plan);
    const cap = PRE_MOVEMENT.personMedian * Math.exp(PRE_MOVEMENT.personSigma * PRE_MOVEMENT.tailZ);
    for (let seed = 1; seed <= 20; seed++) {
      const t = sampleAgents(ctx, new SeededRandom(seed)).map((a) => a.preMovementDelay);
      expect(Math.max(...t) - Math.min(...t)).toBeLessThan(cap);
    }
  });

  it('different rooms set off at different times', () => {
    const plan = makeRoomPlan({ w: 20, h: 8, exits: [{ side: 'right', width: 1.2 }, { side: 'left', width: 1.2 }], clusters: [{ rect: [1, 1, 9, 7], people: 10 }, { rect: [11, 1, 19, 7], people: 10 }] });
    const split = deriveGeometry({ ...plan, wallSegments: [...plan.wallSegments!, { id: 'mid', a: { x: 10, y: 0 }, b: { x: 10, y: 8 } }] });
    const a = sampleAgents(buildSimContext(split), new SeededRandom(5));
    const mean = (k: number) => { const v = a.filter((p) => p.clusterIdx === k).map((p) => p.preMovementDelay - p.ownDelay!); expect(Math.max(...v) - Math.min(...v)).toBeLessThan(6); return v[0]!; };
    expect(Math.abs(mean(0) - mean(1))).toBeGreaterThan(0.1);
  });

  it('follows the chosen setting', () => {
    const med = (r: keyof typeof RESPONSE_PRESETS) => {
      const ctx = buildSimContext(small(1, r));
      const t = Array.from({ length: 400 }, (_, s) => { const a = sampleAgents(ctx, new SeededRandom(s + 1), { noParamUncertainty: true })[0]!; return a.preMovementDelay - a.ownDelay!; }).sort((x, y) => x - y);
      return t[200]!;
    };
    expect(med('immediate')).toBe(0);
    for (const r of ['drilled', 'typical', 'slow'] as const) expect(Math.abs(med(r) / roomReactionS(r, 15) - 1)).toBeLessThan(0.1);
    expect(RESPONSE_PRESETS.drilled.factor).toBeLessThan(RESPONSE_PRESETS.typical.factor);
  });

  it('a classroom sets off when recorded school drills do: case means of 8 to 40 s (Lovreglio et al. 2019)', () => {
    const own = PRE_MOVEMENT.personMedian * Math.exp(PRE_MOVEMENT.personSigma ** 2 / 2);
    expect(roomReactionS('drilled', 49) + own).toBeGreaterThan(8);
    expect(roomReactionS('drilled', 49) + own).toBeLessThan(13);
    expect(roomReactionS('typical', 49) + own).toBeGreaterThan(14);
    expect(roomReactionS('typical', 49) + own).toBeLessThan(22);
  });

  it('a larger room takes longer to start, though not in proportion to its size', () => {
    expect(roomReactionS('typical', 400)).toBeCloseTo(PRE_MOVEMENT.roomBaseS + 20 * PRE_MOVEMENT.roomPerMetreS, 9);
    const start = (w: number, h: number) => {
      const ctx = buildSimContext(makeRoomPlan({ w, h, exits: [{ side: 'right', width: 1.2 }], clusters: [{ rect: [1, 1, w - 1, h - 1], people: 20 }] }));
      let sum = 0;
      for (let seed = 1; seed <= 100; seed++) for (const a of sampleAgents(ctx, new SeededRandom(seed))) sum += a.preMovementDelay;
      return sum / 2000;
    };
    const small = start(4, 4), hall = start(30, 20);
    expect(small).toBeGreaterThan(9);
    expect(small).toBeLessThan(18);
    expect(hall).toBeGreaterThan(small + 10);
    expect(hall).toBeLessThan(3.5 * small); // 38 times the floor
  });

  it('a room with the danger in it does not wait for the alarm, and those beside it set off a second or so before the rest', () => {
    const room = { w: 20, h: 8, exits: [{ side: 'right' as const, width: 1.2 }], clusters: [{ rect: [1, 1, 19, 7] as [number, number, number, number], people: 60 }] };
    const starts = (hazards: Plan['hazards']) => {
      const plan = { ...makeRoomPlan(room), hazards };
      const ctx = buildSimContext(plan);
      const agents = sampleAgents(ctx, new SeededRandom(4));
      const tr = simulateRun(ctx, agents, { trace: true }).trace!;
      return agents.map((a, i) => ({ x: a.x, t: tr.find((f) => f.status[i] !== 0)?.t ?? Infinity }));
    };
    const calm = starts([]);
    for (const hazards of [
      [{ id: 'f', kind: 'fire_origin' as const, polygonWorld: [{ x: 2, y: 4 }], activeAtSeconds: 0 }],
      [{ id: 'z', kind: 'no_go_zone' as const, effect: 'closed' as const, polygonWorld: [{ x: 1, y: 3 }, { x: 3, y: 3 }, { x: 3, y: 5 }, { x: 1, y: 5 }], activeAtSeconds: 0 }],
    ]) {
      const now = starts(hazards);
      const gain = (near: boolean) => { const g = now.map((a, i) => ({ x: a.x, g: calm[i]!.t - a.t })).filter((a) => (near ? a.x < 5 : a.x > 12)); return g.reduce((s, a) => s + a.g, 0) / g.length; };
      expect(now.every((a, i) => a.t <= calm[i]!.t + 0.5)).toBe(true);
      expect(gain(false)).toBeGreaterThan(5); // they see it, and need not wait for word of it
      expect(gain(true) - gain(false)).toBeGreaterThan(0.4);
      expect(gain(true) - gain(false)).toBeLessThan(2);
    }
  });
});

describe('who is in the room', () => {
  it('the mix is kept exactly, so a small room has no chance wheelchair user', () => {
    const mix = { adult: 0.72, child: 0.18, elderly: 0.08, wheelchair: 0.02 };
    expect(kindCounts(mix, 2)).toEqual([2, 0, 0, 0]);
    expect(kindCounts(mix, 50)).toEqual([36, 9, 4, 1]);
    for (const n of [0, 1, 7, 33, 411]) expect(kindCounts(mix, n).reduce((a, b) => a + b, 0)).toBe(n);
  });
});

describe('a slow walker who was held up', () => {
  it('walks on at their own pace afterwards (they used to crawl at 30 % of it for the rest of the run)', () => {
    const plan = makeRoomPlan({ w: 30, h: 4, exits: [{ side: 'right', width: 1.2 }], clusters: [{ rect: [1, 1, 5, 3], people: 12, mix: { adult: 0, child: 0, elderly: 1, wheelchair: 0 } }] });
    const ctx = buildSimContext(plan);
    for (let seed = 1; seed <= 8; seed++) {
      const agents = sampleAgents(ctx, new SeededRandom(seed), { noPreMovement: true });
      const r = simulateRun(ctx, agents, { noPreMovement: true });
      const slowest = Math.min(...agents.map((a) => a.freeSpeed));
      expect(r.lastCompletion).toBeLessThan((30 / slowest) * 1.15 + 12);
    }
  });
});
