/**
 * Component verification cases (VV-02, VV-04). Each case builds a small, checkable situation taken from a published test
 * suite (NIST Technical Note 1822, the IMO guidelines MSC.1/Circ.1533 annex 3, the RiMEA guideline 4.1.2 annex), runs
 * the real simulator and returns what was MEASURED together with what the test expects.
 *
 * The same list drives two things, so they cannot drift apart:
 *   - `npm run validate` writes the measured values to VALIDATION.md;
 *   - docs/vv/matrix.md (src/engine/vv/matrix.ts) maps every published test to a case here, or says why it has none.
 *
 * Where a published figure could not be read exactly, the dimensions chosen are stated in the case's `setup` text.
 * Running a suite's tests is not a claim of conformance with that suite.
 */
import { PRE_MOVEMENT, RESPONSE_PRESETS, SIM, WALKING_SPEED, type ResponsePreset } from '../../constants';
import type { Plan } from '../../types';
import { dexp, dlog } from '../../utils/dmath';
import { SeededRandom } from '../../utils/seeds';
import { buildSimContext } from '../context';
import { doorCapacity } from '../doors';
import { doorwayFlow, fillRooms } from '../fire';
import { roomReactionS, spaceAreas } from '../reaction';
import { simulateRun } from '../run';
import { sampleAgents } from '../sampling';
import type { RunResult, SimOptions, TraceFrame } from '../simTypes';
import { fundamentalDiagram } from './measure';
import { HALF_WALL, outlineWalls, PLAIN, rectWalls, rotator, vvPlan, type Seg } from './build';

export interface VvOutcome {
  pass: boolean;
  /** One line: what the test expects. */
  expected: string;
  /** One line: what the simulator did. */
  measured: string;
  /** The numbers behind `measured`, for the regression lock (VV-23). */
  values: Record<string, number>;
}

export interface VvCase {
  id: string;
  title: string;
  /** analytical = compared with a hand calculation or an assignment; emergent = behaviour that has to come out of the model. */
  kind: 'analytical' | 'emergent';
  setup: string;
  /** Seconds-scale cases run in the ordinary unit tests; slow ones only in the validation run. */
  slow?: boolean;
  /**
   * Set when the model is known not to meet the test's expectation. The case is still run and reported, and its
   * figures are locked, so that a fix (or a regression) is noticed either way.
   */
  knownDeviation?: string;
  run: () => VvOutcome;
}

const f = (v: number, d = 2): string => (Number.isFinite(v) ? v.toFixed(d) : 'n/a');

// ---------------------------------------------------------------------------------------------------------------------
// small statistics (test-side only)
// ---------------------------------------------------------------------------------------------------------------------

/** Standard normal distribution function (Abramowitz & Stegun 26.2.17, absolute error below 7.5e-8). */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * dexp((-z * z) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - p : p;
}

/** Kolmogorov-Smirnov distance between a sample and a continuous distribution function. */
export function ksDistance(sample: number[], cdf: (x: number) => number): number {
  const s = sample.slice().sort((a, b) => a - b);
  const n = s.length;
  let d = 0;
  for (let i = 0; i < n; i++) {
    const F = cdf(s[i]!);
    d = Math.max(d, Math.abs((i + 1) / n - F), Math.abs(i / n - F));
  }
  return d;
}

/** The largest KS distance a sample of n from the stated distribution exceeds once in a thousand times. */
export const ksLimit = (n: number): number => 1.95 / Math.sqrt(n);

function run1(plan: Plan, seed: number, opts: SimOptions, tweak?: (a: ReturnType<typeof sampleAgents>) => void): { r: RunResult; agents: ReturnType<typeof sampleAgents> } {
  const ctx = buildSimContext(plan);
  const agents = sampleAgents(ctx, new SeededRandom(seed), opts);
  tweak?.(agents);
  return { r: simulateRun(ctx, agents, opts), agents };
}

const sortedTimes = (r: RunResult): number[] => r.evacuationTimes.slice().sort((a, b) => a - b);

// ---------------------------------------------------------------------------------------------------------------------
// 1. Walking speed in a corridor (NIST Verif.2.1, IMO test 1, RiMEA test 1)
// ---------------------------------------------------------------------------------------------------------------------

export function corridorWalk(rotateDeg: number, speed = 1, metresPerCell?: number): { seconds: number; expected: number } {
  const L = 40.6;
  const plan = vvPlan({
    walls: rectWalls(0, -1 - HALF_WALL, L, 1 + HALF_WALL),
    doors: [{ id: 'exit-A', wall: 'w-right', at: [L, 0], width: 1.6 }],
    areas: [{ rect: [0.3, -0.3, 0.9, 0.3], people: 1 }],
    rotateDeg,
    metresPerCell,
  });
  const R = rotator(rotateDeg);
  const { r } = run1(plan, 1, PLAIN, (a) => { const p = R(0.6, 0); a[0]!.x = p.x; a[0]!.y = p.y; a[0]!.freeSpeed = speed; });
  return { seconds: r.lastCompletion, expected: (L - 0.6) / speed };
}

// ---------------------------------------------------------------------------------------------------------------------
// 2. Pre-movement (NIST Verif.1.1, IMO test 5, RiMEA test 5)
// ---------------------------------------------------------------------------------------------------------------------

const room8x5 = (people: number, response?: Plan['response']): Plan =>
  vvPlan({ walls: rectWalls(0, 0, 8, 5), doors: [{ id: 'exit-A', wall: 'w-right', at: [8, 2.5], width: 1.0 }], areas: [{ rect: [0.5, 0.5, 7, 4.5], people }], response });

/** Ten people given start times 10, 20, ... 100 s: when does each one actually begin to move? */
export function assignedStarts(): { worstLateS: number; worstEarlyS: number; starts: number[] } {
  const opts: SimOptions = { noGroups: true, noParamUncertainty: true, trace: true };
  const assigned = Array.from({ length: 10 }, (_, k) => 10 + 10 * k);
  const { r } = run1(room8x5(10), 5, opts, (a) => a.forEach((p, k) => { p.preMovementDelay = assigned[k]!; }));
  const tr = r.trace as TraceFrame[];
  const starts = assigned.map((_, k) => tr.find((fr) => fr.status[k] !== 0)?.t ?? NaN);
  let late = 0;
  let early = 0;
  starts.forEach((t, k) => { late = Math.max(late, t - assigned[k]!); early = Math.max(early, assigned[k]! - t); });
  return { worstLateS: late, worstEarlyS: early, starts };
}

