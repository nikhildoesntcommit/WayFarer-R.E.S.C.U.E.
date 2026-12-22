/**
 * Verification cases for the building engine (V4). Each function sets up a small, checkable situation, runs the real
 * simulator and returns what was MEASURED. `npm run validate` writes the numbers to VALIDATION.md, so the
 * document can never claim something the code does not do.
 * Several cases follow the idea of the RiMEA guideline's test cases (free walking speed, flow through a door, turning a
 * corner, exit allocation); this is not a claim of RiMEA conformance.
 */
import { deriveGeometry, placeDoor } from '../../draw/tools';
import type { Plan } from '../../types';
import { deriveExits } from '../../utils/exits';
import { SeededRandom } from '../../utils/seeds';
import { buildSimContext, sampleAgents, simulateRun, type SimOptions } from '../agents';
import { doorCapacity } from '../doors';
import { replayTrial } from '../pipeline';
import { weidmannSpeed } from '../speed';
import { makeRoomPlan } from './rooms';

export const PLAIN: SimOptions = { noPreMovement: true, noGroups: true, noParamUncertainty: true };

/** One person walks a 40 m corridor at 1.33 m/s (RiMEA test 1 expects 26 to 34 s). */
export function freeWalk(speed = 1.33, zoneFactor?: number): { seconds: number; expected: number; distanceM: number } {
  let plan = makeRoomPlan({ w: 42, h: 2, exits: [{ side: 'right', width: 1.6 }], clusters: [{ rect: [0.5, 0.75, 1.0, 1.25], people: 1 }] });
  if (zoneFactor) plan = { ...plan, zones: [{ id: 'z', kind: 'stairs', label: 'Stairs', polygonWorld: [{ x: -1, y: -1 }, { x: 43, y: -1 }, { x: 43, y: 3 }, { x: -1, y: 3 }], speedFactor: zoneFactor }] };
  const ctx = buildSimContext(plan);
  const a = sampleAgents(ctx, new SeededRandom(1), PLAIN);
  a[0]!.freeSpeed = speed;
  const r = simulateRun(ctx, a, PLAIN);
  const distanceM = 42 - a[0]!.x;
  return { seconds: r.lastCompletion, expected: distanceM / (speed * (zoneFactor ?? 1)), distanceM };
}

/** 200 people leave a 12 m room through one door: the steady flow (persons 20 to 180), with and without the SFPE limit. */
export function doorFlow(widthM: number, capped: boolean, opts: SimOptions = {}): { flow: number; specific: number; sfpe: number; lastS: number; out: number; wallCrossings: number } {
  const plan = makeRoomPlan({ w: 12, h: 12, exits: [{ side: 'bottom', width: widthM }], clusters: [{ rect: [1, 1, 11, 9], people: 200 }] });
  const ctx = buildSimContext(plan);
  const res = simulateRun(ctx, sampleAgents(ctx, new SeededRandom(1), PLAIN), { ...PLAIN, noDoorCap: !capped, ...opts });
  const ts = res.evacuationTimes.slice().sort((a, b) => a - b);
  const flow = ts.length >= 180 ? 160 / (ts[179]! - ts[19]!) : NaN;
  return { flow, specific: flow / widthM, sfpe: doorCapacity(widthM), lastS: res.lastCompletion, out: ts.length, wallCrossings: res.wallViolations };
}

/**
 * Speed against density, measured the way experiments do: a 4 m long measuring area in a 4 m wide corridor, sampled every
 * 2 s while a column of people walks through. A narrower exit downstream holds the crowd back and gives the dense points.
 */
