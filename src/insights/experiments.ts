/**
 * What the report tries out. A simulation says how long a building takes to empty; it does not say what to do about it.
 * To find that out the app changes one thing at a time (a door locked, a door widened, an exit added, the drill
 * practised) and runs the same people through again. Which changes are tried depends on the building.
 *
 * Every experiment uses the first trials of the main run over again: the same people, in the same places, reacting at the
 * same moment. The difference is then caused by the change and not by luck (uq/paired.ts).
 */
import { analyseCapacity } from '../analysis/network';
import { buildSpaceGraph, type SpaceGraph } from '../analysis/spaces';
import { ANALYSIS } from '../constants';
import { applyAction } from '../ai/findings';
import { buildSimContext } from '../engine/context';
import { runMonteCarlo } from '../engine/montecarlo';
import type { SimContext } from '../engine/simTypes';
import type { Door, Plan, SimulationResult } from '../types';
import { pairedComparison } from '../uq/paired';
import { column, quantile, trialTable } from '../uq/table';
import { closestOnSegment, dist } from '../utils/geo';
import { peopleSources, totalPeople } from '../utils/sources';
import { isFinalExitDoor } from '../utils/exits';
import { doorWallThickness } from '../draw/walls';
import { midOf, placesOf, type Places } from './places';

export type ExperimentKind = 'close' | 'widen-exit' | 'widen-exits' | 'widen-inner' | 'widen-both' | 'new-exit' | 'practised' | 'unpractised' | 'early-alarm' | 'send' | 'clear' | 'crowd';

export interface Experiment {
  id: string;
  kind: ExperimentKind;
  /** for the list of what was tried: "Exit A locked" */
  label: string;
  plan: Plan;
  /** the door, area or obstacle it is about */
  doorId?: string;
  areaId?: string;
  obstacle?: string;
  /** the door an experiment adds */
  door?: Door;
  addedPeople?: number;
}

export interface Outcome {
  id: string;
  kind: ExperimentKind;
  label: string;
  doorId?: string;
  areaId?: string;
  obstacle?: string;
  door?: Door;
  addedPeople?: number;
  /** how much later the last person is out (s, median over the paired trials); negative is sooner */
  deltaS: number;
  /** the 95 % interval on that does not include zero, and it is at least a second */
  sure: boolean;
  /** people not out, per trial, with the change and without it */
  notOut: number;
  notOutBefore: number;
  /** people through each exit, per trial */
  loads: Record<string, number>;
  /** people held in a dangerous press, per trial, with the change and without it */
  crush: number;
  crushBefore: number;
}

/** Trials per experiment: fixed by the size of the crowd, never by the speed of the device, so a report can be repeated. */
export function trialsFor(people: number): number {
  return people <= 200 ? 40 : people <= 500 ? 24 : 16;
}

const MAX_EXPERIMENTS = 14;
const r2 = (v: number) => Math.round(v * 100) / 100;

const widen = (plan: Plan, doorIds: string[]): Plan => doorIds.reduce((p, id) => {
  const d = p.doors.find((x) => x.id === id)!;
  return applyAction(p, { kind: 'widen_exit', doorId: id, newWidthM: r2(d.widthM * ANALYSIS.widenFactor) });
}, plan);

/** Inner doors that the people behind them need a good part of the evacuation to get through. */
export function slowInnerDoors(graph: SpaceGraph, typicalS: number): string[] {
  return graph.openings.filter((o) => {
    if (o.isExit || o.capacity <= 0) return false;
    // the people of the rooms on either side, shared over the ways out of that room
    const need = [o.a, o.b].map((s) => {
      if (s < 0) return 0;
      const ways = graph.openings.filter((x) => x.a === s || x.b === s).reduce((c, x) => c + x.capacity, 0);
      return ways > 0 ? graph.spaces[s]!.people / ways : 0;
    });
    return Math.max(...need) >= 0.15 * typicalS;
  }).map((o) => o.doorId);
}

