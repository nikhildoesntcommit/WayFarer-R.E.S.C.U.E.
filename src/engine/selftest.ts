/**
 * Self-test and benchmark cases (ENG-13, ENG-16). The same small set of plans is run:
 *  - in the unit tests, against results recorded in golden.json;
 *  - in every browser engine by the browser tests, through the Diagnostics page, against the same golden.json;
 *  - on a user's own device from the Diagnostics page ("Check this device"), which is how a phone we have never seen
 *    can be shown to compute exactly what every other device computes.
 * A fingerprint is a hash of the raw bits of the results, so agreement means bit-for-bit agreement.
 */
import { buildDemoPlan } from '../demo/demoPlan';
import { deriveGeometry, emptyPlan, placeDoor, rebuildPlan } from '../draw/tools';
import type { GroupMix, Plan, WorldPolygon } from '../types';
import { deriveExits } from '../utils/exits';
import { deriveSeed, SeededRandom } from '../utils/seeds';
import { buildSimContext, sampleAgents, simulateRun } from './agents';
import { runMonteCarloSync } from './pipeline';

const rect = (x0: number, y0: number, x1: number, y1: number): WorldPolygon => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const ADULTS: GroupMix = { adult: 1, child: 0, elderly: 0, wheelchair: 0 };

/** A rectangular room with doors at given points of its walls; ids are fixed so that nothing depends on a random id. */
export function boxRoom(w: number, h: number, doors: { wall: 'south' | 'east' | 'north' | 'west'; at: number; width: number }[], people: number, area: WorldPolygon, mix: GroupMix = ADULTS): Plan {
  let plan = emptyPlan('self-test', 'draw');
  plan.id = 'selftest';
  plan.createdAt = 0;
  plan.updatedAt = 0;
  plan.wallSegments = [
    { id: 'south', a: { x: 0, y: 0 }, b: { x: w, y: 0 } }, { id: 'east', a: { x: w, y: 0 }, b: { x: w, y: h } },
    { id: 'north', a: { x: w, y: h }, b: { x: 0, y: h } }, { id: 'west', a: { x: 0, y: h }, b: { x: 0, y: 0 } },
  ];
  plan = deriveGeometry(plan);
  doors.forEach((d, i) => {
    const p = d.wall === 'south' ? { x: d.at, y: 0 } : d.wall === 'north' ? { x: d.at, y: h } : d.wall === 'east' ? { x: w, y: d.at } : { x: 0, y: d.at };
    const door = placeDoor(plan, d.wall, p, d.width);
    if (!door) throw new Error('self-test door does not fit');
    door.id = `door-${i + 1}`;
    plan.doors.push(door);
  });
  plan.clusters = [{ id: 'people', label: 'People', polygonWorld: area, people, groupMix: mix }];
  return deriveExits(rebuildPlan(plan));
}

export interface GoldenCase { id: string; title: string; plan: () => Plan; trials: number; seed: number }

export const GOLDEN_CASES: GoldenCase[] = [
  {
    id: 'two-exits', title: '40 people, two exits', trials: 4, seed: 11,
    plan: () => boxRoom(12, 8, [{ wall: 'south', at: 6, width: 1.0 }, { wall: 'north', at: 6, width: 1.0 }], 40, rect(2, 2, 10, 6)),
  },
  {
    id: 'rooms-zone-fire', title: 'Two rooms, an interior door, slow floor, a hazard zone and a fire', trials: 3, seed: 23,
    plan: () => {
      let p = boxRoom(20, 8, [{ wall: 'east', at: 4, width: 1.6 }], 50, rect(1, 1, 8, 7), { adult: 0.6, child: 0.2, elderly: 0.15, wheelchair: 0.05 });
      p = deriveGeometry({ ...p, wallSegments: [...(p.wallSegments ?? []), { id: 'mid', a: { x: 10, y: 0 }, b: { x: 10, y: 8 } }] });
      const d = placeDoor(p, 'mid', { x: 10, y: 4 }, 0.9);
      if (!d) throw new Error('self-test door does not fit');
      d.id = 'door-mid';
      p = deriveExits(rebuildPlan({
        ...p, doors: [...p.doors, d],
        zones: [{ id: 'steps', kind: 'stairs', label: 'Stairs', polygonWorld: rect(12, 2, 15, 6), speedFactor: 0.5 }],
        hazards: [
          { id: 'fire', kind: 'fire_origin', polygonWorld: [{ x: 2, y: 6.5 }], activeAtSeconds: 10 },
          { id: 'zone', kind: 'no_go_zone', effect: 'closed', polygonWorld: rect(16, 0.5, 18, 2.5), activeAtSeconds: 5 },
        ],
      }));
      return p;
    },
  },
  { id: 'demo', title: 'The example building: 545 people, four exits, a fire', trials: 2, seed: 42, plan: buildDemoPlan },
];

