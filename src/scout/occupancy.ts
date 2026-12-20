import type { TraceFrame } from '../engine/agents';
import { buildSimContext } from '../engine/agents';
import { replayTrial, runMonteCarloSync, runTrial } from '../engine/pipeline';
import { SANITY } from '../constants';
import { polygonArea } from '../utils/geo';
import { percentileSorted } from '../utils/stats';
import { buildFromSpec } from '../templates/catalogue';
import type { Plan } from '../types';

/**
 * From a live head count to an evacuation time. S.C.O.U.T. says how many people are inside; this module puts exactly
 * that many into the plan of the room and runs the simulator briefly to say how long they would need to get out. The
 * full 200-trial simulation is one tap away.
 */

export interface RoomSpec {
  /** inside width (along the door wall), m */
  widthM: number;
  /** inside depth, m */
  depthM: number;
  /** clear width of the door S.C.O.U.T. watches, m */
  doorWidthM: number;
  /** a second door on the opposite wall (null = one door only), m */
  secondDoorWidthM: number | null;
  response: NonNullable<Plan['response']>;
  /** floor space each person needs, m² (an assumption the user sets); limits the safe number however fast the exits are */
  areaPerPersonM2: number;
}

export const DEFAULT_ROOM: RoomSpec = { widthM: 8, depthM: 6, doorWidthM: 0.9, secondDoorWidthM: null, response: 'drilled', areaPerPersonM2: 1 };

