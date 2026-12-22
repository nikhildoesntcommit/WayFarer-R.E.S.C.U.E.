/**
 * The analysis of one building result (ANL-04, ANL-06, ANL-07, ANL-08).
 *
 * Everything here is worked out from what the simulation measured and from the building's own geometry. A finding is
 * graded by what it costs: how many people it affects, how much time they lose, how often it happens across the trials.
 * A single exit is a statement about resilience, not an alarm; a queue is reported for the time it costs, not because a
 * cell was dense. No single word sums a building up: there is a small set of indicators, each with its basis.
 */
import { ACCESS, ANALYSIS, ASSEMBLY, CROWD, DOOR } from '../constants';
import { buildSimContext } from '../engine/context';
import type { SimContext } from '../engine/simTypes';
import type { Door, Finding, Plan, SimulationResult } from '../types';
import { isFinalExitDoor } from '../utils/exits';
import { doorWallThickness } from '../draw/walls';
import { closestOnSegment, dist, polygonCentroid } from '../utils/geo';
import { peopleSources } from '../utils/sources';
import { column, trialTable } from '../uq/table';
import { fireMargins } from './fireMargin';
import { findBottlenecks, peopleInQueue, type Bottleneck } from './bottlenecks';
import { analyseCapacity, type CapacityAnalysis } from './network';
import { buildSpaceGraph, type Opening, type Space, type SpaceGraph } from './spaces';

export type IndicatorState = 'ok' | 'attention' | 'serious' | 'not-assessed';

export interface Indicator {
  id: 'everyone-out' | 'time' | 'fire-margin' | 'resilience' | 'crowd-danger' | 'confidence';
  title: string;
  state: IndicatorState;
  /** the figure a reader looks for first */
  headline: string;
  /** what the state rests on, in a sentence */
  basis: string;
}

export interface NamedBottleneck extends Bottleneck {
  /** "Exit A", "the door between Hall and Corridor", "a passage in Hall" */
  label: string;
  /** people who stood in this queue for five seconds or more in the trial that was recorded (absent if no trial was recorded) */
  peopleQueued?: number;
  /** seconds lost here per person in the building */
  meanSecondsPerPerson: number;
  /** true when the capacity network says this opening is one that limits the building */
  limiting: boolean;
}

export interface SingleFailure {
  doorId: string;
  label: string;
  /** doors-only time with this opening closed, and its ratio to the time with everything open */
  drainTimeS: number;
  ratio: number;
  /** people who would have no way out at all */
  cutOff: number;
  /** a rough clearance time with it closed: the simulated 95th percentile plus the extra doors-only time */
  estimatedP95S: number;
}

export interface EquityRow {
  who: string;
  people: number;
  lastP95S: number;
  /** how much later than the latest of the other groups (s); negative = earlier */
  gapS: number;
  /** what mostly accounts for the gap */
  reason: 'walks more slowly' | 'held up longer' | 'starts later' | 'much the same' | 'farther to walk';
  meanTimeS: number;
}

export interface BuildingAnalysis {
  spaces: Space[];
  openings: (Opening & { label: string })[];
  capacity: CapacityAnalysis;
  bottlenecks: NamedBottleneck[];
  /** N-1: each exit and each limiting opening removed in turn (estimated from door capacities; see `SingleFailure`) */
  singleFailures: SingleFailure[];
  /** the building's clearance survives the loss of any one opening except these */
  weakest: SingleFailure[];
  equityByKind: EquityRow[];
  equityByArea: EquityRow[];
  indicators: Indicator[];
  findings: Finding[];
}

const KIND_LABEL: Record<string, string> = { adult: 'Adults', child: 'Children', elderly: 'Older adults', wheelchair: 'Wheelchair users' };
const fmtT = (s: number): string => (!Number.isFinite(s) ? 'never' : s < 90 ? `${Math.round(s)} s` : `${(s / 60).toFixed(1)} min`);
const people = (v: number): string => { const n = Math.round(v); return `${n.toLocaleString('en')} ${n === 1 ? 'person' : 'people'}`; };
const pct = (v: number): string => `${Math.round(v * 100)} %`;
const n1 = (v: number): string => (Math.round(v * 10) / 10).toFixed(1);

/** "Exit A", "Exit B", ... in plan order (the same names the rest of the interface uses). */
export function exitNames(plan: Plan): Record<string, string> {
  const out: Record<string, string> = {};
  plan.doors.filter((d) => d.isExit).forEach((d, i) => { out[d.id] = `Exit ${String.fromCharCode(65 + (i % 26))}${i >= 26 ? Math.floor(i / 26) : ''}`; });
  return out;
}

/** A name a person can find on the plan for every opening: never an internal identifier (ANL-05). */
export function openingLabels(plan: Plan, graph: Pick<SpaceGraph, 'spaces' | 'openings'>): Record<string, string> {
  const exits = exitNames(plan);
  const out: Record<string, string> = {};
  const roomName = (i: number): string => (i >= 0 ? graph.spaces[i]!.label : 'outside');
  let unnamed = 0;
  for (const o of graph.openings) {
    if (o.isExit) { out[o.doorId] = exits[o.doorId] ?? `Exit ${++unnamed}`; continue; }
    const a = roomName(o.a);
    const b = roomName(o.b);
    out[o.doorId] = a !== b ? `the door between ${a} and ${b}` : `an inner door in ${a}`;
  }
  return out;
}