export function fundamentalDiagram(): { density: number; speed: number; weidmann: number; samples: number }[] {
  const bins = new Map<number, { v: number; n: number }>();
  const run = (people: number, exitW: number) => {
    const plan = makeRoomPlan({ w: 60, h: 4, exits: [{ side: 'right', width: exitW }], clusters: [{ rect: [0.3, 0.3, 40, 3.7], people }] });
    const ctx = buildSimContext(plan);
    const a = sampleAgents(ctx, new SeededRandom(2), PLAIN);
    for (const p of a) p.freeSpeed = 1.34;
    const tr = simulateRun(ctx, a, { ...PLAIN, noDoorCap: true, trace: true }).trace!;
    const AREA = 4 * 3.6;
    const count = (f: typeof tr[number], x0: number, x1: number) => {
      let n = 0;
      for (let i = 0; i < a.length; i++) if (f.status[i] !== 3 && f.pos[2 * i]! > x0 && f.pos[2 * i]! < x1) n++;
      return n;
    };
    for (let k = 20; k + 4 < tr.length; k += 4) {
      const f0 = tr[k]!;
      const f1 = tr[k + 4]!;
      let s = 0;
      let n = 0;
      for (let i = 0; i < a.length; i++) {
        const x0 = f0.pos[2 * i]!;
        if (f0.status[i] !== 3 && f1.status[i] !== 3 && x0 > 44 && x0 < 48) { s += (f1.pos[2 * i]! - x0) / (f1.t - f0.t); n++; }
      }
      if (n < 5) continue;
      // steady states only: the crowd just upstream and just downstream is about as dense, and the count is not changing
      const up = count(f0, 40, 44);
      const down = count(f0, 48, 52);
      const later = count(f1, 44, 48);
      const n0 = count(f0, 44, 48);
      if (Math.abs(up - n0) > 0.25 * n0 || Math.abs(down - n0) > 0.25 * n0 || Math.abs(later - n0) > 0.2 * n0) continue;
      const b = Math.round((n0 / AREA) * 2) / 2;
      const e = bins.get(b) ?? { v: 0, n: 0 };
      e.v += s / n;
      e.n++;
      bins.set(b, e);
    }
  };
  run(60, 3.6); run(110, 3.6); run(160, 3.6); run(220, 3.6); run(300, 3.6);
  for (const w of [2.8, 2.4, 2.0, 1.6, 1.2, 0.9]) run(450, w);
  return [...bins].filter(([, e]) => e.n >= 4).sort((a, b) => a[0] - b[0]).map(([b, e]) => ({ density: b, speed: e.v / e.n, weidmann: weidmannSpeed(b), samples: e.n }));
}

/** Two rooms joined by one interior door; the only exit is in the far room. Returns the plan (with or without the door). */
export function twoRoomPlan(interiorDoorM: number | null, people = 60): Plan {
  let plan = makeRoomPlan({ w: 20, h: 8, exits: [{ side: 'right', width: 2.4 }], clusters: [{ rect: [1, 1, 8, 7], people }] });
  plan = deriveGeometry({ ...plan, wallSegments: [...(plan.wallSegments ?? []), { id: 'wall-mid', a: { x: 10, y: 0 }, b: { x: 10, y: 8 } }] });
  if (interiorDoorM !== null) {
    const d = placeDoor(plan, 'wall-mid', { x: 10, y: 4 }, interiorDoorM);
    if (!d) throw new Error('door did not fit');
    d.id = 'door-mid';
    plan = deriveExits(deriveGeometry({ ...plan, doors: [...plan.doors, d] }));
  }
  return plan;
}

/** Flow through the interior door of the two-room plan: it must not beat the SFPE figure for that door. */
export function interiorDoorFlow(widthM: number): { flow: number; sfpe: number; out: number; remaining: number; wallCrossings: number } {
  const ctx = buildSimContext(twoRoomPlan(widthM, 120));
  const res = simulateRun(ctx, sampleAgents(ctx, new SeededRandom(3), PLAIN), PLAIN);
  const ts = res.evacuationTimes.slice().sort((a, b) => a - b);
  const flow = ts.length >= 100 ? 80 / (ts[99]! - ts[19]!) : NaN;
  return { flow, sfpe: doorCapacity(widthM), out: ts.length, remaining: res.remaining, wallCrossings: res.wallViolations };
}