/** FNV-1a over raw bytes, as eight hex digits. */
function fnv(bytes: Uint8Array, h = 0x811c9dc5): number {
  for (let i = 0; i < bytes.length; i++) { h ^= bytes[i]!; h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

export interface Fingerprint { id: string; hash: string; p95: number; evacuated: number; casualties: number; remaining: number }

/** Run one case and reduce everything it produced to a fingerprint of the exact bits. */
export function fingerprint(c: GoldenCase): Fingerprint {
  const r = runMonteCarloSync(c.plan(), c.trials, c.seed).result;
  let h = fnv(new Uint8Array(r.exitTimes.buffer, r.exitTimes.byteOffset, r.exitTimes.byteLength));
  h = fnv(new Uint8Array(r.completionTimes.buffer, r.completionTimes.byteOffset, r.completionTimes.byteLength), h);
  h = fnv(new Uint8Array(r.densityHeatmap.buffer, r.densityHeatmap.byteOffset, r.densityHeatmap.byteLength), h);
  // the crowd maps and the split of people's time as well (ENG-08, ANL-01): they must not depend on the machine either
  for (const m of [r.maps!.meanDensity, r.maps!.delayS, r.maps!.pressurePeak, r.maps!.congestedS]) h = fnv(new Uint8Array(m.buffer, m.byteOffset, m.byteLength), h);
  h = fnv(new Uint8Array(Float64Array.from([r.timeSplit!.react, r.timeSplit!.free, r.timeSplit!.delayed, r.crushPeople ?? 0, ...(r.losPersonSeconds ?? [])]).buffer), h);
  h = fnv(new Uint8Array(Float64Array.from([r.p50, r.p95, r.mean, r.evacuated, r.casualties, r.remaining, r.ci95P95Lower, r.ci95P95Upper]).buffer), h);
  return { id: c.id, hash: h.toString(16).padStart(8, '0'), p95: r.p95, evacuated: r.evacuated, casualties: r.casualties, remaining: r.remaining };
}

// ---- benchmark ----
export interface BenchRow { people: number; setupMs: number; trialMs: number; simulatedS: number }

/** One trial of a hall with a realistic crowd: set-up time and the median of `repeats` runs of the trial itself. */
export function benchCase(people: number, repeats = 3, now: () => number = () => performance.now()): BenchRow {
  const side = Math.sqrt(people / 0.7);
  const w = side * 1.25;
  const h = side * 0.8;
  const plan = boxRoom(w, h, [{ wall: 'south', at: w / 2, width: 2.4 }, { wall: 'east', at: h / 2, width: 1.8 }, { wall: 'north', at: w / 2, width: 2.4 }], people, rect(2, 2, w - 2, h - 2), { adult: 0.72, child: 0.18, elderly: 0.08, wheelchair: 0.02 });
  const t0 = now();
  const ctx = buildSimContext(plan);
  const setupMs = now() - t0;
  const times: number[] = [];
  let simulatedS = 0;
  for (let k = 0; k < repeats; k++) {
    const agents = sampleAgents(ctx, new SeededRandom(deriveSeed(1, k)));
    const t1 = now();
    const r = simulateRun(ctx, agents, {});
    times.push(now() - t1);
    simulatedS = r.lastCompletion;
  }
  times.sort((a, b) => a - b);
  return { people, setupMs, trialMs: times[times.length >> 1]!, simulatedS };
}

export const BENCH_SIZES = [100, 500, 1200, 3000] as const;
