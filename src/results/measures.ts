/**
 * The facts of a result, worked out and not worded: how long, who by which way out, where people waited, what the smoke
 * did. The results page and the PDF show these as they are, and the on-device model is given them to write from
 * (insights/notes.ts). One time stands for the building (the usual one, half the runs are quicker) and one for the worst
 * case (one run in twenty is slower); every other figure is the average over the same runs.
 */
import type { BuildingAnalysis } from '../analysis/analyse';
import { fireMargins } from '../analysis/fireMargin';
import { ACCESS, ANALYSIS, CROWD, DOOR } from '../constants';
import { buildSimContext } from '../engine/context';
import { exitField } from '../engine/hazards';
import { groupName, placesOf, type Places } from '../insights/places';
import type { Plan, SimulationResult } from '../types';
import { column, meanOf, quantile, trialTable } from '../uq/table';
import { peopleSources } from '../utils/sources';

export interface ExitMeasure { id: string; name: string; where: string; widthM: number; people: number; share: number; waitS: number; perS: number; tooNarrow: boolean; /** marked as blocked on the plan */ blocked: boolean }
export interface GroupMeasure { id: string; name: string; people: number; lastS: number; waitS: number; /** an average person's time before setting off, and walking */ reactS: number; walkS: number; mainExit: string | null }
export interface QueueMeasure { doorId?: string; name: string; widthM?: number; /** share of all the waiting in the building */ share: number; queued?: number; /** it is one of the doors that limit the whole building */ limits: boolean }
export interface RoomSmoke { room: string; smokeS: number; lastS: number }

export interface Measures {
  people: number;
  exitsCount: number;
  floorM2: number;
  usualS: number;
  worstS: number;
  targetS?: number;
  /** people per run who do not get out, and why */
  notOut: number;
  overcome: number;
  noWayOut: number;
  unfinished: number;
  cutOffAreas: { name: string; people: number }[];
  /** an average person's time */
  split: { react: number; walk: number; wait: number } | null;
  exits: ExitMeasure[];
  areas: GroupMeasure[];
  kinds: GroupMeasure[];
  queues: QueueMeasure[];
  /** the least time in which the doors could pass everybody, with no walking */
  doorsOnlyS: number;
  farthestWalkM: number;
  densest: number;
  packed: number;
  assemblyS?: number;
  fire: RoomSmoke[] | null;
  /** openings whose loss leaves people with no way out */
  depends: { name: string; people: number }[];
  /** false: the count of people does not add up and nothing here can be trusted */
  adds: boolean;
  places: Places;
}

const KINDS: Record<string, string> = { adult: 'Adults', child: 'Children', elderly: 'Older adults', wheelchair: 'Wheelchair users' };