/** The reaction times the sampler draws against their stated distributions: the room's (one per trial), or a person's own. */
export function preMovementDistribution(preset: ResponsePreset | 'person'): { n: number; ks: number; limit: number; maxS: number; capS: number; atCapShare: number } {
  const own = preset === 'person';
  const ctx = buildSimContext(room8x5(own ? 10 : 1, own ? 'typical' : preset));
  const { median, sigma } = own ? { median: PRE_MOVEMENT.personMedian, sigma: PRE_MOVEMENT.personSigma } : { median: roomReactionS(preset, spaceAreas(ctx.grid)[0]!), sigma: RESPONSE_PRESETS[preset].sigma };
  const xs: number[] = [];
  for (let seed = 1; seed <= (own ? 300 : 3000); seed++) {
    for (const a of sampleAgents(ctx, new SeededRandom(seed), { noGroups: true, noParamUncertainty: true })) xs.push(own ? a.ownDelay! : a.preMovementDelay - a.ownDelay!);
  }
  const cap = median * dexp(sigma * PRE_MOVEMENT.tailZ);
  const body = xs.filter((x) => x < cap * (1 - 1e-9));
  // the distribution is a lognormal cut at its 99th percentile: the continuous part is compared as such, the atom at the cut separately
  const ks = ksDistance(body, (x) => normalCdf(dlog(x / median) / sigma) / normalCdf(PRE_MOVEMENT.tailZ));
  return { n: xs.length, ks, limit: ksLimit(body.length), maxS: Math.max(...xs), capS: cap, atCapShare: (xs.length - body.length) / xs.length };
}

// ---------------------------------------------------------------------------------------------------------------------
// 3. Demographics (NIST Verif.2.4, IMO test 7, RiMEA test 7)
// ---------------------------------------------------------------------------------------------------------------------

const KINDS = ['adult', 'child', 'elderly', 'wheelchair'] as const;

