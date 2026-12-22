import { describe, expect, it } from 'vitest';
import { SeededRandom } from '../../utils/seeds';
import { buildSimContext, sampleAgents } from '../agents';
import { makeRoomPlan } from '../vv/rooms';

const plan = () => makeRoomPlan({
  w: 20, h: 12, exits: [{ side: 'bottom', width: 1.2 }, { side: 'top', width: 1.2 }],
  clusters: [{ rect: [2, 3, 18, 9], people: 600 }],
});

describe('companion groups', () => {
  it('a large share of people travel with companions who share an exit and a start', () => {
    const ctx = buildSimContext(plan());
    const a = sampleAgents(ctx, new SeededRandom(9));
    let together = 0;
    for (let i = 1; i < a.length; i++) if (a[i]!.startCell === a[i - 1]!.startCell) together++;
    expect(together / a.length).toBeGreaterThan(0.4);
    expect(together / a.length).toBeLessThan(0.85);
  });
  it('companions leave together at the pace of the slowest', () => {
    const ctx = buildSimContext(plan());
    const a = sampleAgents(ctx, new SeededRandom(9));
    for (let i = 1; i < a.length; i++) {
      if (a[i]!.startCell !== a[i - 1]!.startCell) continue;
      expect(a[i]!.freeSpeed).toBe(a[i - 1]!.freeSpeed);
      expect(a[i]!.exitIdx).toBe(a[i - 1]!.exitIdx);
      expect(a[i]!.preMovementDelay).toBe(a[i - 1]!.preMovementDelay);
    }
  });
  it('turning groups off gives independent people (a test hook)', () => {
    const ctx = buildSimContext(plan());
    const a = sampleAgents(ctx, new SeededRandom(9), { noGroups: true });
    let same = 0;
    for (let i = 1; i < a.length; i++) if (a[i]!.freeSpeed === a[i - 1]!.freeSpeed) same++;
    expect(same).toBeLessThan(5);
  });
});

describe('companions start inside their own people area', () => {
  it('no one, leader or companion, starts outside the cells of their area, in 300 samplings of a tight area', async () => {
    const { buildSimContext } = await import('../agents');
    const { sampleAgents } = await import('../sampling');
    const { SeededRandom } = await import('../../utils/seeds');
    const { rectWalls, vvPlan } = await import('../vv/build');
    // a thin strip, so a companion placed up to half a metre from the leader would often fall outside it
    const plan = vvPlan({ walls: rectWalls(0, 0, 12, 8), doors: [{ id: 'd', wall: 'w-right', at: [12, 4], width: 1 }], areas: [{ rect: [2, 3.75, 10, 4.5], people: 30 }] });
    const ctx = buildSimContext(plan);
    const cells = new Set(ctx.clusters[0]!.cells);
    for (let seed = 1; seed <= 300; seed++) {
      for (const a of sampleAgents(ctx, new SeededRandom(seed))) {
        const col = Math.floor((a.x - ctx.grid.originX) / ctx.grid.metresPerCell);
        const row = Math.floor((a.y - ctx.grid.originY) / ctx.grid.metresPerCell);
        expect(cells.has(row * ctx.grid.cols + col), `seed ${seed}: someone starts at ${a.x.toFixed(2)}, ${a.y.toFixed(2)}`).toBe(true);
      }
    }
  });
});