/** How many people the floor of the room holds at the chosen space per person (the people area: the room less 0.5 m all round). */
export function floorLimit(spec: RoomSpec): number {
  return Math.max(1, Math.floor(standingArea(spec) / Math.max(0.3, spec.areaPerPersonM2 || 1)));
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The floor people can stand on: the room less a strip of 0.5 m along every wall, m². */
export const standingArea = (spec: RoomSpec): number => (clamp(spec.widthM, 3, 40) - 1) * (clamp(spec.depthM, 3, 40) - 1);

/** How many people can be in this plan at all, spread as they are now, before one of its areas is fuller than a body allows. */
export function mostThatFit(plan: Plan): number {
  const total = peopleIn(plan);
  let most = Infinity;
  for (const c of plan.clusters) if (c.people > 0) most = Math.min(most, (polygonArea(c.polygonWorld) * SANITY.impossibleDensity * total) / c.people);
  return Math.floor(most);
}

/** A plain rectangular room with the counted door in the middle of the front wall, people spread over the floor. */
export function roomPlan(spec: RoomSpec, people = 20): Plan {
  const w = clamp(spec.widthM, 3, 40);
  const d = clamp(spec.depthM, 3, 40);
  const dw = clamp(spec.doorWidthM, 0.6, Math.min(3, w - 0.6));
  const doors = [{ id: 'scout-door', wall: 'r-s', at: [w / 2, 0] as [number, number], width: dw }];
  if (spec.secondDoorWidthM) doors.push({ id: 'second-door', wall: 'r-n', at: [w / 2, d] as [number, number], width: clamp(spec.secondDoorWidthM, 0.6, Math.min(3, w - 0.6)) });
  const m = 0.5;
  return buildFromSpec('S.C.O.U.T. room', {
    walls: { 'r-s': [0, 0, w, 0], 'r-e': [w, 0, w, d], 'r-n': [w, d, 0, d], 'r-w': [0, d, 0, 0] },
    doors,
    areas: [{ label: 'People counted by S.C.O.U.T.', rect: [m, m, w - m, d - m], people: Math.max(1, Math.round(people)) }],
    response: spec.response,
  });
}

/** Every people area and hotspot scaled so that the plan holds exactly `n` people (largest-remainder rounding). */
export function withPeople(plan: Plan, n: number): Plan {
  const target = Math.max(0, Math.round(n));
  const items = [...plan.clusters.map((c) => c.people), ...plan.hotspots.map((h) => h.people)];
  const total = items.reduce((s, v) => s + v, 0);
  if (!items.length) return plan;
  const shares = total > 0 ? items.map((v) => v / total) : items.map(() => 1 / items.length);
  const raw = shares.map((s) => s * target);
  const out = raw.map(Math.floor);
  let left = target - out.reduce((s, v) => s + v, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) { if (left <= 0) break; out[i]!++; left--; }
  const k = plan.clusters.length;
  return {
    ...plan,
    clusters: plan.clusters.map((c, i) => ({ ...c, people: out[i]! })),
    hotspots: plan.hotspots.map((h, i) => ({ ...h, people: out[k + i]! })),
  };
}

export const peopleIn = (plan: Plan) => plan.clusters.reduce((s, c) => s + c.people, 0) + plan.hotspots.reduce((s, h) => s + h.people, 0);

export interface WatchedRun { p50: number; p95: number; trials: number; lastS: number; trace: TraceFrame[]; /** when the last person was out, trial by trial */ last: number[] }

/** A short run of the simulator, with the trial nearest the typical time to play back. Fewer trials for a bigger crowd, so that it answers in about a second. */
export function watchRun(plan: Plan, wanted?: number): WatchedRun | null {
  try {
    const ctx = buildSimContext(plan);
    const trials = wanted ?? Math.max(8, Math.min(40, Math.round(2400 / Math.max(1, peopleIn(plan)))));
    const last = Array.from({ length: trials }, (_, k) => runTrial(ctx, plan.masterSeed, k, { trace: false }).lastCompletion);
    const sorted = Float64Array.from(last).sort();
    const p50 = percentileSorted(sorted, 50);
    const k = last.reduce((best, v, i) => (Math.abs(v - p50) < Math.abs(last[best]! - p50) ? i : best), 0);
    return { p50, p95: percentileSorted(sorted, 95), trials, lastS: last[k]!, trace: replayTrial(ctx, plan.masterSeed, k).trace, last };
  } catch {
    return null;
  }
}

export interface QuickRun { people: number; p50: number; p95: number; trials: number; /** an average person's seconds: before setting off, walking, and waiting behind others */ split?: { react: number; walk: number; wait: number } }

/**
 * A short run of the real simulator (not the trained estimator) with exactly `n` people: the same model as the full
 * 200-trial run, with fewer trials, so it keeps up with people walking in and out. It also honours the reaction preset
 * (drilled, typical, slow), which the estimator does not see.
 */
export function quickRun(plan: Plan, n: number, trials = 24): QuickRun | null {
  if (n <= 0) return null;
  try {
    const r = runMonteCarloSync(withPeople(plan, n), trials, plan.masterSeed).result;
    const t = r.timeSplit;
    return { people: n, p50: r.p50, p95: r.p95, trials, ...(t ? { split: { react: t.react, walk: t.free, wait: t.delayed } } : {}) };
  } catch {
    return null;
  }
}

/**
 * The largest head count whose last person is out within `targetS` in 95 % of trials, found by bisection over short
 * simulator runs that share their random numbers (so a bigger crowd is never luckier than a smaller one by chance).
 * Null when even one person takes longer, or the plan cannot be simulated. The search stops at `limit` people.
 */
export function safeOccupancy(plan: Plan, targetS: number, trials = 10, limit = 240): number | null {
  const memo = new Map<number, boolean>();
  const ok = (n: number) => {
    if (!memo.has(n)) { const r = quickRun(plan, n, trials); memo.set(n, r !== null && r.p95 <= targetS); }
    return memo.get(n)!;
  };
  if (!ok(1)) return null;
  let lo = 1;
  let hi = 8;
  while (hi <= limit && ok(hi)) { lo = hi; hi *= 2; }
  if (hi > limit) { if (ok(limit)) return limit; hi = limit; }
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (ok(mid)) lo = mid; else hi = mid;
  }
  return lo;
}