/** A 1.2 m final exit in the outer wall nearest to a people area: what "Try this" offers for an area with no way out. */
function proposeExit(plan: Plan, areaId: string): Door | null {
  const area = peopleSources(plan).find((c) => c.id === areaId);
  if (!area) return null;
  const ctr = area.hotspot ? area.hotspot.at : polygonCentroid(area.polygonWorld);
  let best: Door | null = null;
  let bestD = Infinity;
  for (const s of plan.wallSegments ?? []) {
    const len = dist(s.a, s.b);
    if (len < 1.2) continue;
    const c = closestOnSegment(ctr, s.a, s.b);
    if (c.d >= bestD) continue;
    const ux = (s.b.x - s.a.x) / len;
    const uy = (s.b.y - s.a.y) / len;
    const t = Math.min(len - 0.6, Math.max(0.6, c.t * len));
    const door: Door = {
      id: `exit-new-${areaId}`, wallId: s.id, widthM: 1.2, isExit: true,
      startWorld: { x: s.a.x + ux * (t - 0.6), y: s.a.y + uy * (t - 0.6) }, endWorld: { x: s.a.x + ux * (t + 0.6), y: s.a.y + uy * (t + 0.6) },
    };
    // a new final exit can only be cut into the outer wall; an inner wall does not lead outside
    if (!isFinalExitDoor(door, plan.buildingPerimeterWorld, doorWallThickness(plan, door.wallId))) continue;
    bestD = c.d;
    best = door;
  }
  return best;
}

/** The name a queue is stored under: its door, or where it stands. */
const queueKey = (b: { doorId?: string; at: { x: number; y: number } }): string => b.doorId ?? `${Math.round(b.at.x * 10)}_${Math.round(b.at.y * 10)}`;
/** The queue counts of an analysis, to keep with its result. */
export const queueCounts = (a: BuildingAnalysis): Record<string, number> => Object.fromEntries(a.bottlenecks.flatMap((b) => (b.peopleQueued !== undefined ? [[queueKey(b), b.peopleQueued]] : [])));