/** 100 people of each kind in a 100 m square room, over 30 trials: are the free walking speeds the stated truncated normals? */
export function demographics(): { kind: string; n: number; ks: number; limit: number; min: number; max: number; lo: number; hi: number }[] {
  const q: [number, number, number, number][] = [[1, 1, 49, 49], [51, 1, 99, 49], [1, 51, 49, 99], [51, 51, 99, 99]];
  const plan = vvPlan({
    walls: rectWalls(0, 0, 100, 100),
    doors: [{ id: 'exit-A', wall: 'w-right', at: [100, 50], width: 2 }],
    areas: KINDS.map((k, i) => ({ id: k, rect: q[i]!, people: 100, mix: { adult: 0, child: 0, elderly: 0, wheelchair: 0, [k]: 1 } })),
  });
  const ctx = buildSimContext(plan);
  const by: number[][] = KINDS.map(() => []);
  for (let seed = 1; seed <= 30; seed++) for (const a of sampleAgents(ctx, new SeededRandom(seed), { noGroups: true, noParamUncertainty: true, noPreMovement: true })) by[a.clusterIdx]!.push(a.freeSpeed);
  return KINDS.map((k, i) => {
    const mean = WALKING_SPEED[`${k}Mean`];
    const sd = WALKING_SPEED[`${k}StdDev`];
    const lo = WALKING_SPEED[`${k}Min`];
    const hi = WALKING_SPEED[`${k}Max`];
    const A = normalCdf((lo - mean) / sd);
    const B = normalCdf((hi - mean) / sd);
    const xs = by[i]!;
    return { kind: k, n: xs.length, ks: ksDistance(xs, (x) => (normalCdf((x - mean) / sd) - A) / (B - A)), limit: ksLimit(xs.length), min: Math.min(...xs), max: Math.max(...xs), lo, hi };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// 4. Corner (NIST Verif.2.3, IMO test 6, RiMEA test 6)
// ---------------------------------------------------------------------------------------------------------------------

/** Twenty people at one end of an L-shaped corridor 2 m wide walk round the corner at 1 m/s. */
export function corner(): { out: number; remaining: number; wallCrossings: number; lastS: number } {
  const h = HALF_WALL;
  const plan = vvPlan({
    // two 2 m corridors, each 10 m long measured to the outer corner
    walls: outlineWalls([[0, -h], [10 + h, -h], [10 + h, 10], [8 - h, 10], [8 - h, 2 + h], [0, 2 + h]]),
    doors: [{ id: 'exit-A', wall: 'o-2', at: [9, 10], width: 1.6 }],
    areas: [{ rect: [0.3, 0.2, 4.3, 1.8], people: 20 }],
  });
  const { r } = run1(plan, 4, PLAIN, (a) => a.forEach((p) => { p.freeSpeed = 1; }));
  return { out: r.evacuationTimes.length, remaining: r.remaining, wallCrossings: r.wallViolations, lastS: r.lastCompletion };
}

// ---------------------------------------------------------------------------------------------------------------------
// 5. Flow through an exit (NIST Verif.5.2, IMO test 4)
// ---------------------------------------------------------------------------------------------------------------------

/** 100 people in an 8 m by 5 m room with a 1 m exit: the flow over the whole period and the busiest 5 s. */
export function exitFlow(capped: boolean): { out: number; overall: number; peak5s: number; capacity: number; lastS: number } {
  const { r } = run1(room8x5(100), 1, { ...PLAIN, noDoorCap: !capped });
  const ts = sortedTimes(r);
  let peak = 0;
  for (let i = 0, j = 0; i < ts.length; i++) {
    while (ts[i]! - ts[j]! > 5) j++;
    peak = Math.max(peak, (i - j + 1) / 5);
  }
  return { out: ts.length, overall: ts.length > 1 ? (ts.length - 1) / (ts[ts.length - 1]! - ts[0]!) : NaN, peak5s: peak, capacity: doorCapacity(1.0), lastS: r.lastCompletion };
}

// ---------------------------------------------------------------------------------------------------------------------
// 6. Exit route allocation (NIST Verif.3.1, IMO test 10, RiMEA test 10)
// ---------------------------------------------------------------------------------------------------------------------

/** Twelve rooms off a corridor, 23 people; rooms 1-4 and 7-10 are told to use the main exit, the rest the secondary exit. */
export function exitAllocation(): { people: number; out: number; wrongExit: number; wouldHaveChosenOther: number } {
  const walls: Record<string, Seg> = { ...rectWalls(0, 0, 18, 8), 'c-low': [0, 3, 18, 3], 'c-high': [0, 5, 18, 5] };
  for (let k = 1; k < 6; k++) { walls[`p-low-${k}`] = [3 * k, 0, 3 * k, 3]; walls[`p-high-${k}`] = [3 * k, 5, 3 * k, 8]; }
  const doors = [
    { id: 'main', wall: 'w-left', at: [0, 4] as [number, number], width: 1.2 },
    { id: 'secondary', wall: 'w-right', at: [18, 4] as [number, number], width: 1.2 },
  ];
  const areas: NonNullable<Parameters<typeof vvPlan>[0]['areas']> = [];
  for (let room = 1; room <= 12; room++) {
    const col = (room - 1) % 6;
    const top = room <= 6;
    doors.push({ id: `room-${room}`, wall: top ? 'c-high' : 'c-low', at: [3 * col + 1.5, top ? 5 : 3], width: 0.9 });
    const toMain = [1, 2, 3, 4, 7, 8, 9, 10].includes(room);
    areas.push({ id: `room-${room}`, rect: top ? [3 * col + 0.5, 5.6, 3 * col + 2.5, 7.5] : [3 * col + 0.5, 0.5, 3 * col + 2.5, 2.4], people: room === 12 ? 1 : 2, exit: toMain ? 'main' : 'secondary' });
  }
  const plan = vvPlan({ walls, doors, areas });
  const ctx = buildSimContext(plan);
  const opts: SimOptions = { noPreMovement: true, noGroups: true, noParamUncertainty: true };
  const r = simulateRun(ctx, sampleAgents(ctx, new SeededRandom(7), opts), opts);
  let wrong = 0;
  ctx.clusters.forEach((cl, c) => {
    const want = ctx.exitIndex.get(plan.clusterExitAssignment![cl.id]!)!;
    r.clusterExitCounts[c]!.forEach((n, e) => { if (e !== want) wrong += n; });
  });
  // how many of the same people would have walked to the other exit had nothing been allocated (shows the allocation did something)
  const free = buildSimContext({ ...plan, clusterExitAssignment: {} });
  let other = 0;
  sampleAgents(free, new SeededRandom(7), opts).forEach((a) => { if (a.exitChoice !== plan.clusterExitAssignment![a.clusterId]) other++; });
  return { people: ctx.totalPeople, out: r.evacuationTimes.length, wrongExit: wrong, wouldHaveChosenOther: other };
}

// ---------------------------------------------------------------------------------------------------------------------
// 7. Dynamic availability of exits (NIST Verif.4.1)
// ---------------------------------------------------------------------------------------------------------------------

/** One person, equidistant from two exits; exit 1 closes after 1 s. Over many trials, is exit 1 ever used? */
export function dynamicExit(): { trials: number; choseExit1First: number; usedExit1: number; out: number } {
  const plan = vvPlan({
    walls: rectWalls(0, 0, 10, 15),
    doors: [{ id: 'exit-1', wall: 'w-left', at: [0, 12], width: 1 }, { id: 'exit-2', wall: 'w-right', at: [10, 12], width: 1 }],
    areas: [{ rect: [4.5, 0.6, 5.5, 1.4], people: 1 }],
    hazards: [{ id: 'close-1', kind: 'blocked_exit', doorId: 'exit-1', activeAtSeconds: 1 }],
  });
  const ctx = buildSimContext(plan);
  const trials = 60;
  let first = 0;
  let used = 0;
  let out = 0;
  for (let seed = 1; seed <= trials; seed++) {
    const a = sampleAgents(ctx, new SeededRandom(seed), PLAIN);
    a[0]!.x = 5; a[0]!.y = 1; a[0]!.freeSpeed = 1;
    if (a[0]!.exitChoice === 'exit-1') first++;
    const r = simulateRun(ctx, a, PLAIN);
    used += r.exitLoads.get('exit-1') ?? 0;
    out += r.evacuationTimes.length;
  }
  return { trials, choseExit1First: first, usedExit1: used, out };
}

// ---------------------------------------------------------------------------------------------------------------------
// 8. A crowd leaving a large room by four exits, then by two (IMO test 9, RiMEA test 9)
// ---------------------------------------------------------------------------------------------------------------------

export function largeRoom(doors: number[]): { out: number; lastS: number } {
  const all = [
    { id: 'door-1', wall: 'w-top', at: [10, 20] as [number, number], width: 1 },
    { id: 'door-2', wall: 'w-top', at: [20, 20] as [number, number], width: 1 },
    { id: 'door-3', wall: 'w-bottom', at: [10, 0] as [number, number], width: 1 },
    { id: 'door-4', wall: 'w-bottom', at: [20, 0] as [number, number], width: 1 },
  ];
  const plan = vvPlan({ walls: rectWalls(0, 0, 30, 20), doors: all.filter((_, i) => doors.includes(i + 1)), areas: [{ rect: [0.5, 0.5, 29.5, 19.5], people: 1000 }] });
  const { r } = run1(plan, 9, { ...PLAIN, staticRouting: true });
  return { out: r.evacuationTimes.length, lastS: r.lastCompletion };
}

// ---------------------------------------------------------------------------------------------------------------------
// 9. Choice between a near and a far exit (RiMEA test 11)
// ---------------------------------------------------------------------------------------------------------------------

export function twoExitChoice(): { out: number; shareNear: number; shareFar: number; meanWaitNearS: number; lastS: number } {
  const plan = vvPlan({
    walls: rectWalls(0, 0, 30, 20),
    doors: [{ id: 'exit-1', wall: 'w-top', at: [21.5, 20], width: 1 }, { id: 'exit-2', wall: 'w-top', at: [27.5, 20], width: 1 }],
    areas: [{ rect: [0.4, 0.4, 15.6, 19.6], people: 1000 }], // about 3.4 persons/m², filled from the left
  });
  const { r } = run1(plan, 11, PLAIN);
  const near = r.exitLoads.get('exit-1') ?? 0;
  const far = r.exitLoads.get('exit-2') ?? 0;
  return { out: r.evacuationTimes.length, shareNear: near / 1000, shareFar: far / 1000, meanWaitNearS: r.queueCount[0]! > 0 ? r.queueWaitSum[0]! / r.queueCount[0]! : 0, lastS: r.lastCompletion };
}

// ---------------------------------------------------------------------------------------------------------------------
// 10. Bottlenecks (RiMEA tests 12b, 12c, 12d)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Rooms 10 m square in a row, joined by passages `widthM` clear and `lengthM` long; 150 people start in the first room
 * and the far side of the last room is open (one 8 m exit, with no capacity limit, so only the passages are tested).
 * Returns when the first room is empty and the flow through each passage.
 */
export function bottleneck(widthM: number, lengthM: number, rooms = 2): { out: number; room1EmptyS: number; lastS: number; flows: number[]; peakInRoom2: number } {
  const hw = widthM / 2 + HALF_WALL;
  const pts: [number, number][] = [];
  const upper: [number, number][] = [];
  const lineX: number[] = [];
  for (let k = 0; k < rooms; k++) {
    const x = k * (10 + lengthM);
    pts.push([x, 0], [x + 10, 0]);
    upper.push([x, 10], [x + 10, 10]);
    if (k < rooms - 1) {
      pts.push([x + 10, 5 - hw], [x + 10 + lengthM, 5 - hw]);
      upper.push([x + 10, 5 + hw], [x + 10 + lengthM, 5 + hw]);
      lineX.push(x + 10 + lengthM / 2);
    }
  }
  const endX = (rooms - 1) * (10 + lengthM) + 10;
  // the outline: along the bottom left to right, then back along the top
  const outline = [...pts, ...upper.reverse()];
  const walls = outlineWalls(outline);
  const rightWall = Object.keys(walls).find((id) => { const s = walls[id]!; return s[0] === endX && s[2] === endX; })!;
  const plan = vvPlan({ walls, doors: [{ id: 'exit-A', wall: rightWall, at: [endX, 5], width: 8 }], areas: [{ rect: [1, 1, 9, 9], people: 150 }] });
  const opts: SimOptions = { ...PLAIN, noDoorCap: true, trace: true };
  const { r } = run1(plan, 12, opts);
  const tr = r.trace as TraceFrame[];
  const N = 150;
  // when did each person cross each passage (first frame beyond its middle)?
  const cross = lineX.map(() => new Array<number>(N).fill(NaN));
  let room1Empty = NaN;
  let peak2 = 0;
  for (const fr of tr) {
    let in1 = 0;
    let in2 = 0;
    for (let i = 0; i < N; i++) {
      const px = fr.pos[2 * i]!;
      const gone = fr.status[i] === 3;
      if (!gone && px < 10) in1++;
      if (!gone && px > 10 + lengthM && px < 20 + lengthM) in2++;
      lineX.forEach((lx, k) => { if (Number.isNaN(cross[k]![i]!) && (gone || px > lx)) cross[k]![i] = fr.t; });
    }
    if (in1 === 0 && Number.isNaN(room1Empty)) room1Empty = fr.t;
    if (in1 > 0) room1Empty = NaN;
    if (rooms > 2) peak2 = Math.max(peak2, in2);
  }
  const flows = cross.map((c) => {
    const s = c.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
    // steady part: persons 20 to 130
    return s.length >= 131 ? 110 / (s[130]! - s[20]!) : NaN;
  });
  return { out: r.evacuationTimes.length, room1EmptyS: room1Empty, lastS: r.lastCompletion, flows, peakInRoom2: peak2 };
}

// ---------------------------------------------------------------------------------------------------------------------
// 11. A large crowd round a corner (RiMEA test 15)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * 500 people start in a 30 m by 6 m area and walk along a 6 m corridor to its open end. 'corner' turns left through 90
 * degrees (inner path 34 m, outer path 46 m after the start area); 'short' and 'long' are straight corridors of those lengths.
 */
export function crowdCorner(shape: 'corner' | 'short' | 'long'): { out: number; lastS: number } {
  const S = 30; // start area length
  const h = HALF_WALL;
  let walls: Record<string, Seg>;
  let door: { id: string; wall: string; at: [number, number]; width: number };
  if (shape === 'corner') {
    // horizontal leg to x = S + 20, then a vertical leg 6 m wide up to y = 26
    walls = outlineWalls([[0, -h], [S + 20 + h, -h], [S + 20 + h, 26], [S + 14 - h, 26], [S + 14 - h, 6 + h], [0, 6 + h]]);
    door = { id: 'exit-A', wall: 'o-2', at: [S + 17, 26], width: 5.6 };
  } else {
    const L = S + (shape === 'short' ? 34 : 46);
    walls = rectWalls(0, -h, L, 6 + h);
    door = { id: 'exit-A', wall: 'w-right', at: [L, 3], width: 5.6 };
  }
  const plan = vvPlan({ walls, doors: [door], areas: [{ rect: [0.3, 0.3, S, 5.7], people: 500 }] });
  // the same 500 people in each geometry (same seed, same start area), no door limit: the corridor itself is what is tested
  const { r } = run1(plan, 15, { ...PLAIN, noDoorCap: true });
  return { out: r.evacuationTimes.length, lastS: r.lastCompletion };
}

// ---------------------------------------------------------------------------------------------------------------------
// the registry
// ---------------------------------------------------------------------------------------------------------------------

// ---------------------------------------------------------------------------------------------------------------------
// 11. Analytical cases against a hand calculation (VV-04): a crowd draining through a door, and a door served by a
//     known arrival rate (a single-server queue with deterministic service)
// ---------------------------------------------------------------------------------------------------------------------

/** People packed in front of a door: once the queue stands, person k leaves 1/c after person k-1 (c = the door's capacity). */
export function doorDrain(width = 1.0, people = 60): { measuredS: number; handS: number; capacity: number; out: number } {
  const plan = vvPlan({ walls: rectWalls(0, 0, 10, 6), doors: [{ id: 'd', wall: 'w-right', at: [10, 3], width }], areas: [{ rect: [5, 1, 9.5, 5], people }] });
  const ts = sortedTimes(run1(plan, 3, PLAIN).r);
  const c = doorCapacity(width);
  // the 10th to the 50th person: the queue is formed and not yet emptying
  return { measuredS: ts[49]! - ts[9]!, handS: 40 / c, capacity: c, out: ts.length };
}

/**
 * People released one by one at a fixed rate towards a door from a small area just inside it. If they arrive faster
 * than the door serves (rate above capacity) a queue forms and they leave one every 1/c; if slower, nobody waits and
 * they leave at the rate they were released. Either way the hand calculation is exact for the steady part.
 */
export function servedQueue(arrivalPerS: number, width = 1.0, people = 50): { measuredS: number; handS: number; capacity: number; out: number; queued: boolean } {
  const plan = vvPlan({ walls: rectWalls(0, 0, 8, 6), doors: [{ id: 'd', wall: 'w-right', at: [8, 3], width }], areas: [{ rect: [5.5, 2, 7, 4], people }] });
  const c = doorCapacity(width);
  const opts: SimOptions = { noGroups: true, noParamUncertainty: true };
  // release order by distance to the door, so that each person released is the next to arrive
  const { r } = run1(plan, 7, opts, (a) => {
    const order = a.map((p, k) => ({ k, d: Math.hypot(8 - p.x, 3 - p.y) })).sort((x, y) => x.d - y.d);
    order.forEach((o, rank) => { a[o.k]!.preMovementDelay = 5 + rank / arrivalPerS; });
  });
  const ts = sortedTimes(r);
  const queued = arrivalPerS > c;
  const rate = queued ? c : arrivalPerS;
  return { measuredS: ts[39]! - ts[9]!, handS: 30 / rate, capacity: c, out: ts.length, queued };
}

export const VV_CASES: VvCase[] = [
  {
    id: 'door-drain',
    title: 'A crowd waiting at a door drains at the door\'s capacity',
    kind: 'analytical',
    setup: '60 people packed in front of a 1 m door, no reaction time. Hand calculation: once the queue stands, one person leaves every 1/c seconds, c being the SFPE capacity of the door; the 10th to the 50th person take 40/c.',
    run: () => {
      const d = doorDrain();
      const err = Math.abs(d.measuredS - d.handS) / d.handS;
      return {
        pass: d.out === 60 && err < 0.02,
        expected: `${f(d.handS, 1)} s from the 10th to the 50th person (40 / ${f(d.capacity)} persons/s), within 2 %`,
        measured: `${f(d.measuredS, 1)} s (${f(err * 100, 1)} % off)`,
        values: { measuredS: d.measuredS, handS: d.handS, err },
      };
    },
  },
  {
    id: 'served-queue',
    title: 'A door fed at a known rate: a queue forms only when people arrive faster than it serves',
    kind: 'analytical',
    setup: '50 people released one at a time just inside a 1 m door, first at twice the door\'s capacity, then at half of it. Hand calculation: at twice the capacity they leave one every 1/c; at half, at the rate they were released, with no queue.',
    run: () => {
      const fast = servedQueue(2 * doorCapacity(1.0));
      const slow = servedQueue(0.5 * doorCapacity(1.0));
      const ef = Math.abs(fast.measuredS - fast.handS) / fast.handS;
      const es = Math.abs(slow.measuredS - slow.handS) / slow.handS;
      return {
        pass: fast.out === 50 && slow.out === 50 && ef < 0.02 && es < 0.02,
        expected: `10th to 40th person: ${f(fast.handS, 1)} s when fed faster than the door serves, ${f(slow.handS, 1)} s when fed more slowly; each within 2 %`,
        measured: `${f(fast.measuredS, 1)} s (${f(ef * 100, 1)} % off) and ${f(slow.measuredS, 1)} s (${f(es * 100, 1)} % off)`,
        values: { fastS: fast.measuredS, slowS: slow.measuredS, ef, es },
      };
    },
  },

  {
    id: 'corridor-speed',
    title: 'Keeping an assigned walking speed in a corridor',
    kind: 'analytical',
    setup: 'One person, assigned 1 m/s, walks 40 m along a corridor 2 m wide; repeated with the corridor at 45 degrees to the grid and on a coarser and a finer grid.',
    run: () => {
      const a = corridorWalk(0);
      const b = corridorWalk(45);
      const c = corridorWalk(0, 1, 0.5);
      const d = corridorWalk(45, 1, 0.125);
      const worst = Math.max(...[a, b, c, d].map((r) => Math.abs(r.seconds - r.expected) / r.expected));
      return {
        pass: worst < 0.02,
        expected: '40.0 s, within 2 % at either angle and on any grid',
        measured: `${f(a.seconds)} s at 0 degrees, ${f(b.seconds)} s at 45 degrees; ${f(c.seconds)} s on 0.5 m cells, ${f(d.seconds)} s at 45 degrees on 0.125 m cells`,
        values: { at0: a.seconds, at45: b.seconds, coarse: c.seconds, fine45: d.seconds, worstError: worst },
      };
    },
  },
  {
    id: 'premovement-assigned',
    title: 'People start to move at their assigned time',
    kind: 'analytical',
    setup: 'Ten people in an 8 m by 5 m room with a 1 m exit, given start times of 10, 20, ... 100 s (evenly spread over 10 to 100 s).',
    run: () => {
      const r = assignedStarts();
      return {
        pass: r.worstEarlyS <= 0 && r.worstLateS <= SIM.traceIntervalS + SIM.dtS + 1e-6,
        expected: `nobody moves before their time; everyone is moving within one recording interval (${SIM.traceIntervalS} s) of it`,
        measured: `earliest start ${f(-r.worstEarlyS, 1)} s relative to the assigned time, latest ${f(r.worstLateS, 1)} s after it`,
        values: { worstLateS: r.worstLateS, worstEarlyS: r.worstEarlyS },
      };
    },
  },
  {
    id: 'premovement-distribution',
    title: 'Reaction times follow the stated distribution',
    kind: 'analytical',
    setup: 'The reaction time of a room (3,000 trials for each of drilled, typical, slow and asleep) and the further delay of each person in it (3,000 draws), each compared with the lognormal stated for a room of that size, cut at the 99th percentile (Kolmogorov-Smirnov distance).',
    run: () => {
      const rs = (['drilled', 'typical', 'slow', 'asleep', 'person'] as const).map((p) => ({ p, ...preMovementDistribution(p) }));
      const ok = rs.every((r) => r.ks < r.limit && r.maxS <= r.capS * (1 + 1e-9) && Math.abs(r.atCapShare - 0.01) < 0.006);
      const values: Record<string, number> = {};
      rs.forEach((r) => { values[`ks_${r.p}`] = r.ks; values[`max_${r.p}`] = r.maxS; });
      return {
        pass: ok,
        expected: `distance below ${f(rs[0]!.limit, 3)} (the 1-in-1,000 limit for ${rs[0]!.n} draws); nobody later than the cut; about 1 % exactly at the cut`,
        measured: rs.map((r) => `${r.p}: distance ${f(r.ks, 3)}, latest ${f(r.maxS, 0)} s (cut ${f(r.capS, 0)} s), ${f(r.atCapShare * 100, 1)} % at the cut`).join('; '),
        values,
      };
    },
  },
  {
    id: 'demographics',
    title: 'Walking speeds follow the stated distribution for each kind of person',
    kind: 'analytical',
    setup: '100 people of each kind (adult, child, older adult, wheelchair user) in a 100 m square room, 30 trials: free walking speeds against the stated truncated normal distributions.',
    run: () => {
      const rs = demographics();
      const values: Record<string, number> = {};
      rs.forEach((r) => { values[`ks_${r.kind}`] = r.ks; });
      return {
        pass: rs.every((r) => r.ks < r.limit && r.min >= r.lo && r.max <= r.hi),
        expected: `distance below ${f(rs[0]!.limit, 3)} for each kind; every speed inside the stated range`,
        measured: rs.map((r) => `${r.kind}: distance ${f(r.ks, 3)}, range ${f(r.min)} to ${f(r.max)} m/s (allowed ${f(r.lo)} to ${f(r.hi)})`).join('; '),
        values,
      };
    },
  },
  {
    id: 'corner',
    title: 'Movement round a corner without crossing a wall',
    kind: 'analytical',
    setup: 'Twenty people, 1 m/s, immediate response, start in a 2 m by 4 m area at one end of an L-shaped corridor 2 m wide.',
    run: () => {
      const r = corner();
      return {
        pass: r.out === 20 && r.remaining === 0 && r.wallCrossings === 0,
        expected: 'all 20 pass the corner; no step crosses a wall',
        measured: `${r.out} out, ${r.remaining} left inside, ${r.wallCrossings} wall crossings, last out at ${f(r.lastS, 1)} s`,
        values: { out: r.out, wallCrossings: r.wallCrossings, lastS: r.lastS },
      };
    },
  },
  {
    id: 'exit-flow-limit',
    title: 'Flow through a 1 m exit does not exceed the limit',
    kind: 'analytical',
    setup: '100 people (2.5 persons/m²) in an 8 m by 5 m room with a 1 m exit in the middle of a 5 m wall. Limit of the IMO test: 1.33 persons/s. The app holds a door to its SFPE capacity, which for 1 m is lower.',
    run: () => {
      const c = exitFlow(true);
      const u = exitFlow(false);
      return {
        pass: c.out === 100 && c.overall <= c.capacity * 1.01 && c.peak5s <= 1.33 && c.overall <= 1.33,
        expected: `never above 1.33 persons/s; with the door limit on, not above the door's capacity of ${f(c.capacity)} persons/s`,
        measured: `${f(c.overall)} persons/s over the whole period, ${f(c.peak5s)} in the busiest 5 s (door limit on). With the limit off the movement model alone gives ${f(u.overall)} persons/s, which is why the limit is kept on`,
        values: { overall: c.overall, peak5s: c.peak5s, uncapped: u.overall },
      };
    },
  },
  {
    id: 'exit-allocation',
    title: 'People use the exit they were allocated',
    kind: 'analytical',
    setup: 'A corridor with twelve rooms and 23 people. Rooms 1 to 4 and 7 to 10 are allocated the main exit, the others the secondary exit. (Room and corridor sizes chosen here: rooms 3 m square, corridor 2 m by 18 m.)',
    run: () => {
      const r = exitAllocation();
      return {
        pass: r.people === 23 && r.out === 23 && r.wrongExit === 0 && r.wouldHaveChosenOther > 0,
        expected: 'all 23 leave by their allocated exit',
        measured: `${r.out} of ${r.people} out, ${r.wrongExit} by the wrong exit (${r.wouldHaveChosenOther} of them would have chosen the other exit if left to themselves)`,
        values: { out: r.out, wrongExit: r.wrongExit, wouldHaveChosenOther: r.wouldHaveChosenOther },
      };
    },
  },
  {
    id: 'dynamic-exit',
    title: 'An exit that closes is not used',
    kind: 'analytical',
    setup: 'One person, 1 m/s, in a 10 m by 15 m room, the same distance from two 1 m exits. Exit 1 becomes unavailable after 1 s. 60 trials.',
    run: () => {
      const r = dynamicExit();
      return {
        pass: r.usedExit1 === 0 && r.out === r.trials && r.choseExit1First > 0,
        expected: 'exit 1 is never used; the person always gets out by exit 2',
        measured: `exit 1 used ${r.usedExit1} times in ${r.trials} trials (the person had first chosen it in ${r.choseExit1First}); out in ${r.out}`,
        values: { usedExit1: r.usedExit1, choseExit1First: r.choseExit1First, out: r.out },
      };
    },
  },
  {
    id: 'large-room-doors',
    title: 'Closing two of four exits roughly doubles the time to empty a large room',
    kind: 'emergent',
    slow: true,
    setup: '1,000 people spread evenly over a 30 m by 20 m room with four 1 m exits; everyone uses the nearest exit. Then exits 1 and 2 are closed. (Room size chosen here; the published figure gives four 1 m exits.)',
    run: () => {
      const four = largeRoom([1, 2, 3, 4]);
      const two = largeRoom([3, 4]);
      const ratio = two.lastS / four.lastS;
      return {
        pass: four.out === 1000 && two.out === 1000 && ratio > 1.7 && ratio < 2.3,
        expected: 'about twice as long with two exits (accepted here: 1.7 to 2.3 times)',
        measured: `${f(four.lastS, 0)} s with four exits, ${f(two.lastS, 0)} s with two: ${f(ratio)} times`,
        values: { fourS: four.lastS, twoS: two.lastS, ratio },
      };
    },
  },
  {
    id: 'two-exit-choice',
    title: 'Most people take the nearer exit, some the farther one',
    kind: 'emergent',
    slow: true,
    setup: '1,000 people fill the left of a 30 m by 20 m room at about 3.4 persons/m². Two 1 m exits on one wall, exit 1 nearer to the crowd, exit 2 five metres beyond it.',
    run: () => {
      const r = twoExitChoice();
      return {
        pass: r.out === 1000 && r.shareNear > r.shareFar && r.shareFar > 0.05 && r.meanWaitNearS > 5,
        expected: 'the nearer exit is preferred and a queue forms there; some people use the farther exit instead',
        measured: `${f(r.shareNear * 100, 0)} % by the nearer exit (mean wait there ${f(r.meanWaitNearS, 0)} s), ${f(r.shareFar * 100, 0)} % by the farther; all ${r.out} out in ${f(r.lastS, 0)} s`,
        values: { shareNear: r.shareNear, shareFar: r.shareFar, waitNear: r.meanWaitNearS, lastS: r.lastS },
      };
    },
  },
  {
    id: 'bottleneck-width',
    title: 'A wider passage passes more people',
    kind: 'emergent',
    setup: '150 people leave a 10 m square room through a passage 4 m long into a second room. Passage 0.8, 1.0 and 1.2 m clear. No door limit applies to a passage between walls, so this is the movement model alone.',
    run: () => {
      const rs = [0.8, 1.0, 1.2].map((w) => ({ w, ...bottleneck(w, 4) }));
      const fl = rs.map((r) => r.flows[0]!);
      return {
        pass: rs.every((r) => r.out === 150) && fl[0]! < fl[1]! && fl[1]! < fl[2]!,
        expected: 'flow rises with width',
        measured: rs.map((r) => `${r.w.toFixed(1)} m: ${f(r.flows[0]!)} persons/s (${f(r.flows[0]! / r.w)} per metre)`).join('; '),
        values: { flow08: fl[0]!, flow10: fl[1]!, flow12: fl[2]! },
      };
    },
  },
  {
    id: 'bottleneck-length',
    title: 'A longer passage takes longer to clear the room behind it',
    kind: 'emergent',
    setup: '150 people leave a 10 m square room through a passage 1.0 m clear: once 0.4 m long (a doorway), once 4 m long (a short corridor).',
    run: () => {
      const s = bottleneck(1.0, 0.4);
      const l = bottleneck(1.0, 4);
      return {
        pass: s.out === 150 && l.out === 150 && l.room1EmptyS > s.room1EmptyS,
        expected: 'the room empties later through the long passage',
        measured: `room empty at ${f(s.room1EmptyS, 1)} s through the doorway (${f(s.flows[0]!)} persons/s), ${f(l.room1EmptyS, 1)} s through the corridor (${f(l.flows[0]!)} persons/s)`,
        values: { shortS: s.room1EmptyS, longS: l.room1EmptyS, shortFlow: s.flows[0]!, longFlow: l.flows[0]! },
      };
    },
  },
  {
    id: 'bottleneck-series',
    title: 'Two identical passages in a row',
    kind: 'emergent',
    setup: '150 people cross three 10 m square rooms joined by two identical passages (1.0 m clear, 0.4 m long). The published test asks for the numbers in each room and the flows to be reported.',
    run: () => {
      const r = bottleneck(1.0, 0.4, 3);
      return {
        pass: r.out === 150 && r.flows[1]! <= r.flows[0]! * 1.1,
        expected: 'everyone gets through; the second passage cannot pass more than the first delivers',
        measured: `first passage ${f(r.flows[0]!)} persons/s, second ${f(r.flows[1]!)} persons/s; at most ${r.peakInRoom2} people in the middle room at once; all out at ${f(r.lastS, 0)} s`,
        values: { flow1: r.flows[0]!, flow2: r.flows[1]!, peakMiddle: r.peakInRoom2, lastS: r.lastS },
      };
    },
  },
  {
    id: 'crowd-corner',
    title: 'A large crowd round a corner takes between the shortest and the longest straight route',
    kind: 'emergent',
    slow: true,
    knownDeviation: 'The crowd takes about 6 % longer round the corner than along the longer straight corridor, where it should take a little less. People move out to the free side of the corner once the inside is full, but not quite as evenly as real crowds do. Until version 5 the routing that does this was switched off for plans with one exit and no inner doors, this one among them, and the difference was a third. Published as a limit of the model.',
    setup: '500 people start in a 30 m by 6 m area and walk a 6 m wide corridor: straight for 34 m, round a right-angle corner (34 m along the inside, 46 m along the outside), straight for 46 m. (The start area is longer than in the published figure so that people do not start overlapping.)',
    run: () => {
      const s = crowdCorner('short');
      const c = crowdCorner('corner');
      const l = crowdCorner('long');
      return {
        pass: s.out === 500 && c.out === 500 && l.out === 500 && c.lastS >= s.lastS * 0.99 && c.lastS <= l.lastS * 1.01,
        expected: 'the corner result lies between the two straight results',
        measured: `${f(s.lastS, 1)} s straight (34 m), ${f(c.lastS, 1)} s round the corner, ${f(l.lastS, 1)} s straight (46 m)`,
        values: { shortS: s.lastS, cornerS: c.lastS, longS: l.lastS },
      };
    },
  },
];

/** Flow (speed times density) at each density the corridor measurement reached. */
export function flowDensity(): { density: number; speed: number; flow: number }[] {
  return fundamentalDiagram().map((p) => ({ density: p.density, speed: p.speed, flow: p.speed * p.density }));
}

VV_CASES.push({
  id: 'flow-density',
  title: 'Flow is lower in a very dense crowd than in a moderately dense one',
  kind: 'emergent',
  slow: true,
  setup: 'A column of people walks along a corridor 4 m wide towards an opening of varying width; speed and density are measured in a 4 m long area in steady conditions, the way corridor experiments are evaluated.',
  run: () => {
    const fd = flowDensity();
    const peak = fd.reduce((a, b) => (b.flow > a.flow ? b : a));
    const last = fd[fd.length - 1]!;
    const falling = fd.every((p, i) => i === 0 || p.speed <= fd[i - 1]!.speed + 0.03);
    const values: Record<string, number> = { peakFlow: peak.flow, peakAt: peak.density, flowAtDensest: last.flow };
    fd.forEach((p) => { values[`v_${p.density.toFixed(1)}`] = p.speed; });
    return {
      pass: fd.length >= 5 && falling && last.density > peak.density && last.flow < peak.flow,
      expected: 'speed falls as density rises; the flow at the highest density is below the flow at a moderate density',
      measured: `flow peaks at ${f(peak.flow)} persons/m/s at ${peak.density.toFixed(1)} persons/m² and is ${f(last.flow)} at ${last.density.toFixed(1)} persons/m²; speeds ${fd.map((p) => `${f(p.speed)} m/s at ${p.density.toFixed(1)}`).join(', ')}`,
      values,
    };
  },
});

/** Two exits facing each other, people spread evenly between them: the share who leave by the door people come in by. */
function mainDoorShare(who: NonNullable<Plan['exitKnowledge']>): number {
  const plan = vvPlan({
    walls: rectWalls(0, 0, 16, 10),
    doors: [{ id: 'main', wall: 'w-left', at: [0, 5], width: 1.6 }, { id: 'side', wall: 'w-right', at: [16, 5], width: 1.6 }],
    areas: [{ rect: [1, 1, 15, 9], people: 40 }],
  });
  plan.exitKnowledge = who;
  plan.doors = plan.doors.map((d) => (d.id === 'main' ? { ...d, entrance: true } : d));
  const ctx = buildSimContext(plan);
  let main = 0;
  let all = 0;
  for (let k = 0; k < 40; k++) {
    const r = simulateRun(ctx, sampleAgents(ctx, new SeededRandom(100 + k), PLAIN), PLAIN);
    for (const e of r.exitUsed) if (e >= 0) { all++; if (ctx.exitIds[e] === 'main') main++; }
  }
  return main / all;
}

VV_CASES.push({
  id: 'affiliation',
  title: 'People go back to the door they came in by as often as they did in the experiments',
  kind: 'emergent',
  setup: '40 people stand evenly between two equal exits, 40 times. If everybody took the nearer one, half would use each. Sime and Kimura (1988) saw 55 % leave a lecture theatre by its entrance; in a mock shop in Japan 71 % of the customers did.',
  run: () => {
    const all = mainDoorShare('all'), regular = mainDoorShare('regular'), visitors = mainDoorShare('visitors');
    return {
      pass: Math.abs(all - 0.5) < 0.04 && Math.abs(regular - 0.55) < 0.05 && Math.abs(visitors - 0.71) < 0.05,
      expected: '50 % when they know every exit, 55 % when they use the building, 71 % when they are visitors, each within 5 points',
      measured: `${f(100 * all, 0)} %, ${f(100 * regular, 0)} % and ${f(100 * visitors, 0)} %`,
      values: { all, regular, visitors },
    };
  },
}, {
  id: 'blocked-exit-found',
  title: 'Nobody knows that an exit is blocked before they reach it',
  kind: 'emergent',
  setup: 'One person stands 5 m from a blocked exit and 15 m from an open one. Somebody who knew would walk 15 m; a real person walks up to the blocked door first.',
  run: () => {
    const plan = vvPlan({
      walls: rectWalls(0, 0, 20, 4),
      doors: [{ id: 'near', wall: 'w-left', at: [0, 2], width: 1.2 }, { id: 'far', wall: 'w-right', at: [20, 2], width: 1.2 }],
      areas: [{ rect: [4.8, 1.8, 5.2, 2.2], people: 1 }],
      hazards: [{ id: 'b', kind: 'blocked_exit', doorId: 'near', activeAtSeconds: 0 }],
    });
    const { r } = run1(plan, 1, PLAIN, (a) => { a[0]!.x = 5; a[0]!.y = 2; a[0]!.freeSpeed = 1; });
    // to within sight of the shut door (about 2.5 m) and back over the whole room, against 15 m straight
    return {
      pass: r.lastCompletion > 18 && r.lastCompletion < 25,
      expected: 'between 18 s and 25 s at 1 m/s, not 15 s',
      measured: `${f(r.lastCompletion, 1)} s`,
      values: { seconds: r.lastCompletion },
    };
  },
}, {
  id: 'doorway-smoke-flow',
  title: 'Smoke leaves a burning room by its doorway as fast as it was measured to',
  kind: 'emergent',
  setup: 'A steady 62.9 kW fire against a wall or in a corner of a room 2.8 m square and 2.13 m high with well-insulated walls, and a doorway 1.83 m high of seven widths, as in the experiments of Steckler, Quintiere and Rinkinen (NBSIR 82-2520). A fire in the middle of so small a room is left out: the draught from the door bends its plume over, which no simple plume formula covers (the report finds two to three times the smoke).',
  run: () => {
    // mean of the corner (B) and wall (C) tests, kg/s, by door width in sixths of 0.74 m
    const tests: [number, number][] = [[2, 0.227], [3, 0.316], [4, 0.375], [5, 0.409], [6, 0.467], [7, 0.513], [8, 0.542]];
    const values: Record<string, number> = {};
    const ratios = tests.map(([sixths, seen]) => {
      const widthM = (0.74 * sixths) / 6;
      const { layers } = fillRooms({ areas: [2.8 * 2.8], heights: [2.13], doorways: [{ a: 0, b: -1, widthM, headM: 1.83 }], fireSpace: 0, wanted: () => 62.9, toLayer: 0.9 });
      const last = layers[0]!.heightM.length - 1;
      const flow = doorwayFlow(widthM, layers[0]!.heightM[last]!, layers[0]!.tempC[last]! + 273, 1.83);
      values[`door_${sixths}_6`] = flow;
      return flow / seen;
    });
    return {
      pass: ratios.every((q) => q > 0.78 && q < 1.22),
      expected: 'within 22 % of the measured flow at every door width (the measurements themselves are good to about 10 %)',
      measured: `${ratios.map((q) => `${q >= 1 ? '+' : ''}${f(100 * (q - 1), 0)} %`).join(', ')} from the narrowest door to the widest`,
      values,
    };
  },
});