/** Mean walk to the nearest exit and the doors-only time: what a new exit can shorten. Cheap enough to ask of every wall. */
function promise(plan: Plan): number {
  let ctx: SimContext;
  try { ctx = buildSimContext(plan); } catch { return Infinity; }
  const T = ctx.hazards.epochs[0]!.T;
  let sum = 0, w = 0;
  for (const c of ctx.clusters) for (const cell of c.cells) {
    let best = Infinity;
    for (const t of T) best = Math.min(best, t[cell]!);
    if (!Number.isFinite(best)) best = 120;
    const k = c.people / c.cells.length;
    sum += best * k; w += k;
  }
  return analyseCapacity(buildSpaceGraph(ctx)).drainTimeS + (w > 0 ? sum / w : 0);
}

/** The place in the outer walls where one more 1.2 m exit promises most. The simulation then says what it is really worth. */
export async function bestNewExit(plan: Plan, pause: () => Promise<void>): Promise<Door | null> {
  const width = 1.2;
  const exits = plan.doors.filter((d) => d.isExit);
  const spots: Door[] = [];
  for (const s of plan.wallSegments ?? []) {
    const len = dist(s.a, s.b);
    if (len < width + 0.6) continue;
    const ux = (s.b.x - s.a.x) / len, uy = (s.b.y - s.a.y) / len;
    const n = Math.max(1, Math.round(len / 3));
    for (let k = 0; k < n; k++) {
      const t = Math.min(len - width / 2 - 0.3, Math.max(width / 2 + 0.3, ((k + 0.5) / n) * len));
      const c = { x: s.a.x + ux * t, y: s.a.y + uy * t };
      const door: Door = { id: 'insight-new-exit', wallId: s.id, widthM: width, isExit: true, startWorld: { x: c.x - ux * width / 2, y: c.y - uy * width / 2 }, endWorld: { x: c.x + ux * width / 2, y: c.y + uy * width / 2 } };
      if (!isFinalExitDoor(door, plan.buildingPerimeterWorld, doorWallThickness(plan, s.id))) continue;
      if (plan.doors.some((d) => dist(midOf(d), c) < (d.isExit ? 3 : 1.5))) continue;
      // nothing standing in front of it
      if (plan.obstaclesWorld.some((o) => o.some((a, i) => closestOnSegment(c, a, o[(i + 1) % o.length]!).d < 1))) continue;
      spots.push(door);
    }
  }
  // at most two dozen, spread along the walls
  const step = Math.max(1, Math.ceil(spots.length / 24));
  let best: Door | null = null;
  let bestV = exits.length ? promise(plan) : Infinity;
  for (let i = 0; i < spots.length; i += step) {
    const v = promise(applyAction(plan, { kind: 'add_exit', door: spots[i]! }));
    if (v < bestV - 0.5) { bestV = v; best = spots[i]!; }
    await pause();
  }
  return best;
}

const scaledCrowd = (plan: Plan, by: number): Plan => ({
  ...plan,
  clusters: plan.clusters.map((c) => ({ ...c, people: Math.round(c.people * by) })),
  hotspots: (plan.hotspots ?? []).map((h) => ({ ...h, people: Math.round(h.people * by) })),
});

const without = <T,>(v: T[] | undefined, k: number): T[] | undefined => v?.filter((_, i) => i !== k);