/** 20 people walk round a corner in an L-shaped corridor 2 m wide (RiMEA test 6): everyone out, nobody through a wall. */
export function cornerTurn(): { out: number; remaining: number; wallCrossings: number; lastS: number } {
  let plan = makeRoomPlan({ w: 12, h: 12, exits: [{ side: 'top', width: 1.6, at: 11 }], clusters: [{ rect: [0.5, 0.4, 5, 1.6], people: 20 }] });
  // block out the inner 10 m x 10 m: what is left is an L of two 2 m corridors
  plan = deriveGeometry({ ...plan, wallSegments: [...(plan.wallSegments ?? []), { id: 'in-1', a: { x: 0, y: 2 }, b: { x: 10, y: 2 } }, { id: 'in-2', a: { x: 10, y: 2 }, b: { x: 10, y: 12 } }] });
  plan = deriveExits(plan);
  const ctx = buildSimContext(plan);
  const res = simulateRun(ctx, sampleAgents(ctx, new SeededRandom(4), PLAIN), PLAIN);
  return { out: res.evacuationTimes.length, remaining: res.remaining, wallCrossings: res.wallViolations, lastS: res.lastCompletion };
}

/** A large hall with a realistic crowd: wall-clock cost of one trial on this machine. */
export function timing(people: number): { people: number; setupMs: number; trialMs: number; lastS: number; remaining: number } {
  const side = Math.sqrt(people / 0.7);
  const plan = makeRoomPlan({ w: side * 1.25, h: side * 0.8, exits: [{ side: 'bottom', width: 2.4 }, { side: 'right', width: 1.8 }, { side: 'top', width: 2.4 }], clusters: [{ rect: [2, 2, side * 1.25 - 2, side * 0.8 - 2], people }] });
  const t0 = performance.now();
  const ctx = buildSimContext(plan);
  const t1 = performance.now();
  const r = simulateRun(ctx, sampleAgents(ctx, new SeededRandom(1)), {});
  return { people, setupMs: t1 - t0, trialMs: performance.now() - t1, lastS: r.lastCompletion, remaining: r.remaining };
}

/**
 * Pacing to and fro: how often people turn right round. Counted from the recorded half-seconds of one evacuation: two
 * steps in a row, each longer than 5 cm, more than a right angle apart. People in a queue shuffle and stop; they do not pace.
 */
export function pacing(room: 'classroom' | 'hall'): { turnsPer10s: number; people: number } {
  const plan = room === 'classroom'
    ? makeRoomPlan({ w: 7, h: 7, exits: [{ side: 'right', width: 0.9 }], clusters: [{ rect: [0.5, 0.5, 6, 6.5], people: 31 }] })
    : makeRoomPlan({ w: 20, h: 15, exits: [{ side: 'right', width: 2 }], clusters: [{ rect: [1, 1, 18, 14], people: 200 }] });
  let turns = 0;
  let walkedS = 0;
  let people = 0;
  for (let trial = 0; trial < 5; trial++) {
    const { trace } = replayTrial(plan, 42, trial);
    people = trace[0]!.status.length;
    for (let k = 1; k < trace.length; k++) {
      const c = trace[k]!, b = trace[k - 1]!, a = trace[k - 2];
      for (let i = 0; i < people; i++) {
        if (c.status[i] !== 1 && c.status[i] !== 2) continue;
        walkedS += c.t - b.t;
        if (!a) continue;
        const x1 = b.pos[2 * i]! - a.pos[2 * i]!, y1 = b.pos[2 * i + 1]! - a.pos[2 * i + 1]!;
        const x2 = c.pos[2 * i]! - b.pos[2 * i]!, y2 = c.pos[2 * i + 1]! - b.pos[2 * i + 1]!;
        if (Math.hypot(x1, y1) > 0.05 && Math.hypot(x2, y2) > 0.05 && x1 * x2 + y1 * y2 < 0) turns++;
      }
    }
  }
  return { turnsPer10s: (10 * turns) / walkedS, people };
}
