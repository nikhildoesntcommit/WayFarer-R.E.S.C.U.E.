import { describe, expect, it } from 'vitest';
import { FIRE } from '../../constants';
import { SeededRandom } from '../../utils/seeds';
import { buildSimContext, sampleAgents, simulateRun } from '../agents';
import { fillRooms, fireDoseRate, flameRadius, heatRadius, heatRelease, plumeFlow, radiantDose, radiantFlux, smokeFrontTable, smokeSpeedShare, speedInSmoke } from '../fire';
import type { Plan } from '../../types';
import { makeRoomPlan } from './helpers';

const fireAt = (x: number, y: number, t = 0): Plan['hazards'][number] => ({ id: 'f', kind: 'fire_origin', polygonWorld: [{ x, y }], activeAtSeconds: t });
const at = (room: ReturnType<typeof fillRooms>[number], z: number): number => room.heightM.findIndex((h) => h < z);

describe('fire', () => {
  it('heat release follows alpha t^2 and is fuel-limited; flame radius follows the burning area', () => {
    expect(heatRelease(60)).toBeCloseTo(0.0469 * 3600, 3);
    expect(heatRelease(1e4)).toBe(5000);
    expect(flameRadius(1e4)).toBeCloseTo(Math.sqrt(5000 / 500 / Math.PI), 6);
    expect(flameRadius(30)).toBeLessThan(flameRadius(90));
  });

  it('radiant heat falls with the square of the distance, and the keep-out radius is where it reaches the limit', () => {
    expect(radiantFlux(1000, 4) / radiantFlux(1000, 2)).toBeCloseTo(0.25, 9);
    expect(radiantFlux(1000, 3)).toBeCloseTo((0.35 * 1000) / (4 * Math.PI * 9), 9);
    expect(radiantFlux(heatRelease(200), heatRadius(200))).toBeCloseTo(FIRE.impassableFlux, 6);
    expect(radiantDose(2.4)).toBe(0);
    expect(1 / radiantDose(10)).toBeCloseTo((10 * 60) / 10 ** (4 / 3), 6); // about 28 s
  });

  it('the ceiling jet only moves outward, at a plausible speed', () => {
    const R = smokeFrontTable();
    for (let k = 1; k < R.length; k++) expect(R[k]!).toBeGreaterThanOrEqual(R[k - 1]!);
    expect(R[60]!).toBeGreaterThan(2);
    expect(R[60]!).toBeLessThan(25);
  });

  it('walking speed in smoke follows Purser (2003): unaffected to 0.13 OD/m, slowest from 0.55', () => {
    expect(smokeSpeedShare(0)).toBe(1);
    expect(smokeSpeedShare(0.13)).toBe(1);
    expect(smokeSpeedShare(0.3)).toBeCloseTo(1.236 - 1.738 * 0.3, 9);
    expect(smokeSpeedShare(2)).toBe(smokeSpeedShare(0.55));
  });
});