export function measuresOf(plan: Plan, result: SimulationResult, analysis: BuildingAnalysis): Measures {
  const ctx = buildSimContext(plan);
  const graph = { spaces: analysis.spaces, openings: analysis.openings };
  const places = placesOf(plan, graph);
  // a space nobody named: with one of them it is the corridor, and the door of a room is simply that room's door
  const unnamed = analysis.spaces.filter((x) => /^Space \d+$/.test(x.label)).length;
  const tidy = (name: string): string => {
    const room = /^the door between (?:Space \d+ and (.+)|(.+) and Space \d+)$/.exec(name);
    if (room) return `the door of ${groupName((room[1] ?? room[2])!)}`;
    const gap = /^a passage in (.+)$/.exec(name)?.[1];
    if (gap) return gap === 'the building' ? 'a tight spot inside' : /^Space \d+$/.test(gap) ? (unnamed === 1 ? 'a tight spot in the corridor' : 'a tight spot outside the rooms') : `a tight spot in ${groupName(gap)}`;
    return name;
  };
  const runs = Math.max(1, result.runs);
  const people = result.totalPeople ?? ctx.totalPeople;
  const table = trialTable(result);
  /** the usual (middle) time a group is out, from the same runs as the headline */
  const usual = (col: string, otherwise: number): number => (table?.columns.includes(col) ? quantile(column(table, col), 0.5) : otherwise);
  /** the average instead: for a group it stands beside an average person's way out, and the two must be the same kind of number */
  const average = (col: string, otherwise: number): number => (table?.columns.includes(col) ? meanOf(column(table, col)) : otherwise);
  const label = new Map(peopleSources(plan).map((a) => [a.id, a.label]));

  const exits = plan.doors.filter((d) => d.isExit).map((d): ExitMeasure => ({
    id: d.id, name: places.exit[d.id] ?? 'Exit', where: places.where(d), widthM: d.widthM,
    people: result.exitLoads[d.id] ?? 0, share: result.exitUtilisation[d.id] ?? 0, waitS: result.exitQueueTimes[d.id] ?? 0,
    perS: Math.max(0, d.widthM - 2 * DOOR.boundaryLayerPerSide) * DOOR.specificFlowDefault, tooNarrow: d.widthM < ACCESS.wheelchairClearWidthM,
    blocked: plan.hazards.some((h) => h.kind === 'blocked_exit' && h.doorId === d.id),
  })).sort((a, b) => b.people - a.people);

  const areas = ctx.clusters.filter((c) => c.people > 0).map((c): GroupMeasure => {
    const by = Object.entries(result.clusterExitShare?.[c.id] ?? {}).sort((a, b) => b[1] - a[1])[0];
    return { id: c.id, name: label.get(c.id) ?? c.label, people: c.people, lastS: average(`areaLast:${c.id}`, result.clusterLastP95?.[c.id] ?? NaN), waitS: result.clusterTimeSplit?.[c.id]?.delayed ?? NaN, reactS: result.clusterTimeSplit?.[c.id]?.react ?? NaN, walkS: result.clusterTimeSplit?.[c.id]?.free ?? NaN, mainExit: by && by[1] > 0.5 ? places.exit[by[0]] ?? null : null };
  }).sort((a, b) => (b.lastS || 0) - (a.lastS || 0));
  const kinds = (result.byKind ?? []).filter((k) => k.people > 0).map((k): GroupMeasure => ({ id: k.kind, name: KINDS[k.kind] ?? k.kind, people: k.people, lastS: average(`last:${k.kind}`, k.lastP50), waitS: k.delayed, reactS: k.react ?? NaN, walkS: k.free ?? NaN, mainExit: null }))
    .sort((a, b) => (b.lastS || 0) - (a.lastS || 0));

  const queues = analysis.bottlenecks.filter((b) => b.share >= ANALYSIS.bottleneckMinShare && b.meanSecondsPerPerson >= 1).slice(0, 4).map((b): QueueMeasure => ({
    doorId: b.doorId, name: tidy(b.label), widthM: plan.doors.find((d) => d.id === b.doorId)?.widthM, share: b.share, queued: b.peopleQueued, limits: b.limiting,
  }));

  // the longest walk, in metres along the floor
  let farthest = 0;
  const ep = ctx.hazards.epochs[0]!;
  const one = new Float32Array(ctx.grid.rows * ctx.grid.cols).fill(1);
  const metres = ctx.exitIds.filter((id) => !ep.blockedExits.has(id)).map((id) => exitField(ctx.grid, id, ep.walk, one, ep.links, ep.diag));
  for (const c of ctx.clusters) if (c.people > 0) for (const i of c.cells) {
    let best = Infinity;
    for (const m of metres) best = Math.min(best, m[i]!);
    if (Number.isFinite(best)) farthest = Math.max(farthest, best);
  }

  const margins = fireMargins(ctx, result);
  const overcome = result.casualties / runs, remaining = result.remaining / runs, unfinished = (result.notFinished ?? 0) / runs;
  const m = plan.metresPerCell;
  return {
    people, exitsCount: exits.length, floorM2: ctx.grid.walk.reduce((s, v) => s + v, 0) * m * m,
    usualS: result.p50, worstS: result.p95, targetS: plan.targetTimeS && plan.targetTimeS > 0 ? plan.targetTimeS : undefined,
    notOut: overcome + remaining, overcome, noWayOut: Math.max(0, remaining - unfinished), unfinished,
    cutOffAreas: areas.filter((a) => result.unreachable.includes(a.id)).map((a) => ({ name: a.name, people: a.people })),
    split: result.timeSplit ? { react: result.timeSplit.react, walk: result.timeSplit.free, wait: result.timeSplit.delayed } : null,
    exits, areas, kinds, queues,
    doorsOnlyS: analysis.capacity.drainTimeS, farthestWalkM: farthest,
    densest: result.peakDensity ?? NaN, packed: result.crushPeople ?? 0,
    assemblyS: result.assembly && Number.isFinite(result.assembly.p50) ? result.assembly.p50 : undefined,
    fire: margins === null ? null : margins.map((r) => ({ room: analysis.spaces[r.space]?.label ?? 'A room', smokeS: r.availableS, lastS: usual(`roomLast:${r.space}`, r.requiredS) })).sort((a, b) => (a.smokeS - a.lastS) - (b.smokeS - b.lastS)),
    depends: analysis.singleFailures.filter((f) => f.cutOff >= 0.5).map((f) => ({ name: tidy(f.label), people: f.cutOff })),
    adds: result.conservationPass,
    places,
  };
}

export const PACKED_AT = CROWD.crushDensity;

/** "82 s", "2 min 8 s". */
export function clock(s: number): string {
  if (!Number.isFinite(s)) return '—';
  const v = Math.round(s);
  if (v < 120) return `${v} s`;
  const m = Math.floor(v / 60), r = v % 60;
  return r ? `${m} min ${r} s` : `${m} min`;
}
/** A head count that is an average over runs, in whole people. */
export const heads = (n: number): string => (n > 0 && n < 0.5 ? 'fewer than 1' : Math.round(n).toLocaleString('en-IN'));