export function analyseBuilding(
  plan: Plan,
  result: SimulationResult,
  opts: { ctx?: SimContext; trace?: { t: number; pos: Float32Array; status: Uint8Array }[] } = {},
): BuildingAnalysis {
  const ctx = opts.ctx ?? buildSimContext(plan);
  const graph = buildSpaceGraph(ctx);
  const labels = openingLabels(plan, graph);
  const capacity = analyseCapacity(graph);
  const total = result.totalPeople ?? capacity.people;
  const runs = Math.max(1, result.runs);
  const findings: Finding[] = [];
  const table = trialTable(result);
  const shareOfTrials = (name: string): number => {
    if (!table || !table.columns.includes(name)) return NaN;
    const col = column(table, name);
    return col.filter((v) => v > 0).length / Math.max(1, col.length);
  };

  // ---------------------------------------------------------------- bottlenecks
  /** Counted on one run, so it can come out above the average number who use an exit; it is never reported as more than that. */
  const queuedAt = (b: Bottleneck): number | undefined => {
    const seen = opts.trace && opts.trace.length > 1 ? peopleInQueue(b, ctx.grid, opts.trace) : result.queued?.[queueKey(b)];
    const load = b.doorId ? result.exitLoads[b.doorId] : undefined;
    return seen !== undefined && load !== undefined ? Math.min(seen, Math.round(load)) : seen;
  };
  const limitingIds = new Set(capacity.limiting.map((l) => l.doorId));
  const bottlenecks: NamedBottleneck[] = (result.maps ? findBottlenecks(result.maps, ctx.grid, graph) : []).map((b) => ({
    ...b,
    label: b.doorId ? (labels[b.doorId] ?? 'a door') : `a passage in ${b.space >= 0 ? graph.spaces[b.space]!.label : 'the building'}`,
    peopleQueued: queuedAt(b),
    meanSecondsPerPerson: total > 0 ? b.personSecondsLost / total : 0,
    limiting: !!b.doorId && limitingIds.has(b.doorId),
  }));

  // ---------------------------------------------------------------- single failures (N-1)
  const candidates = graph.openings.filter((o) => o.isExit || limitingIds.has(o.doorId));
  const singleFailures: SingleFailure[] = candidates.map((o) => {
    const c = analyseCapacity(graph, new Set([o.doorId]));
    const extra = Number.isFinite(c.drainTimeS) ? Math.max(0, c.drainTimeS - capacity.drainTimeS) : Infinity;
    return {
      doorId: o.doorId, label: labels[o.doorId]!, drainTimeS: c.drainTimeS, cutOff: c.cutOff,
      ratio: capacity.drainTimeS > 0 ? c.drainTimeS / capacity.drainTimeS : Infinity, estimatedP95S: result.p95 + extra,
    };
  }).sort((a, b) => b.cutOff - a.cutOff || b.ratio - a.ratio);
  const weakest = singleFailures.filter((f) => f.cutOff >= 0.5 || f.ratio >= ANALYSIS.resilienceAttention);

  // ---------------------------------------------------------------- equity
  const equity = (rows: { who: string; people: number; last: number; mean: number; react?: number; free?: number; delayed?: number }[]): EquityRow[] =>
    rows.filter((r) => r.people > 0 && Number.isFinite(r.last)).map((r) => {
      const others = rows.filter((o) => o !== r && o.people > 0 && Number.isFinite(o.last));
      const otherLast = others.length ? Math.max(...others.map((o) => o.last)) : r.last;
      const gapS = r.last - otherLast;
      let reason: EquityRow['reason'] = 'much the same';
      if (others.length && gapS > 5 && r.free !== undefined) {
        const w = others.reduce((s, o) => s + o.people, 0);
        const avg = (k: 'react' | 'free' | 'delayed'): number => others.reduce((s, o) => s + (o[k] ?? 0) * o.people, 0) / Math.max(1e-9, w);
        const dFree = (r.free ?? 0) - avg('free');
        const dDelay = (r.delayed ?? 0) - avg('delayed');
        const dReact = (r.react ?? 0) - avg('react');
        const top = Math.max(dFree, dDelay, dReact);
        reason = top === dFree ? 'walks more slowly' : top === dDelay ? 'held up longer' : 'starts later';
      }
      return { who: r.who, people: r.people, lastP95S: r.last, gapS, reason, meanTimeS: r.mean };
    });
  const equityByKind = equity((result.byKind ?? []).map((k) => ({ who: KIND_LABEL[k.kind] ?? k.kind, people: k.people, last: k.lastP95, mean: k.meanTime, react: k.react, free: k.free, delayed: k.delayed })));
  const areaRows = ctx.clusters.map((c) => {
    const s = result.clusterTimeSplit?.[c.id];
    return { who: c.label, people: c.people, last: result.clusterLastP95?.[c.id] ?? NaN, mean: result.clusterMeanTimes?.[c.id] ?? NaN, react: s?.react, free: s?.free, delayed: s?.delayed };
  });
  const equityByArea = equity(areaRows).map((r) => (r.reason === 'walks more slowly' ? { ...r, reason: 'farther to walk' as const } : r));

  // ---------------------------------------------------------------- findings
  const trappedPerTrial = (result.trapped ?? result.remaining) / runs;
  const casualtiesPerTrial = result.casualties / runs;
  const notFinishedPerTrial = (result.notFinished ?? 0) / runs;
  const add = (f: Omit<Finding, 'evidence'> & { summary: string; basis: string; rows: { label: string; value: string; hint?: string; bar?: number }[]; extra?: Record<string, unknown> }): void => {
    const { summary, basis, rows, extra, ...rest } = f;
    findings.push({ ...rest, evidence: { summary, basis, rows, ...extra } });
  };

  if (!result.conservationPass) {
    add({
      id: 'conservation_failure', severity: 'critical', category: 'casualty',
      message: `The count of people does not add up: ${result.evacuated} out, ${result.casualties} casualties and ${result.remaining} still inside over ${runs} trials should total ${total * runs}. The result must not be used.`,
      recommendation: 'Report this with the plan file: it is a fault in the app, not in the building.',
      summary: 'Everyone who starts in the building has to be counted as out, a casualty or still inside. Here they are not.',
      basis: 'An independent count of every person at the end of every trial.',
      rows: [{ label: 'Counted', value: String(result.evacuated + result.casualties + result.remaining) }, { label: 'Expected', value: String(total * runs) }],
    });
  }
  for (const id of result.unreachable) {
    const cl = ctx.clusters.find((c) => c.id === id);
    if (!cl || cl.people <= 0) continue;
    const newExit = proposeExit(plan, id);
    add({
      id: `cut_off_${id}`, severity: 'critical', category: 'unreachable',
      message: `${cl.label} (${people(cl.people)}) has no walkable way to any exit. In every trial all of them remain inside.`,
      recommendation: `Give ${cl.label} a door: check that its walls have an opening and that the opening leads towards an exit.${newExit ? ' "Try this" tests a 1.2 m exit in the nearest outer wall.' : ''}`,
      action: newExit ? { kind: 'add_exit', door: newExit } : undefined,
      summary: 'No route exists from where these people stand to any exit, whatever the crowd does.',
      basis: 'The routing field from every exit, which follows the floor and never passes through a wall.',
      rows: [{ label: 'People affected', value: people(cl.people) }, { label: 'Happens in', value: 'every trial' }],
    });
  }
  if (casualtiesPerTrial > 0) {
    const share = shareOfTrials('casualties');
    add({
      id: 'casualties', severity: 'critical', category: 'casualty',
      message: `On average ${n1(casualtiesPerTrial)} of ${total} people are overcome before they get out${Number.isFinite(share) ? `; it happens in ${pct(share)} of the trials` : ''}.`,
      recommendation: 'Look at where the hazard cuts the routes (the preview shows it) and give those people a way out that does not pass it, or more time by raising the alarm sooner.',
      summary: 'Some people are caught by the hazard in the scenario as it is marked.',
      basis: `${runs} simulated evacuations of the marked scenario. Smoke and heat come from the two-zone fire model.`,
      rows: [{ label: 'People affected', value: `${n1(casualtiesPerTrial)} per trial on average` }, ...(Number.isFinite(share) ? [{ label: 'How often', value: `${pct(share)} of trials`, bar: share }] : [])],
    });
  }
  const chairsPerTrial = (result.wheelchairBlocked ?? 0) / runs;
  if (chairsPerTrial > 0) {
    const narrow = plan.doors.filter((d) => d.widthM < ACCESS.wheelchairClearWidthM - 1e-9);
    add({
      id: 'wheelchair_blocked', severity: 'critical', category: 'unreachable',
      message: `On average ${n1(chairsPerTrial)} wheelchair ${chairsPerTrial === 1 ? 'user' : 'users'} per trial cannot get out: every way out from where they are passes a door narrower than a wheelchair needs (${ACCESS.wheelchairClearWidthM.toFixed(2)} m). They wait in front of it, and the people behind them wait too.`,
      recommendation: `Widen ${narrow.length === 1 ? labels[narrow[0]!.id] ?? 'the narrow door' : 'the narrow doors on their route'} to at least ${ACCESS.wheelchairClearWidthM.toFixed(2)} m, or give these people a route without one, and plan who helps them.`,
      action: narrow.length === 1 ? { kind: 'widen_exit', doorId: narrow[0]!.id, newWidthM: Math.max(ACCESS.wheelchairClearWidthM, Math.round(narrow[0]!.widthM * ANALYSIS.widenFactor * 100) / 100) } : undefined,
      summary: 'Wheelchair users are routed only through openings a wheelchair fits through. These had none.',
      basis: `A wheelchair needs ${ACCESS.wheelchairClearWidthM.toFixed(2)} m of clear width (ASSUMED, common accessibility guidance). ${runs} trials.`,
      rows: [
        { label: 'People affected', value: `${n1(chairsPerTrial)} per trial on average` },
        ...narrow.slice(0, 6).map((d) => ({ label: labels[d.id] ?? 'A door', value: `${d.widthM.toFixed(2)} m wide` })),
      ],
    });
  }
  const trappedOther = Math.max(0, trappedPerTrial - chairsPerTrial - result.unreachable.reduce((s, id) => s + (ctx.clusters.find((c) => c.id === id)?.people ?? 0), 0));
  if (trappedOther > 0.05) {
    const share = shareOfTrials('remaining');
    add({
      id: 'left_inside', severity: 'critical', category: 'unreachable',
      message: `On average ${n1(trappedOther)} of ${total} people are left inside with no usable way out${Number.isFinite(share) ? ` (in ${pct(share)} of the trials)` : ''}.`,
      recommendation: 'A route that exists on the drawing is closed in the scenario (a blocked exit, a closed zone, a fire across the only door). Open a second way out for the people it cuts off.',
      summary: 'These people had a route at the start and lost it during the evacuation.',
      basis: `${runs} simulated evacuations.`,
      rows: [{ label: 'People affected', value: `${n1(trappedOther)} per trial on average` }, ...(Number.isFinite(share) ? [{ label: 'How often', value: `${pct(share)} of trials`, bar: share }] : [])],
    });
  }
  if (notFinishedPerTrial > 0) {
    add({
      id: 'not_finished', severity: 'warning', category: 'queue',
      message: `The run was stopped at its time limit of ${fmtT(result.timeLimitS ?? NaN)} with ${n1(notFinishedPerTrial)} people still on their way out on average.`,
      recommendation: 'Raise the time limit (More, in the marking screen) and run again to get the real clearance time.',
      summary: 'The simulation ended before the evacuation did.',
      basis: 'People still walking or waiting when the clock stopped are counted separately from people with no way out.',
      rows: [{ label: 'Still on their way', value: `${n1(notFinishedPerTrial)} per trial` }, { label: 'Time limit', value: fmtT(result.timeLimitS ?? NaN) }],
    });
  }

  // queues, graded by the time they cost
  const totalDelay = (result.timeSplit?.delayed ?? 0) * total;
  for (const b of bottlenecks) {
    if (b.share < ANALYSIS.bottleneckMinShare || b.meanSecondsPerPerson < ANALYSIS.bottleneckMinMeanS) continue;
    const door = b.doorId ? plan.doors.find((d) => d.id === b.doorId) : undefined;
    const serious = b.meanSecondsPerPerson >= ANALYSIS.bottleneckSeriousMeanS;
    const queued = b.peopleQueued;
    const cap = door ? Math.max(0, door.widthM - 2 * DOOR.boundaryLayerPerSide) * DOOR.specificFlowDefault : NaN;
    const newWidth = door ? Math.round(door.widthM * ANALYSIS.widenFactor * 100) / 100 : NaN;
    add({
      id: `bottleneck_${b.doorId ?? `${Math.round(b.at.x * 10)}_${Math.round(b.at.y * 10)}`}`, severity: serious ? 'warning' : 'note', category: 'bottleneck',
      message:
        `Most of the waiting happens at ${b.label}: ${pct(b.share)} of all the time people lose in this building is lost in the queue there` +
        `${queued !== undefined ? `, which ${people(queued)} stand in` : ''}. It costs ${fmtT(b.meanSecondsPerPerson)} per person in the building on average.` +
        (b.limiting ? ` It is also what limits the building as a whole: the openings alone need ${fmtT(capacity.drainTimeS)} to pass everybody.` : ''),
      recommendation: door
        ? `Widen ${b.label} (it is ${door.widthM.toFixed(2)} m; at ${newWidth.toFixed(2)} m it would pass ${pct((newWidth - 0.3) / Math.max(0.01, door.widthM - 0.3) - 1)} more people a second), or give some of the people behind it another way out.`
        : `Widen the passage at (${n1(b.at.x)} m, ${n1(b.at.y)} m), or give some of the people who pass through it another way.`,
      action: door ? { kind: 'widen_exit', doorId: door.id, newWidthM: newWidth } : undefined,
      summary: `The time people lose to queueing was recorded for every square of floor. ${pct(b.share)} of it lies in one queue, whose head is at ${b.label}.`,
      basis: `Person-seconds lost to other people and to waiting, mean of ${runs} trials. The people count is from the one trial that was recorded.`,
      rows: [
        { label: 'Share of all time lost', value: pct(b.share), bar: b.share },
        { label: 'Time lost there', value: `${Math.round(b.personSecondsLost).toLocaleString('en')} person-seconds per trial`, hint: `Out of ${Math.round(totalDelay).toLocaleString('en')} in the whole building.` },
        ...(queued !== undefined ? [{ label: 'People who stood in that queue', value: people(queued), hint: 'For five seconds or more, in the recorded trial.' }] : []),
        { label: 'Floor the queue covers', value: `${n1(b.queueAreaM2)} m²` },
        ...(door ? [{ label: 'Opening', value: `${door.widthM.toFixed(2)} m wide, passes at most ${cap.toFixed(2)} people a second`, hint: 'Usable width is 0.3 m less than the drawn width; 1.3 people a second per metre of it (SFPE).' }] : []),
        ...(b.limiting ? [{ label: 'Limits the whole building', value: `yes: ${people(capacity.peopleBehind)} have to pass the limiting openings`, hint: 'From the capacity network: the smallest set of openings that separates the people from the outside.' }] : []),
      ],
      extra: { xM: b.at.x, yM: b.at.y, doorId: b.doorId },
    });
  }

  // an exit hardly used while another has a queue
  const exits = graph.openings.filter((o) => o.isExit);
  if (exits.length >= 2) {
    const busy = exits.map((o) => ({ o, wait: result.exitQueueTimes[o.doorId] ?? 0, share: result.exitUtilisation[o.doorId] ?? 0 })).sort((a, b) => b.wait - a.wait)[0]!;
    for (const o of exits) {
      const share = result.exitUtilisation[o.doorId] ?? 0;
      if (o === busy.o || share >= ANALYSIS.unusedExitShare || busy.wait < ANALYSIS.unusedExitQueueS) continue;
      // the area that sends most people to the busy exit could be told to use the quiet one
      let mover: { id: string; label: string; n: number } | null = null;
      for (const c of ctx.clusters) {
        const n = (result.clusterExitShare?.[c.id]?.[busy.o.doorId] ?? 0) * c.people;
        if (n > 0.5 && (!mover || n > mover.n)) mover = { id: c.id, label: c.label, n };
      }
      add({
        id: `unused_exit_${o.doorId}`, severity: 'note', category: 'imbalance',
        message: `${labels[o.doorId]} is used by ${pct(share)} of the crowd while people wait ${fmtT(busy.wait)} on average at ${labels[busy.o.doorId]}.`,
        recommendation: mover
          ? `Tell ${mover.label} to use ${labels[o.doorId]} (signage, a steward, the drill briefing). Try it: the comparison shows whether it helps or only moves the queue.`
          : `Direct some people to ${labels[o.doorId]}.`,
        action: mover ? { kind: 'reassign_cluster', clusterId: mover.id, toExitId: o.doorId } : undefined,
        summary: 'One way out stands almost empty while another has a queue. Either people do not think of this exit, or another looks quicker from where they are.',
        basis: `Share of people leaving by each exit and their mean wait, over ${runs} trials.`,
        rows: [
          { label: `Share using ${labels[o.doorId]}`, value: pct(share), bar: share },
          { label: `Share using ${labels[busy.o.doorId]}`, value: pct(busy.share), bar: busy.share },
          { label: `Mean wait at ${labels[busy.o.doorId]}`, value: fmtT(busy.wait) },
        ],
      });
    }
  }

  // resilience: what if one opening is lost?
  if (exits.length === 1 && total > 0) {
    add({
      id: 'single_exit', severity: total > ANALYSIS.singleExitPeople ? 'warning' : 'note', category: 'exit_overload',
      message: `There is one way out for ${people(total)}. Nothing is wrong with it in this run, but if ${labels[exits[0]!.doorId]} cannot be used (a fire beside it, a locked door) nobody can leave.`,
      recommendation: 'Consider a second exit well away from the first. This is a point about resilience, not about speed; check what your building code requires for this number of people.',
      summary: 'With a single exit the building has no alternative when that exit is lost.',
      basis: `The capacity network with the exit removed: ${people(total)} have no route. ${total > ANALYSIS.singleExitPeople ? `Graded "warning" above ${ANALYSIS.singleExitPeople} people, a generic reminder and not a code value.` : ''}`,
      rows: [{ label: 'Exits', value: '1' }, { label: 'People who depend on it', value: people(total) }],
    });
  } else {
    for (const f of weakest.slice(0, 3)) {
      add({
        id: `resilience_${f.doorId}`, severity: f.cutOff >= 0.5 ? 'warning' : 'note', category: 'exit_overload',
        message: f.cutOff >= 0.5
          ? `If ${f.label} cannot be used, ${people(f.cutOff)} have no way out.`
          : `If ${f.label} cannot be used, the remaining openings need ${n1(f.ratio)} times as long to pass all ${people(total)} (${fmtT(f.drainTimeS)} instead of ${fmtT(capacity.drainTimeS)}); clearance would be roughly ${fmtT(f.estimatedP95S)}.`,
        recommendation: `Run the scenario with ${f.label} blocked (Hazards, Blocked exit) to see how the crowd actually copes, and decide whether that is acceptable.`,
        summary: 'Each exit and each opening that limits the building was closed in turn, and the time the remaining openings need was worked out again.',
        basis: 'Estimated from door capacities alone (no walking or reaction time). It is a screen for which loss matters most, not a simulation of it.',
        rows: [
          { label: 'Doors-only time, all open', value: fmtT(capacity.drainTimeS) },
          { label: `Doors-only time without ${f.label}`, value: fmtT(f.drainTimeS) },
          ...(f.cutOff >= 0.5 ? [{ label: 'People with no way out', value: people(f.cutOff) }] : [{ label: 'Rough clearance time', value: fmtT(f.estimatedP95S), hint: 'The simulated 95th percentile plus the extra doors-only time.' }]),
        ],
      });
    }
  }

  // crowd danger
  const crush = result.crushPeople ?? 0;
  const maxOf = (m?: Float32Array): number => { let v = 0; if (m) for (let i = 0; i < m.length; i++) if (m[i]! > v) v = m[i]!; return v; };
  const pressureS = maxOf(result.maps?.pressureS);
  const crushSerious = crush >= ANALYSIS.crushPeopleSerious && crush >= ANALYSIS.crushShareSerious * total;
  const crushNotable = crush >= Math.max(ANALYSIS.crushPeopleAttention, ANALYSIS.crushShareAttention * total);
  if (crushNotable) {
    const worst = bottlenecks[0];
    add({
      id: 'crowd_danger', severity: crushSerious ? 'warning' : 'note', category: 'bottleneck',
      message: `About ${people(crush)} per trial spend ${CROWD.crushMinS} s or more packed tighter than ${CROWD.crushDensity} people per square metre${worst ? `, mostly in the queue at ${worst.label}` : ''}. That is more than a standing area at a sports ground is allowed to hold, and people there can barely move.`,
      recommendation: 'Shorten that queue (the finding above), or release areas in turn so that fewer people arrive at the opening at once.',
      summary: 'Density was measured from the floor each person has to themselves. Long spells of very high density are where crowd injuries happen.',
      basis: `Voronoi density sampled once a second, mean of ${runs} trials. The ${CROWD.crushDensity} people per m² level is the limit the UK Guide to Safety at Sports Grounds sets for standing areas; the densities this model reaches in door queues are not calibrated against experiments. It is graded serious only when ${pct(ANALYSIS.crushShareSerious)} or more of the crowd is held there.`,
      rows: [
        { label: 'People held at crush density', value: `${n1(crush)} per trial` },
        { label: 'Highest density (mean of trials)', value: `${n1(result.peakDensity ?? 0)} people per m²` },
        { label: 'Longest spell of crowd turbulence at one place', value: fmtT(pressureS), hint: 'Seconds in which density times the variance of walking velocity exceeded the warning level.' },
      ],
    });
  }

  // equity
  for (const r of equityByKind) {
    if (equityByKind.length < 2 || r.gapS < ANALYSIS.equityGapS || r.gapS < ANALYSIS.equityGapRel * (r.lastP95S - r.gapS)) continue;
    add({
      id: `equity_${r.who.toLowerCase().replace(/[^a-z]+/g, '_')}`, severity: 'note', category: 'slow_cluster',
      message: `${r.who} (${people(r.people)}) are the last out: their last member leaves ${fmtT(r.gapS)} after everyone else's. Mostly because this group ${r.reason === 'walks more slowly' ? 'walks more slowly' : r.reason === 'held up longer' ? 'is held up longer in the crowd' : 'starts later'}.`,
      recommendation: r.reason === 'held up longer' ? 'Give this group a route that avoids the main queue, or let them leave first.' : 'Plan assistance for this group and place them nearest the exits where the building allows it.',
      summary: 'Clearance time was worked out separately for each kind of person.',
      basis: `95th percentile over ${runs} trials of the time the last person of each kind got out.`,
      rows: equityByKind.map((k) => ({ label: k.who, value: `last out at ${fmtT(k.lastP95S)} (mean ${fmtT(k.meanTimeS)})`, bar: Math.min(1, k.lastP95S / Math.max(1, result.p95)) })),
    });
  }

  // ENG-10: assembly areas too small for the people who reach them
  for (const a of result.assembly?.areas ?? []) {
    if (a.load <= a.capacity + 0.5) continue;
    add({
      id: `assembly_full_${a.id}`, severity: 'warning', category: 'exit_overload',
      message: `${a.label} is the nearest assembly area for ${people(a.load)}, but holds about ${people(a.capacity)}.`,
      recommendation: `Enlarge ${a.label}, or send some exits to another assembly area (and say so in the drill briefing).`,
      summary: 'Everyone who leaves goes to the assembly area nearest their exit. This one receives more people than it holds.',
      basis: a.capacityAssumed ? `Capacity from its area at ${ASSEMBLY.standingDensity} people per m² (ASSUMED). Mean of ${runs} trials.` : `Capacity as entered. Mean of ${runs} trials.`,
      rows: [{ label: 'People arriving', value: `${n1(a.load)} per trial` }, { label: 'Capacity', value: String(a.capacity) }],
    });
  }

  // RES-09: against the target the user set
  const tgt = targetMargin(plan, result);
  if (tgt && tgt.margin < 0) {
    add({
      id: 'over_target', severity: 'warning', category: 'queue',
      message: `In 95 of 100 trials the last person is out by ${fmtT(result.p95)}, ${fmtT(-tgt.margin)} longer than the target of ${fmtT(tgt.target)}${plan.targetSource ? ` (${plan.targetSource})` : ''}.`,
      recommendation: 'Look at where the time goes (the queue findings, the per-person split) to see what would bring it down; the comparison of scenarios shows what a change would do.',
      summary: 'The target time is exceeded at the 95th percentile.',
      basis: `Target as set in the scenario${plan.targetSource ? `: ${plan.targetSource}` : ', with no source given'}. 95th percentile of ${runs} trials with a bootstrap interval.`,
      rows: [{ label: 'Target', value: fmtT(tgt.target) }, { label: 'Margin', value: `${fmtT(-tgt.margin)} over (interval ${fmtT(-tgt.hi)} to ${fmtT(-tgt.lo)})` }],
    });
  }

  if (result.convergence && !result.convergence.converged) {
    add({
      id: 'not_converged', severity: 'note', category: 'queue',
      message: `The 95th-percentile time is known only to within ${pct(result.convergence.halfWidthRel)} either way after ${result.runs} trials (the target is ${pct(result.convergence.targetRel)}).`,
      recommendation: 'Treat the headline time as a range, not a number. For a small crowd the range is real: it depends on when the slowest person happens to react.',
      summary: 'More trials would not change the building; they would narrow the interval on the reported figure.',
      basis: 'Bootstrap interval on the 95th percentile of the time the last person leaves.',
      rows: [{ label: 'Trials run', value: `${result.runs} of at most ${result.convergence.maxTrials}` }, { label: 'Interval half-width', value: pct(result.convergence.halfWidthRel) }],
    });
  }

  const order = { critical: 0, warning: 1, note: 2 } as const;
  findings.sort((a, b) => order[a.severity] - order[b.severity]);

  // ---------------------------------------------------------------- indicators
  const anyLeft = trappedPerTrial + casualtiesPerTrial;
  const indicators: Indicator[] = [
    {
      id: 'everyone-out', title: 'Does everyone get out?',
      state: anyLeft > 0 ? 'serious' : notFinishedPerTrial > 0 ? 'attention' : 'ok',
      headline: anyLeft > 0 ? `${n1(anyLeft)} of ${total} do not, per trial` : notFinishedPerTrial > 0 ? 'Run stopped before the end' : `All ${total} in every trial`,
      basis: anyLeft > 0 ? `${n1(casualtiesPerTrial)} overcome and ${n1(trappedPerTrial)} left with no way out, averaged over ${runs} trials.` : notFinishedPerTrial > 0 ? `${n1(notFinishedPerTrial)} people were still walking at the time limit.` : `Counted independently at the end of each of ${runs} trials.`,
    },
    timeIndicator(plan, result, capacity),
    fireIndicator(ctx, result, (s) => graph.spaces[s]?.label ?? 'A room'),
    {
      id: 'resilience', title: 'If one way out is lost',
      // a single exit for a small room is normal; above the generic head count it is serious
      state: singleFailures.some((f) => f.cutOff >= 0.5)
        ? (exits.length === 1 && total <= ANALYSIS.singleExitPeople ? 'attention' : 'serious')
        : weakest.length > 0 ? 'attention' : singleFailures.length > 0 ? 'ok' : 'not-assessed',
      headline: singleFailures.some((f) => f.cutOff >= 0.5)
        ? `${people(Math.max(...singleFailures.map((f) => f.cutOff)))} would be cut off`
        : weakest.length > 0 ? `Up to ${n1(Math.max(...weakest.map((f) => f.ratio)))} times longer` : singleFailures.length > 0 ? 'Copes with any single loss' : 'No exits to test',
      basis: weakest.length > 0
        ? `Worst single loss: ${weakest[0]!.label}. Estimated from door capacities; confirm by simulating it blocked.`
        : `Each exit and limiting opening removed in turn; none lengthens the doors-only time by ${ANALYSIS.resilienceAttention} times or more. Estimated from door capacities.`,
    },
    {
      id: 'crowd-danger', title: 'Crowd danger',
      state: crushSerious ? 'serious' : crushNotable ? 'attention' : 'ok',
      headline: crushNotable ? `${people(crush)} held at crush density` : 'No sustained crush density',
      basis: `People who spend ${CROWD.crushMinS} s or more above ${CROWD.crushDensity} people per m², mean per trial. Peak density ${n1(result.peakDensity ?? 0)} per m².`,
    },
    {
      id: 'confidence', title: 'How settled is the answer?',
      state: !result.convergence ? 'not-assessed' : result.convergence.converged ? 'ok' : 'attention',
      headline: result.convergence ? `Within ${pct(result.convergence.halfWidthRel)} after ${result.runs} trials` : `${result.runs} trials`,
      basis: result.convergence
        ? (result.convergence.converged ? `The interval on the 95th percentile is inside the ${pct(result.convergence.targetRel)} target.` : `The interval is wider than the ${pct(result.convergence.targetRel)} target at the most trials this plan is given.`)
        : 'This run used a fixed number of trials.',
    },
  ];

  return {
    spaces: graph.spaces, openings: graph.openings.map((o) => ({ ...o, label: labels[o.doorId]! })), capacity, bottlenecks,
    singleFailures, weakest, equityByKind, equityByArea, indicators, findings,
  };
}