describe('smoke layer', () => {
  const single = (area: number, H: number) => fillRooms({ areas: [area], heights: [H], doorways: [], fireSpace: 0 })[0]!;

  it('comes down, never up, and a higher ceiling or a larger floor gives more time', () => {
    const L = single(48, 2.7);
    for (let k = 1; k < L.heightM.length; k++) expect(L.heightM[k]!).toBeLessThanOrEqual(L.heightM[k - 1]! + 1e-6);
    expect(at(single(48, 4), 1.8)).toBeGreaterThan(at(L, 1.8));
    expect(at(single(200, 2.7), 1.8)).toBeGreaterThan(at(L, 1.8));
  });

  it('descends as the published filling correlation says for a t-squared fire, on the early side (NISTIR 5516, eq. 19)', () => {
    // z/H = 0.91 [ t / (tg^0.4 H^0.8 (A/H^2)^0.6) ]^-1.45, tg = time to 1055 kW; valid for A/H^2 from 1 to 23 and z/H above 0.2
    const tg = Math.sqrt(1055 / FIRE.alphaKWs2);
    for (const [A, H] of [[200, 5], [400, 6], [900, 8]] as const) {
      const L = single(A, H);
      for (const share of [0.8, 0.6, 0.4]) {
        const published = (share / 0.91) ** (-1 / 1.45) * tg ** 0.4 * H ** 0.8 * (A / (H * H)) ** 0.6;
        const ratio = at(L, share * H) / published;
        expect(ratio, `${A} m², ${H} m, z/H ${share}: ${ratio.toFixed(2)}`).toBeGreaterThan(0.6);
        expect(ratio, `${A} m², ${H} m, z/H ${share}: ${ratio.toFixed(2)}`).toBeLessThan(1.15);
      }
    }
  });

  it('holds exactly the smoke the plume delivered, while there is room for it', () => {
    const A = 400, H = 6, L = single(A, H);
    let mass = 0, heat = 0, z = H;
    for (let k = 0; k < 120; k++) {
      const q = heatRelease(k + 0.5);
      mass += plumeFlow(q, z);
      heat += (1 - FIRE.radiativeFraction) * (1 - FIRE.wallLoss) * q;
      z = H - (mass * 293 + heat) / 353 / A;
    }
    expect(L.heightM[120]!).toBeCloseTo(z, 1);
  });

  it('spills into the next room only once it is below the door head, and later there than in the room of the fire', () => {
    const [a, b] = fillRooms({ areas: [40, 40], heights: [2.7, 2.7], doorways: [{ a: 0, b: 1, widthM: 0.9 }], fireSpace: 0 });
    const reachesDoor = at(a!, FIRE.doorHeadM);
    expect(b!.heightM[reachesDoor - 2]!).toBeCloseTo(2.7, 6);
    expect(at(b!, 1.8)).toBeGreaterThan(at(a!, 1.8));
  });
});

describe('what a fire does to people', () => {
  const plan = (hazards: Plan['hazards'], people = 30) => makeRoomPlan({ w: 12, h: 8, exits: [{ side: 'right', width: 1.2 }], clusters: [{ rect: [1, 1, 11, 7], people }], hazards });

  it('people who can see it leave at once instead of waiting for their reaction to the alarm', () => {
    const last = (p: Plan) => { const ctx = buildSimContext({ ...p, response: 'slow' }); return simulateRun(ctx, sampleAgents(ctx, new SeededRandom(4)), {}).lastCompletion; };
    expect(last(plan([fireAt(2, 4)]))).toBeLessThan(last(plan([])) - 20);
  });

  it('nobody walks through the flames or the heat beside them', () => {
    const ctx = buildSimContext(plan([fireAt(6, 4)], 60));
    const r = simulateRun(ctx, sampleAgents(ctx, new SeededRandom(2)), { trace: true });
    for (const f of r.trace!) {
      if (f.t < 20) continue; // whoever was standing beside it has walked clear by now
      for (let i = 0; i < f.status.length; i++) if (f.status[i] === 1) expect(Math.hypot(f.pos[2 * i]! - 6, f.pos[2 * i + 1]! - 4)).toBeGreaterThan(heatRadius(f.t - 2) - 0.4);
    }
    expect(r.casualties).toBe(0);
  });

  it('smoke overhead harms nobody; at head height it slows people and the dose mounts', () => {
    const ctx = buildSimContext(plan([fireAt(2, 4)]));
    const f = ctx.hazards.fires[0]!;
    const cell = Array.from(f.spaceOf).findIndex((s, i) => s >= 0 && f.dist[i]! > 8);
    const down = f.smokeAt[cell]!;
    expect(f.ceilingAt[cell]!).toBeLessThan(down);
    expect(fireDoseRate([f], cell, down - 2)).toBe(0);
    expect(speedInSmoke([f], cell, down - 2, 1.3)).toBe(1.3);
    expect(speedInSmoke([f], cell, down + 30, 1.3)).toBeLessThan(0.7);
    expect(fireDoseRate([f], cell, down + 200)).toBeGreaterThan(fireDoseRate([f], cell, down + 30));
  });

  it('a higher ceiling keeps the smoke off people for longer', () => {
    const p = plan([fireAt(2, 4)]);
    const low = buildSimContext(p).hazards.fires[0]!.untenableAt[0]!;
    const high = buildSimContext({ ...p, container: { buildingId: 'b', buildingName: 'b', levelId: 'l', levelName: 'l', elevationM: 0, heightM: 4.5 } }).hazards.fires[0]!.untenableAt[0]!;
    expect(high).toBeGreaterThan(low + 20);
  });
});