/** The questions worth asking of this building. */
export async function chooseExperiments(plan: Plan, result: SimulationResult, pause: () => Promise<void> = () => Promise.resolve()): Promise<{ list: Experiment[]; places: Places; graph: SpaceGraph }> {
  const ctx = buildSimContext(plan);
  const graph = buildSpaceGraph(ctx);
  const places = placesOf(plan, graph);
  const total = totalPeople(plan);
  const list: Experiment[] = [];
  const exits = plan.doors.filter((d) => d.isExit && graph.openings.some((o) => o.doorId === d.id && o.capacity > 0))
    .sort((a, b) => (result.exitUtilisation[b.id] ?? 0) - (result.exitUtilisation[a.id] ?? 0));
  const name = (d: Door) => places.exit[d.id] ?? 'an exit';

  // what if a way out is lost
  if (exits.length > 1) {
    for (const d of exits.slice(0, 4)) {
      list.push({ id: `close-${d.id}`, kind: 'close', label: `${name(d)} locked`, doorId: d.id, plan: { ...plan, hazards: [...plan.hazards, { id: `insight-${d.id}`, kind: 'blocked_exit', doorId: d.id, activeAtSeconds: 0 }] } });
    }
  }
  // which doors hold people up
  const inner = slowInnerDoors(graph, result.p50);
  if (exits.length) {
    const ids = exits.map((d) => d.id);
    if (exits.length > 1) list.push({ id: 'widen-one', kind: 'widen-exit', doorId: ids[0], label: `${name(exits[0]!)} half as wide again`, plan: widen(plan, [ids[0]!]) });
    list.push({ id: 'widen-exits', kind: 'widen-exits', label: exits.length > 1 ? 'Every exit half as wide again' : `${name(exits[0]!)} half as wide again`, doorId: exits.length === 1 ? ids[0] : undefined, plan: widen(plan, ids) });
    if (inner.length) {
      list.push({ id: 'widen-inner', kind: 'widen-inner', label: inner.length > 1 ? 'Room doors half as wide again' : `${places.door[inner[0]!]} half as wide again`.replace(/^./, (c) => c.toUpperCase()), doorId: inner.length === 1 ? inner[0] : undefined, plan: widen(plan, inner) });
      list.push({ id: 'widen-both', kind: 'widen-both', label: inner.length > 1 ? 'Room doors and exits both wider' : 'That door and the exits both wider', plan: widen(plan, [...inner, ...ids]) });
    }
  }
  // one more way out, where it promises most
  const extra = await bestNewExit(plan, pause);
  if (extra) list.push({ id: 'new-exit', kind: 'new-exit', label: `A new 1.2 m exit ${places.where(extra)}`, door: extra, plan: applyAction(plan, { kind: 'add_exit', door: extra }) });

  // how people behave
  const response = plan.response ?? 'typical';
  if (response === 'typical' || response === 'slow') list.push({ id: 'practised', kind: 'practised', label: 'A practised drill', plan: { ...plan, response: 'drilled' } });
  else list.push({ id: 'unpractised', kind: 'unpractised', label: 'Nobody has practised', plan: { ...plan, response: 'typical' } });
  if (plan.alarmTimeSeconds >= 10) list.push({ id: 'early-alarm', kind: 'early-alarm', label: 'Alarm raised at once', plan: { ...plan, alarmTimeSeconds: 0 } });

  // sending an area to its other exit
  const areas = peopleSources(plan).filter((a) => a.people >= 0.1 * total);
  if (exits.length > 1 && areas.length > 1) {
    const T = ctx.hazards.epochs[0]!.T;
    const moves = areas.flatMap((a) => {
      const info = ctx.clusters.find((c) => c.id === a.id);
      if (!info || !info.cells.length || plan.clusterExitAssignment?.[a.id]) return [];
      const walk = (id: string) => { const t = T[ctx.exitIndex.get(id) ?? -1]; return t ? info.cells.reduce((s, c) => s + t[c]!, 0) / info.cells.length : Infinity; };
      const sorted = exits.map((d) => ({ d, w: walk(d.id), share: result.clusterExitShare?.[a.id]?.[d.id] ?? 0 })).sort((p, q) => p.share - q.share);
      const to = sorted.filter((x) => x.share < 0.5).sort((p, q) => p.w - q.w)[0];
      const from = sorted[sorted.length - 1]!;
      return to && Number.isFinite(to.w) ? [{ a, to: to.d, detour: to.w - from.w }] : [];
    }).sort((p, q) => p.detour - q.detour);
    for (const m of moves.slice(0, 2)) {
      list.push({ id: `send-${m.a.id}`, kind: 'send', areaId: m.a.id, doorId: m.to.id, label: `${m.a.label} sent to ${name(m.to)}`, plan: applyAction(plan, { kind: 'reassign_cluster', clusterId: m.a.id, toExitId: m.to.id }) });
    }
  }
  // something standing close to an exit
  let near: { k: number; d: number; exit: Door } | null = null;
  plan.obstaclesWorld.forEach((o, k) => {
    for (const e of exits) {
      const c = midOf(e);
      const d = Math.min(...o.map((a, i) => closestOnSegment(c, a, o[(i + 1) % o.length]!).d));
      if (d < 2 && (!near || d < near.d)) near = { k, d, exit: e };
    }
  });
  const block = near as { k: number; d: number; exit: Door } | null;
  if (block && plan.obstacleLabels?.[block.k]) {
    const k = block.k;
    const what = plan.obstacleLabels[k]!;
    list.push({
      id: 'clear', kind: 'clear', label: `${what} moved away from ${name(block.exit)}`, obstacle: what, doorId: block.exit.id,
      plan: { ...plan, obstaclesWorld: without(plan.obstaclesWorld, k)!, obstacleLabels: without(plan.obstacleLabels, k), obstacleIds: without(plan.obstacleIds, k), obstacleHeights: without(plan.obstacleHeights, k) },
    });
  }
  // a fuller building
  const fuller = scaledCrowd(plan, 1.25);
  const added = totalPeople(fuller) - total;
  if (added > 0) list.push({ id: 'crowd', kind: 'crowd', label: `${added} more ${added === 1 ? 'person' : 'people'}`, addedPeople: added, plan: fuller });

  return { list: list.slice(0, MAX_EXPERIMENTS), places, graph };
}