/** RES-09: the margin between the target and the 95th-percentile time, with the interval that comes from the trials. */
export function targetMargin(plan: Plan, result: SimulationResult): { target: number; margin: number; lo: number; hi: number } | null {
  const t = plan.targetTimeS;
  if (!t || !Number.isFinite(result.p95)) return null;
  return { target: t, margin: t - result.p95, lo: t - result.ci95P95Upper, hi: t - result.ci95P95Lower };
}

function timeIndicator(plan: Plan, result: SimulationResult, capacity: CapacityAnalysis): Indicator {
  const split = `The openings alone need ${fmtT(capacity.drainTimeS)}; the rest is reaction and walking. Of each person's time, ${fmtT(result.timeSplit?.react ?? NaN)} is reacting, ${fmtT(result.timeSplit?.free ?? NaN)} walking and ${fmtT(result.timeSplit?.delayed ?? NaN)} waiting for others.`;
  const m = targetMargin(plan, result);
  if (!m) return { id: 'time', title: 'How long does it take?', state: 'not-assessed', headline: `${fmtT(result.p95)} (95th percentile)`, basis: `No target time is set for this building, so the time is reported without a verdict. ${split}` };
  const state: IndicatorState = m.margin < 0 ? 'serious' : m.lo < 0 ? 'attention' : 'ok';
  const src = plan.targetSource ? ` (${plan.targetSource})` : ' (no source given)';
  return {
    id: 'time', title: 'How long does it take?', state,
    headline: m.margin >= 0 ? `${fmtT(result.p95)}: ${fmtT(m.margin)} inside the ${fmtT(m.target)} target` : `${fmtT(result.p95)}: ${fmtT(-m.margin)} over the ${fmtT(m.target)} target`,
    basis: `Target ${fmtT(m.target)}${src}. The margin's interval is ${m.lo < 0 ? `${fmtT(-m.lo)} over` : `${fmtT(m.lo)} inside`} to ${m.hi < 0 ? `${fmtT(-m.hi)} over` : `${fmtT(m.hi)} inside`}, from the interval on the 95th percentile. ${split}`,
  };
}

function fireIndicator(ctx: SimContext, result: SimulationResult, roomName: (space: number) => string): Indicator {
  const title = 'Margin against fire';
  const rooms = fireMargins(ctx, result);
  if (rooms === null) return { id: 'fire-margin', title, state: 'not-assessed', headline: 'No fire in this plan', basis: 'Add a fire to the plan to compare the time people need with the time the smoke leaves them.' };
  const worst = rooms[0];
  if (!worst) return { id: 'fire-margin', title, state: 'ok', headline: 'Smoke does not reach an occupied room', basis: 'Smoke stays above head height in every room people start in.' };
  return {
    id: 'fire-margin', title, state: worst.marginS < 0 ? 'serious' : worst.marginS < worst.requiredS * 0.5 ? 'attention' : 'ok',
    headline: worst.marginS >= 0 ? `${fmtT(worst.marginS)} to spare` : `${fmtT(-worst.marginS)} too late`,
    basis: `${roomName(worst.space)}: smoke is down to head height after ${fmtT(worst.availableS)}; its last person is out of the building after ${fmtT(worst.requiredS)} (95th percentile).`,
  };
}