/** What the change did, from the trials the two runs have in common. */
export function outcomeOf(x: Experiment, base: SimulationResult, after: SimulationResult, seed: number): Outcome {
  const n = after.runs;
  const ta = trialTable(base), tb = trialTable(after);
  const col = (t: typeof ta, c: string) => (t ? column(t, c).slice(0, n) : []);
  // the last person out, in trials where everybody got out both times; otherwise the count of people left says more
  const gone = (t: typeof ta) => { const c = col(t, 'casualties'), r = col(t, 'remaining'); return col(t, 'lastOut').map((v, i) => (c[i]! + r[i]! > 0 ? NaN : v)); };
  const left = (t: typeof ta) => { const c = col(t, 'casualties'), r = col(t, 'remaining'); return c.length ? c.reduce((s, v, i) => s + v + r[i]!, 0) / c.length : 0; };
  let p = pairedComparison(gone(ta), gone(tb), seed);
  if (!p || p.pairs < n / 4) p = pairedComparison(col(ta, 'lastOut'), col(tb, 'lastOut'), seed);
  // the middle one of the differences, trial by trial: one freak trial cannot carry it
  const before = p && p.pairs >= n / 4 ? gone(ta) : col(ta, 'lastOut'), then = p && p.pairs >= n / 4 ? gone(tb) : col(tb, 'lastOut');
  const deltaS = quantile(before.map((v, i) => (then[i] ?? NaN) - v), 0.5);
  const { plan: _plan, ...about } = x;
  return {
    ...about,
    deltaS: Number.isFinite(deltaS) ? deltaS : 0,
    sure: !!p && Math.abs(deltaS) >= 1 && Math.sign(deltaS) === Math.sign(p.meanDifference) && (p.ciLower > 0 || p.ciUpper < 0),
    notOut: left(tb), notOutBefore: left(ta),
    loads: after.exitLoads,
    crush: after.crushPeople ?? 0, crushBefore: base.crushPeople ?? 0,
  };
}

export interface ExperimentProgress { done: number; total: number; now: string; outcomes: Outcome[] }

/** Runs them one after another, reporting each as it finishes. */
export async function runExperiments(
  plan: Plan, base: SimulationResult, onProgress: (p: ExperimentProgress) => void, cancelled: () => boolean,
  run: (p: Plan, runs: number, seed: number) => Promise<SimulationResult> = runMonteCarlo,
  /** outcomes from an earlier visit that was cut short */
  known: Outcome[] = [],
): Promise<{ outcomes: Outcome[]; places: Places; graph: SpaceGraph } | null> {
  const { list, places, graph } = await chooseExperiments(plan, base, () => new Promise((r) => setTimeout(r, 0)));
  const outcomes: Outcome[] = [];
  const runs = Math.min(base.runs, trialsFor(totalPeople(plan)));
  for (const x of list) {
    if (cancelled()) return null;
    const had = known.find((o) => o.id === x.id);
    if (had) { outcomes.push(had); continue; }
    onProgress({ done: outcomes.length, total: list.length, now: x.label, outcomes: [...outcomes] });
    try { outcomes.push(outcomeOf(x, base, await run(x.plan, runs, plan.masterSeed), plan.masterSeed)); } catch { /* a change this plan cannot take (a door wider than its wall): leave it out */ }
  }
  if (cancelled()) return null;
  onProgress({ done: list.length, total: list.length, now: '', outcomes });
  return { outcomes, places, graph };
}
