import { BSI, CSM, DENSITY, FIRE, GROUPS, DOOR, PRE_MOVEMENT, RESPONSE_PRESETS, ROUTE, SIM, UNCERTAINTY, WALKING_SPEED, WEIDMANN } from '../constants';
import type { Cell, GroupMix, Plan } from '../types';
import { pointInPolygon, polygonCentroid } from '../utils/geo';
import type { SeededRandom } from '../utils/seeds';
import { doorCapacity } from './doors';
import { cellCentre, cellOfPoint, rasterize, type Grid } from './grid';
import { buildHazardRuntime, epochIndexAt, inHazard, smokeDoseRate, zoneDoseRate, type HazardOptions, type HazardRuntime } from './hazards';
import { moveBlocked, segmentsCross } from './geometry';
import { peopleSources } from '../utils/sources';

export interface ClusterInfo {
  id: string;
  label: string;
  people: number;
  mix: GroupMix;
  /** Flat indices of the walkable cells inside the cluster polygon (or within a hotspot's radius). */
  cells: number[];
  /** Hotspots only: cumulative sampling weights over `cells` (bunched around the centre). Absent = uniform. */
  cum?: number[];
  /** Exit indices that at least one of the cluster's cells can reach (before any hazard fires). */
  reachableExitIdx: number[];
  preferredExitIdx: number;
}

/** Everything that is identical across Monte Carlo runs of one plan (grid, routing fields, capacities). */
export interface SimContext {
  plan: Plan;
  grid: Grid;
  exitIds: string[];
  exitIndex: Map<string, number>;
  /** persons/s per exit */
  capacity: Float64Array;
  /** per exit: 1 where the flat cell is one of that exit's opening cells */
  exitCellFlag: Uint8Array[];
  /** per exit: index into grid.doorLines */
  exitDoor: Int32Array;
  /** persons/s per door (every door, indexed like grid.doorLines): the SFPE capacity no door may exceed */
  doorCapacity: Float64Array;
  hazards: HazardRuntime;
  clusters: ClusterInfo[];
  unreachableClusters: string[];
  totalPeople: number;
  /** Simulated seconds after which a run stops (the plan's own value, or chosen from the building and the crowd). */
  timeLimitS: number;
}

export interface AgentSampling {
  clusterId: string;
  clusterIdx: number;
  startCell: Cell;
  x: number;
  y: number;
  freeSpeed: number; // m/s
  preMovementDelay: number; // s (already includes the plan's alarm time)
  exitChoice: string; // door ID, '' when no exit is reachable
  exitIdx: number;
  /** Fixed per-exit misjudgement of travel time (lognormal, median 1). Length = number of exits. */
  perceive: number[];
  /** Keeps reconsidering the exit while walking (false for people following a manual cluster -> exit assignment). */
  replans: boolean;
  /** body radius, m */
  radius: number;
}

/** The per-trial draw of the inputs nobody knows exactly (constants.UNCERTAINTY). All are multipliers with median 1. */
export interface TrialParams {
  preMovement: number;
  speed: number;
  doorFlow: number;
  timeGap: number;
}
export type AgentSample = AgentSampling[] & { params?: TrialParams };

export interface TraceFrame {
  t: number;
  pos: Float32Array; // x0,y0,x1,y1,...
  status: Uint8Array; // 0 waiting, 1 walking, 2 queueing, 3 out, 4 casualty, 5 stuck
}

export interface RunResult {
  evacuationTimes: number[]; // per evacuated person
  conservationOk: boolean;
  casualties: number;
  remaining: number;
  /** Of `remaining`: people with no usable way out (cut off, boxed in, or the crowd could make no further progress). */
  trapped: number;
  /** Of `remaining`: people still on their way when the run reached its time limit. */
  notFinished: number;
  exitLoads: Map<string, number>;
  densityAccum: Float32Array; // per-cell PEAK local density over the run (persons/m²)
  peakDensity: number;
  peakDensityCell: Cell;
  // ---- extras used by the analysis layer ----
  lastCompletion: number;
  critSeconds: Float32Array; // per cell: seconds the local density exceeded BSI.rhoCritical
  casualtyCells: { x: number; y: number }[];
  clusterTimeSum: Float64Array;
  clusterTimeCount: Float64Array;
  clusterExitCounts: number[][]; // [cluster][exit]
  queueWaitSum: Float64Array; // per exit
  queueCount: Float64Array;
  queueMax: Float64Array;
  wallViolations: number;
  /** per exit: when its first and last person left (s), for the busy-time flow rate */
  exitFirstT: Float64Array;
  exitLastT: Float64Array;
  /** time by which 95% of the people who got out had left */
  t95People: number;
  trace?: TraceFrame[];
}

export interface SimOptions {
  /** V1 behaviour: everyone walks to the exit that was quickest at the start and never reconsiders (for comparisons and tests). */
  staticRouting?: boolean;
  trace?: boolean;
  /** Test hook: no pre-movement delay, everyone starts at t = alarm time. */
  noPreMovement?: boolean;
  /** Test hook: treat every person as an individual (no companion groups). */
  noGroups?: boolean;
  /** Validation hook: every trial uses the central parameter values (no per-trial parameter uncertainty). */
  noParamUncertainty?: boolean;
  /** Validation hook: doors are not held to the SFPE capacity, so the flow that emerges from the movement model can be measured. */
  noDoorCap?: boolean;
  /** Validation hook: time step (s) instead of SIM.dtS, for the step-size sensitivity check. */
  dtS?: number;
}

export function buildSimContext(plan: Plan, hazardOpts: HazardOptions = {}): SimContext {
  const grid = rasterize(plan);
  for (const d of plan.doors) doorCapacity(d.widthM, DOOR.specificFlowDefault, d.id); // throws InvalidDoorError
  const exitIds = plan.doors.filter((d) => d.isExit && grid.exits.has(d.id)).map((d) => d.id);
  const exitIndex = new Map(exitIds.map((id, i) => [id, i]));
  const capacity = new Float64Array(exitIds.length);
  const doorCap = new Float64Array(grid.doorLines.length);
  grid.doorLines.forEach((l, k) => { doorCap[k] = doorCapacity(l.widthM, DOOR.specificFlowDefault, l.id); });
  const exitDoor = new Int32Array(exitIds.length);
  exitIds.forEach((id, k) => { exitDoor[k] = grid.doorLines.findIndex((l) => l.id === id); });
  const exitCellFlag = exitIds.map((id, k) => {
    const flag = new Uint8Array(grid.rows * grid.cols);
    for (const c of grid.exits.get(id)!) flag[c.row * grid.cols + c.col] = 1;
    const door = plan.doors.find((d) => d.id === id)!;
    capacity[k] = doorCapacity(door.widthM, DOOR.specificFlowDefault, id);
    return flag;
  });
  const hazards = buildHazardRuntime(plan, grid, exitIds, hazardOpts);
  const T0 = hazards.epochs[0]!.T;
  // People are placed on the building's floor as drawn. A zone that is already closed at t = 0 still has the people who
  // were standing in it: they walk out by the zone's escape field (hazards.ts).
  const walk0 = grid.walk;
  const escape0 = hazards.epochs[0]!.escape;

  const clusters: ClusterInfo[] = [];
  const unreachableClusters: string[] = [];
  const claimed = new Uint8Array(walk0.length); // a floor cell belongs to ONE people area, so overlapping areas cannot double-count
  for (const cl of peopleSources(plan)) {
    const cells: number[] = [];
    let cum: number[] | undefined;
    if (cl.hotspot) {
      const { at, radiusM } = cl.hotspot;
      const sigma = Math.max(1e-6, radiusM / 2);
      const w: number[] = [];
      for (let i = 0; i < walk0.length; i++) {
        if (!walk0[i]) continue;
        const c = cellCentre(grid, i);
        const d2 = (c.x - at.x) ** 2 + (c.y - at.y) ** 2;
        if (d2 <= radiusM * radiusM) { cells.push(i); w.push(Math.exp(-d2 / (2 * sigma * sigma))); }
      }
      if (cells.length > 0) {
        const total = w.reduce((a, b) => a + b, 0);
        let acc = 0;
        cum = w.map((v) => (acc += v / total));
        cum[cum.length - 1] = 1;
      }
    } else {
      for (let i = 0; i < walk0.length; i++) {
        if (walk0[i] && !claimed[i] && pointInPolygon(cellCentre(grid, i), cl.polygonWorld)) { cells.push(i); claimed[i] = 1; }
      }
    }
    // nobody starts wedged in a gap narrower than a body (between two desks, behind a pillar) if the area has open floor
    if (cells.length > 0) {
      const open: number[] = [];
      const openCum: number[] = [];
      cells.forEach((i, k) => { if (!grid.tight[i]) { open.push(i); if (cum) openCum.push(cum[k]! - (k > 0 ? cum[k - 1]! : 0)); } });
      if (open.length > 0 && open.length < cells.length) {
        cells.length = 0;
        cells.push(...open);
        if (cum) {
          const tot = openCum.reduce((a, b) => a + b, 0) || 1;
          let acc = 0;
          cum = openCum.map((v) => (acc += v / tot));
          cum[cum.length - 1] = 1;
        }
      }
    }
    if (cells.length === 0) {
      const ctr = cl.hotspot ? cl.hotspot.at : polygonCentroid(cl.polygonWorld);
      const c = cellOfPoint(grid, ctr.x, ctr.y);
      if (c && walk0[c.row * grid.cols + c.col]) cells.push(c.row * grid.cols + c.col);
    }
    const reachable: number[] = [];
    for (let e = 0; e < exitIds.length; e++) {
      if (cells.some((i) => Number.isFinite(T0[e]![i]))) reachable.push(e);
    }
    // standing inside a closed zone from which there is a way out: every exit that is open counts as reachable
    if (reachable.length === 0 && escape0 && cells.some((i) => escape0[i]! < Infinity)) {
      for (let e = 0; e < exitIds.length; e++) if (!hazards.epochs[0]!.blockedExits.has(exitIds[e]!)) reachable.push(e);
    }
    if (reachable.length === 0) unreachableClusters.push(cl.id);
    const pref = plan.clusterExitAssignment?.[cl.id];
    clusters.push({
      id: cl.id,
      label: cl.label,
      people: Math.max(0, Math.round(cl.people)),
      mix: cl.groupMix,
      cells,
      cum,
      reachableExitIdx: reachable,
      preferredExitIdx: pref !== undefined ? (exitIndex.get(pref) ?? -1) : -1,
    });
  }
  const totalPeople = clusters.reduce((s, c) => s + c.people, 0);
  return {
    plan, grid, exitIds, exitIndex, capacity, exitCellFlag, exitDoor, doorCapacity: doorCap, hazards, clusters, unreachableClusters,
    totalPeople,
    timeLimitS: plan.maxTimeS && plan.maxTimeS > 0 ? plan.maxTimeS : timeLimitFor(plan, T0, clusters, capacity, totalPeople),
  };
}

/**
 * How long a run is allowed to take when the plan does not say. A generous hand estimate of the clearance time (alarm,
 * the slowest reaction, the longest walk at a slow pace, the whole crowd through the exits at their lowest capacity),
 * doubled, and never less than the 20 minutes V3 used for everything. A run that reaches the limit is reported as
 * "not finished", never mistaken for people who are trapped.
 */
export function timeLimitFor(plan: Plan, T0: Float32Array[], clusters: ClusterInfo[], capacity: Float64Array, totalPeople: number): number {
  const resp = RESPONSE_PRESETS[plan.response ?? 'typical'] ?? PRE_MOVEMENT;
  const slowestStart = plan.alarmTimeSeconds + resp.median * Math.exp(resp.sigma * PRE_MOVEMENT.tailZ) * UNCERTAINTY.clampHi + GROUPS.gatherS;
  let farthest = 0;
  for (const cl of clusters) {
    if (cl.people <= 0) continue;
    for (const i of cl.cells) {
      let best = Infinity;
      for (const T of T0) if (T[i]! < best) best = T[i]!;
      if (best < Infinity && best > farthest) farthest = best;
    }
  }
  const slowWalk = farthest * (WEIDMANN.v0 / WALKING_SPEED.wheelchairMin);
  let cap = 0;
  for (const c of capacity) cap += c;
  const throughDoors = cap > 0 ? totalPeople / (cap * UNCERTAINTY.clampLo) : 0;
  const estimate = slowestStart + slowWalk + throughDoors;
  return Math.min(SIM.maxTimeCapS, Math.max(SIM.maxTimeS, Math.ceil((SIM.timeLimitFactor * estimate) / 60) * 60));
}

type Kind = 'adult' | 'child' | 'elderly' | 'wheelchair';
const SPEED_PARAMS: Record<Kind, [number, number, number, number]> = {
  adult: [WALKING_SPEED.adultMean, WALKING_SPEED.adultStdDev, WALKING_SPEED.adultMin, WALKING_SPEED.adultMax],
  child: [WALKING_SPEED.childMean, WALKING_SPEED.childStdDev, WALKING_SPEED.childMin, WALKING_SPEED.childMax],
  elderly: [WALKING_SPEED.elderlyMean, WALKING_SPEED.elderlyStdDev, WALKING_SPEED.elderlyMin, WALKING_SPEED.elderlyMax],
  wheelchair: [WALKING_SPEED.wheelchairMean, WALKING_SPEED.wheelchairStdDev, WALKING_SPEED.wheelchairMin, WALKING_SPEED.wheelchairMax],
};

function pickKind(mix: GroupMix, u: number): Kind {
  const total = mix.adult + mix.child + mix.elderly + mix.wheelchair;
  if (total <= 0) return 'adult';
  let acc = 0;
  for (const k of ['adult', 'child', 'elderly', 'wheelchair'] as Kind[]) {
    acc += mix[k] / total;
    if (u < acc) return k;
  }
  return 'adult';
}

/** Value of an exit's field at a cell, falling back to the best 4-neighbour when the cell itself is blocked. */
function fieldAt(T: Float32Array, grid: Grid, idx: number): number {
  const v = T[idx]!;
  if (Number.isFinite(v)) return v;
  const { rows, cols } = grid;
  const r = (idx / cols) | 0;
  const c = idx - r * cols;
  let best = Infinity;
  if (r > 0) best = Math.min(best, T[idx - cols]!);
  if (r < rows - 1) best = Math.min(best, T[idx + cols]!);
  if (c > 0) best = Math.min(best, T[idx - 1]!);
  if (c < cols - 1) best = Math.min(best, T[idx + 1]!);
  return best;
}

/**
 * Real crowds are not independent individuals: about 70 % of pedestrians move in groups, mostly pairs (Moussaïd et al. 2010).
 * Companions start together, wait for the slowest to be ready, walk at the pace of the slowest and leave by the same exit
 * (families, friends, a teacher with pupils). Draws are made in a fixed order so that paired runs stay paired.
 */
function formGroups(out: AgentSampling[], start: number, rng: SeededRandom, noPre: boolean, ctx: SimContext): void {
  let i = start;
  while (i < out.length) {
    const u = rng.next();
    let size = u < GROUPS.size1 ? 1 : u < GROUPS.size1 + GROUPS.size2 ? 2 : u < GROUPS.size1 + GROUPS.size2 + GROUPS.size3 ? 3 : 4;
    size = Math.min(size, out.length - i);
    if (size > 1) {
      const lead = out[i]!;
      let slowest = lead.freeSpeed;
      let latest = lead.preMovementDelay;
      for (let k = 1; k < size; k++) {
        slowest = Math.min(slowest, out[i + k]!.freeSpeed);
        latest = Math.max(latest, out[i + k]!.preMovementDelay);
      }
      for (let k = 0; k < size; k++) {
        const a = out[i + k]!;
        a.freeSpeed = slowest;
        a.preMovementDelay = noPre ? a.preMovementDelay : latest + GROUPS.gatherS;
        if (k > 0) {
          a.startCell = lead.startCell;
          const gx = lead.x + (rng.next() - 0.5) * GROUPS.spreadM;
          const gy = lead.y + (rng.next() - 0.5) * GROUPS.spreadM;
          // companions stand together, but never on the other side of a wall from each other
          const gc = cellOfPoint(ctx.grid, gx, gy);
          const okSpot = gc !== null && ctx.grid.walk[gc.row * ctx.grid.cols + gc.col] === 1 && !moveBlocked(ctx.grid.solid, lead.x, lead.y, gx, gy);
          a.x = okSpot ? gx : lead.x;
          a.y = okSpot ? gy : lead.y;
          a.exitChoice = lead.exitChoice; a.exitIdx = lead.exitIdx; a.perceive = lead.perceive; a.replans = lead.replans;
        }
      }
    }
    i += size;
  }
}

const clampU = (v: number): number => Math.min(UNCERTAINTY.clampHi, Math.max(UNCERTAINTY.clampLo, v));

export function sampleAgents(ctx: SimContext, rng: SeededRandom, opts: SimOptions = {}): AgentSample {
  const { grid, plan } = ctx;
  // the trial's own draw of the uncertain inputs comes first, so it is the same whatever else is switched on or off
  const drawn: TrialParams = {
    preMovement: clampU(Math.exp(UNCERTAINTY.preMovementSigma * rng.normal())),
    speed: clampU(1 + UNCERTAINTY.walkingSpeedSigma * rng.normal()),
    doorFlow: clampU(1 + UNCERTAINTY.doorFlowSigma * rng.normal()),
    timeGap: clampU(1 + UNCERTAINTY.timeGapSigma * rng.normal()),
  };
  const params: TrialParams = opts.noParamUncertainty ? { preMovement: 1, speed: 1, doorFlow: 1, timeGap: 1 } : drawn;
  const response = RESPONSE_PRESETS[plan.response ?? 'typical'] ?? { median: PRE_MOVEMENT.median, sigma: PRE_MOVEMENT.sigma };
  const T0 = ctx.hazards.epochs[0]!.T;
  const m = grid.metresPerCell;
  const out: AgentSample = [];
  out.params = params;
  ctx.clusters.forEach((cl, ci) => {
    const clusterStart = out.length;
    for (let k = 0; k < cl.people; k++) {
      if (cl.cells.length === 0) {
        out.push({ clusterId: cl.id, clusterIdx: ci, startCell: { row: 0, col: 0 }, x: 0, y: 0, freeSpeed: WEIDMANN.v0, preMovementDelay: 0, exitChoice: '', exitIdx: -1, perceive: [], replans: false, radius: CSM.radius.adult });
        continue;
      }
      let pick: number;
      if (cl.cum) {
        const u = rng.next();
        let lo = 0;
        let hi = cl.cum.length - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (cl.cum[mid]! < u) lo = mid + 1; else hi = mid; }
        pick = lo;
      } else pick = rng.int(cl.cells.length);
      const idx = cl.cells[pick]!;
      const row = (idx / grid.cols) | 0;
      const col = idx - row * grid.cols;
      const cx = grid.originX + (col + 0.5) * m;
      const cy = grid.originY + (row + 0.5) * m;
      const ox = (rng.next() - 0.5) * m;
      const oy = (rng.next() - 0.5) * m;
      // a cell can straddle a wall face: nobody may start on the far side of it (or inside the wall)
      let x = cx + ox;
      let y = cy + oy;
      if (moveBlocked(grid.solid, cx, cy, x, y)) {
        x = cx - ox; y = cy - oy;
        if (moveBlocked(grid.solid, cx, cy, x, y)) { x = cx; y = cy; }
      }
      const kind = pickKind(cl.mix, rng.next());
      const [mean, sd, lo, hi] = SPEED_PARAMS[kind];
      const freeSpeed = rng.truncatedNormal(mean, sd, lo, hi) * params.speed;
      const delay = opts.noPreMovement ? 0 : rng.lognormalCapped(response.median, response.sigma, PRE_MOVEMENT.tailZ) * params.preMovement;
      // Always draw the same random numbers, so a static and a dynamic run of one seed are paired.
      const perceiveRaw = ctx.exitIds.map(() => rng.lognormal(1, ROUTE.perceptionSigma));
      const replanRoll = rng.next();
      const staticMode = opts.staticRouting === true;
      const perceive = staticMode ? perceiveRaw.map(() => 1) : perceiveRaw;
      const forced = cl.preferredExitIdx >= 0 && Number.isFinite(fieldAt(T0[cl.preferredExitIdx]!, grid, idx));
      let exitIdx = -1;
      if (forced) exitIdx = cl.preferredExitIdx;
      else {
        let best = Infinity;
        for (let e = 0; e < ctx.exitIds.length; e++) {
          const v = fieldAt(T0[e]!, grid, idx) * perceive[e]!;
          if (v < best) { best = v; exitIdx = e; }
        }
      }
      const replans = !staticMode && !forced && replanRoll < ROUTE.replannerShare;
      out.push({
        clusterId: cl.id, clusterIdx: ci, startCell: { row, col }, x, y, freeSpeed,
        preMovementDelay: plan.alarmTimeSeconds + delay,
        exitChoice: exitIdx >= 0 ? ctx.exitIds[exitIdx]! : '', exitIdx, perceive, replans, radius: CSM.radius[kind],
      });
    }
    if (cl.cells.length > 0 && opts.noGroups !== true) formGroups(out, clusterStart, rng, opts.noPreMovement === true, ctx);
  });
  return out;
}

const PENDING = 0;
const MOVING = 1;
const OUT = 3;
const DEAD = 4;
const STUCK = 5;

const NEUTRAL: TrialParams = { preMovement: 1, speed: 1, doorFlow: 1, timeGap: 1 };

/**
 * One evacuation, start to finish (V4).
 *
 * People move in continuous space with the collision-free speed model (Tordeux, Chraibi & Seyfried 2016):
 *   direction = quickest-route direction + exponential repulsion from neighbours and walls,
 *   speed     = min(free speed, (distance to the person ahead - body size) / time gap).
 * Walls are exact line segments that nobody can cross. A door lets people through no faster than its SFPE capacity
 * (a token per person), so the handbook figure is an upper limit and crowding in front of the door can only make it worse.
 */
export function simulateRun(ctx: SimContext, agents: AgentSample, opts: SimOptions = {}): RunResult {
  const { grid, hazards } = ctx;
  const { rows, cols, links, solid } = grid;
  const m = grid.metresPerCell;
  const N = agents.length;
  const E = ctx.exitIds.length;
  const dt = opts.dtS ?? SIM.dtS;
  const params = agents.params ?? NEUTRAL;
  const Tgap = CSM.timeGapS * params.timeGap;
  const rad = DENSITY.neighbourhoodRadiusM;
  const rad2 = rad * rad;
  const area = Math.PI * rad2;
  const CUT = CSM.cutoffM;
  const CUT2 = CUT * CUT;
  const relax = Math.min(1, dt / CSM.directionRelaxS);
  const rw = CSM.wallBodyRadiusM;
  const SE = solid.edges;
  const doorLines = grid.doorLines;
  const nDoors = doorLines.length;

  const x = new Float64Array(N);
  const y = new Float64Array(N);
  const ex = new Float64Array(N);
  const ey = new Float64Array(N);
  const cell = new Int32Array(N);
  const status = new Uint8Array(N);
  const slow = new Uint8Array(N); // 1 while queueing (shown in the preview, counted as waiting at the exit)
  const exitIdx = new Int32Array(N);
  const startT = new Float64Array(N);
  const free = new Float64Array(N);
  const radius = new Float64Array(N);
  const stall = new Float32Array(N);
  const nextStep = new Int32Array(N);
  const squeezeUntil = new Float32Array(N);
  const lastStep = new Int32Array(N);
  const queueT = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const a = agents[i]!;
    x[i] = a.x;
    y[i] = a.y;
    const c0 = cellOfPoint(grid, a.x, a.y);
    cell[i] = c0 ? c0.row * cols + c0.col : a.startCell.row * cols + a.startCell.col;
    exitIdx[i] = a.exitIdx;
    startT[i] = opts.noPreMovement ? ctx.plan.alarmTimeSeconds : a.preMovementDelay;
    free[i] = a.freeSpeed;
    radius[i] = a.radius ?? CSM.radius.adult;
    const canEscape = a.exitIdx < 0 && E > 0 && hazards.epochs[0]!.escape !== null && hazards.epochs[0]!.escape![cell[i]!]! < Infinity;
    if (canEscape) exitIdx[i] = 0; // no exit field reaches a closed zone; the person leaves the zone first, then chooses
    status[i] = a.exitIdx < 0 && !canEscape ? STUCK : PENDING;
  }

  const exitLoad = new Float64Array(E);
  const queueWaitSum = new Float64Array(E);
  const queueCount = new Float64Array(E);
  const queueMax = new Float64Array(E);
  const exitFirstT = new Float64Array(E).fill(NaN);
  const exitLastT = new Float64Array(E).fill(NaN);
  const exitOfDoor = new Int32Array(nDoors).fill(-1);
  for (let e = 0; e < E; e++) if (ctx.exitDoor[e]! >= 0) exitOfDoor[ctx.exitDoor[e]!] = e;
  const tokens = new Float64Array(nDoors).fill(1);
  const tokenRate = new Float64Array(nDoors);
  const tokenMax = new Float64Array(nDoors);
  for (let d = 0; d < nDoors; d++) {
    tokenRate[d] = opts.noDoorCap ? 1e9 : ctx.doorCapacity[d]! * params.doorFlow;
    tokenMax[d] = 1 + tokenRate[d]! * dt; // the remainder carries over, so the long-run rate is exactly the capacity
  }
  const doorShut = new Uint8Array(nDoors);
  const nCl = ctx.clusters.length;
  const clusterTimeSum = new Float64Array(nCl);
  const clusterTimeCount = new Float64Array(nCl);
  const clusterExitCounts = Array.from({ length: nCl }, () => new Array<number>(E).fill(0));
  const peak = new Float32Array(rows * cols);
  const crit = new Float32Array(rows * cols);
  const critStamp = new Int32Array(rows * cols).fill(-1);
  const casualtyCells: { x: number; y: number }[] = [];
  const dose = new Float32Array(N);
  const evacuationTimes: number[] = [];
  let casualties = 0;
  let lastCompletion = 0;
  let wallViolations = 0;
  let peakDensity = 0;
  let peakCell = 0;

  // spatial hash of everyone who is walking
  const nbx = Math.ceil((cols * m) / CUT) + 2;
  const nby = Math.ceil((rows * m) / CUT) + 2;
  const head = new Int32Array(nbx * nby).fill(-1);
  const headStamp = new Int32Array(nbx * nby).fill(-1);
  const nextInBucket = new Int32Array(N);
  // per-person scratch: the neighbours found in the first pass, reused to find the person ahead
  const nbDx = new Float64Array(256);
  const nbDy = new Float64Array(256);
  const nbD = new Float64Array(256);
  const nbL = new Float64Array(256);

  let epochI = 0;
  let epoch = hazards.epochs[0]!;
  let active = 0;
  let pendingCount = 0;
  for (let i = 0; i < N; i++) if (status[i] === PENDING) { active++; pendingCount++; }

  const trace: TraceFrame[] | undefined = opts.trace ? [] : undefined;
  let traceEvery = Math.max(1, Math.round(SIM.traceIntervalS / dt));
  const snapshot = (t: number) => {
    if (!trace) return;
    if (trace.length >= SIM.maxTraceFrames) {
      // a long run: keep every second frame and record half as often from here on, so the preview always reaches the end
      let w = 0;
      for (let k = 0; k < trace.length; k += 2) trace[w++] = trace[k]!;
      trace.length = w;
      traceEvery *= 2;
    }
    const pos = new Float32Array(2 * N);
    const st = new Uint8Array(N);
    for (let i = 0; i < N; i++) { pos[2 * i] = x[i]!; pos[2 * i + 1] = y[i]!; st[i] = status[i] === MOVING && slow[i] ? 2 : status[i]!; }
    trace.push({ t, pos, status: st });
  };

  const setShut = () => {
    doorShut.fill(0);
    for (let e = 0; e < E; e++) if (epoch.blockedExits.has(ctx.exitIds[e]!) && ctx.exitDoor[e]! >= 0) doorShut[ctx.exitDoor[e]!] = 1;
  };
  setShut();

  /** Pick (or keep) an exit for agent i under the current epoch; mark it stuck if none can be reached. */
  const reroute = (i: number): void => {
    const cur = exitIdx[i]!;
    if (cur >= 0 && !epoch.blockedExits.has(ctx.exitIds[cur]!) && Number.isFinite(fieldAt(epoch.T[cur]!, grid, cell[i]!))) return;
    let best = -1;
    let bestT = Infinity;
    for (let e = 0; e < E; e++) {
      if (epoch.blockedExits.has(ctx.exitIds[e]!)) continue;
      const v = fieldAt(epoch.T[e]!, grid, cell[i]!);
      if (v < bestT) { bestT = v; best = e; }
    }
    if (best < 0 && epoch.escape && epoch.escape[cell[i]!]! < Infinity) {
      // inside a zone that has just closed: no exit field reaches here, but there is a way out of the zone. Keep going.
      exitIdx[i] = cur >= 0 ? cur : 0;
      return;
    }
    exitIdx[i] = best;
    if (best < 0) {
      if (status[i] === MOVING || status[i] === PENDING) active--;
      if (status[i] === PENDING) pendingCount--;
      status[i] = STUCK;
    }
  };

  // ---- bounded-rational re-routing (V2) ----
  const dynamic = !opts.staticRouting && E > 1;
  const nextThink = new Float64Array(N);
  const switches = new Uint8Array(N);
  const queueEst = new Float64Array(E);
  const enRoute = new Float64Array(E);
  const waiting = new Float64Array(E);
  let lastTick = -Infinity;
  for (let i = 0; i < N; i++) nextThink[i] = startT[i]! + ((i * 0.6180339887) % 1) * ROUTE.thinkIntervalS;
  const considerSwitch = (i: number): number => {
    const cur = exitIdx[i]!;
    const c = cell[i]!;
    if (!(fieldAt(epoch.T[cur]!, grid, c) > ROUTE.commitTimeS)) return cur;
    const per = agents[i]!.perceive;
    const cost = (e: number): number => {
      const tt = fieldAt(epoch.T[e]!, grid, c);
      if (!Number.isFinite(tt)) return Infinity;
      return tt * per[e]! + (tt <= ROUTE.viewTimeS ? queueEst[e]! : 0);
    };
    const here = cost(cur);
    let best = cur;
    let bestV = here;
    for (let e = 0; e < E; e++) {
      if (e === cur || epoch.blockedExits.has(ctx.exitIds[e]!)) continue;
      const v = cost(e) + ROUTE.switchPenaltyS;
      if (v < bestV) { bestV = v; best = e; }
    }
    return best !== cur && bestV < here * (1 - ROUTE.switchMargin) && here - bestV >= ROUTE.switchMinGainS ? best : cur;
  };

  // ---- route direction ----
  let gX = 0;
  let gY = 0;
  /** Downhill direction of the route field at one cell, using only neighbours that are not behind a wall. False at a flat spot. */
  const descent = (T: Float32Array, c: number): boolean => {
    const tc = T[c]!;
    if (!(tc < Infinity)) return false;
    const col = c % cols;
    const l = links[c]!;
    const te = col < cols - 1 && !(l & 1) ? T[c + 1]! : Infinity;
    const tw = col > 0 && !(links[c - 1]! & 1) ? T[c - 1]! : Infinity;
    const tn = c + cols < rows * cols && !(l & 2) ? T[c + cols]! : Infinity;
    const ts = c >= cols && !(links[c - cols]! & 2) ? T[c - cols]! : Infinity;
    let dx: number;
    let dy: number;
    if (te < Infinity && tw < Infinity) dx = (tw - te) / 2;
    else if (te < Infinity) dx = Math.max(0, tc - te);
    else if (tw < Infinity) dx = Math.min(0, tw - tc);
    else dx = 0;
    if (tn < Infinity && ts < Infinity) dy = (ts - tn) / 2;
    else if (tn < Infinity) dy = Math.max(0, tc - tn);
    else if (ts < Infinity) dy = Math.min(0, ts - tc);
    else dy = 0;
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) return false;
    gX = dx / len;
    gY = dy / len;
    return true;
  };
  let dirX = 0;
  let dirY = 0;
  /** Route direction at a point: the downhill directions of the four nearest cell centres, blended (never across a wall). */
  const routeDir = (T: Float32Array, px: number, py: number, c: number): boolean => {
    const row = (c / cols) | 0;
    const col = c - row * cols;
    const fx = (px - grid.originX) / m - (col + 0.5);
    const fy = (py - grid.originY) / m - (row + 0.5);
    const sc = fx >= 0 ? 1 : -1;
    const sr = fy >= 0 ? 1 : -1;
    const wx = Math.abs(fx);
    const wy = Math.abs(fy);
    let sx = 0;
    let sy = 0;
    let got = false;
    if (epoch.walk[c] && descent(T, c)) { const w = (1 - wx) * (1 - wy); sx += gX * w; sy += gY * w; got = true; }
    const c2 = col + sc;
    const r2 = row + sr;
    const hOk = c2 >= 0 && c2 < cols && !(links[sc > 0 ? c : c - 1]! & 1);
    const vOk = r2 >= 0 && r2 < rows && !(links[sr > 0 ? c : c - cols]! & 2);
    const ch = c + sc;
    const cv = c + sr * cols;
    if (hOk && epoch.walk[ch] && descent(T, ch)) { const w = wx * (1 - wy); sx += gX * w; sy += gY * w; got = true; }
    if (vOk && epoch.walk[cv] && descent(T, cv)) { const w = (1 - wx) * wy; sx += gX * w; sy += gY * w; got = true; }
    if (hOk && vOk) {
      const cd = cv + sc;
      const viaH = !(links[sr > 0 ? ch : ch - cols]! & 2);
      const viaV = !(links[sc > 0 ? cv : cv - 1]! & 1);
      if ((viaH || viaV) && epoch.walk[cd] && descent(T, cd)) { const w = wx * wy; sx += gX * w; sy += gY * w; got = true; }
    }
    if (got) {
      const len = Math.hypot(sx, sy);
      if (len > 1e-6) { dirX = sx / len; dirY = sy / len; return true; }
    }
    // flat spot, or standing in a cell the field does not cover (the sliver of a cell beside a wall): head for the best cell nearby
    let best = -1;
    let bt = Infinity;
    for (let dr = -1; dr <= 1; dr++)
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const rr = row + dr;
        const cc = col + dc;
        if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue;
        const nb = rr * cols + cc;
        if (!epoch.walk[nb] || !(T[nb]! < bt)) continue;
        if (moveBlocked(solid, px, py, grid.originX + (cc + 0.5) * m, grid.originY + (rr + 0.5) * m)) continue;
        bt = T[nb]!;
        best = nb;
      }
    if (best < 0 || !(bt < (T[c]! < Infinity && epoch.walk[c] ? T[c]! : Infinity))) return false;
    const tx = grid.originX + ((best % cols) + 0.5) * m - px;
    const ty = grid.originY + (((best / cols) | 0) + 0.5) * m - py;
    const len = Math.hypot(tx, ty) || 1;
    dirX = tx / len;
    dirY = ty / len;
    return true;
  };

  const leave = (i: number, e: number, when: number): void => {
    status[i] = OUT;
    active--;
    evacuationTimes.push(when);
    if (when > lastCompletion) lastCompletion = when;
    exitLoad[e] = exitLoad[e]! + 1;
    if (!(exitFirstT[e]! <= when)) exitFirstT[e] = when;
    if (!(exitLastT[e]! >= when)) exitLastT[e] = when;
    const wait = queueT[i]!;
    queueWaitSum[e] = queueWaitSum[e]! + wait;
    queueCount[e] = queueCount[e]! + 1;
    if (wait > queueMax[e]!) queueMax[e] = wait;
    const ci = agents[i]!.clusterIdx;
    clusterTimeSum[ci] = clusterTimeSum[ci]! + when;
    clusterTimeCount[ci] = clusterTimeCount[ci]! + 1;
    clusterExitCounts[ci]![e] = clusterExitCounts[ci]![e]! + 1;
  };

  // deadlock watchdog
  const refX = new Float64Array(N);
  const refY = new Float64Array(N);
  let quietWindows = 0;
  let exitsThisWindow = 0;
  const windowSteps = Math.max(1, Math.round(CSM.deadlockWindowS / 3 / dt));

  const maxSteps = Math.ceil(ctx.timeLimitS / dt);
  let gaveUp = false;
  let step = 0;
  snapshot(0);
  while (active > 0 && step < maxSteps) {
    step++;
    const t = step * dt;

    // ---- epoch change: re-route walkers ----
    const ei = epochIndexAt(hazards, t);
    if (ei !== epochI) {
      epochI = ei;
      epoch = hazards.epochs[ei]!;
      setShut();
      for (let i = 0; i < N; i++) if (status[i] === MOVING) reroute(i);
    }

    // ---- hazards: anyone caught in an active hazard zone is a casualty ----
    if (hazards.zones.length > 0 || hazards.fires.length > 0) {
      for (let i = 0; i < N; i++) {
        const s = status[i]!;
        if (s === OUT || s === DEAD) continue;
        let dead = inHazard(hazards, x[i]!, y[i]!, cell[i]!, t);
        if (!dead && hazards.zones.length > 0) {
          const zr = zoneDoseRate(hazards, cell[i]!, t);
          if (zr > 0) {
            dose[i] = dose[i]! + zr * dt;
            if (dose[i]! >= 1) dead = true;
            else if (s === PENDING && startT[i]! > t + FIRE.cueDelayS) startT[i] = t + FIRE.cueDelayS; // nobody waits out a countdown in a place that is killing them
          }
        }
        if (!dead && hazards.fires.length > 0) {
          const rate = smokeDoseRate(hazards, cell[i]!, t);
          if (rate > 0) {
            dose[i] = dose[i]! + rate * dt;
            if (dose[i]! >= 1) dead = true;
            else if (s === PENDING && startT[i]! > t + FIRE.cueDelayS) startT[i] = t + FIRE.cueDelayS;
          }
        }
        if (dead) {
          if (s === PENDING || s === MOVING) active--;
          if (s === PENDING) pendingCount--;
          status[i] = DEAD;
          casualties++;
          casualtyCells.push({ x: x[i]!, y: y[i]! });
        }
      }
    }

    // ---- release people whose pre-movement time has elapsed ----
    if (pendingCount > 0) {
      for (let i = 0; i < N; i++) {
        if (status[i] === PENDING && startT[i]! <= t) {
          status[i] = MOVING;
          pendingCount--;
          lastStep[i] = step - 1;
          nextStep[i] = step;
          ex[i] = 0;
          ey[i] = 0;
          reroute(i);
        }
      }
    }

    // ---- once a second: how long is each exit's queue, as seen by someone close enough to look? ----
    if (dynamic && t - lastTick >= 1) {
      lastTick = t;
      enRoute.fill(0);
      waiting.fill(0);
      for (let i = 0; i < N; i++) {
        if (status[i] !== MOVING) continue;
        const e = exitIdx[i]!;
        if (e < 0) continue;
        if (slow[i]) waiting[e] = waiting[e]! + 1;
        else if (fieldAt(epoch.T[e]!, grid, cell[i]!) <= ROUTE.viewTimeS) enRoute[e] = enRoute[e]! + 1;
      }
      for (let e = 0; e < E; e++) queueEst[e] = (waiting[e]! + ROUTE.enRouteWeight * enRoute[e]!) / ctx.capacity[e]!;
    }

    // ---- door capacity: one token per person, refilled at the SFPE rate ----
    for (let d = 0; d < nDoors; d++) tokens[d] = Math.min(tokenMax[d]!, tokens[d]! + tokenRate[d]! * dt);

    // ---- spatial hash ----
    for (let i = 0; i < N; i++) {
      if (status[i] !== MOVING) continue;
      const bx = Math.min(nbx - 1, Math.max(0, Math.floor((x[i]! - grid.originX) / CUT) + 1));
      const by = Math.min(nby - 1, Math.max(0, Math.floor((y[i]! - grid.originY) / CUT) + 1));
      const b = by * nbx + bx;
      if (headStamp[b] !== step) { headStamp[b] = step; head[b] = -1; }
      nextInBucket[i] = head[b]!;
      head[b] = i;
    }

    // ---- move everyone who is walking (in a rotating order, so nobody is always served first at a door) ----
    const rot = N > 0 ? (step * 7919) % N : 0;
    for (let n0 = 0; n0 < N; n0++) {
      const i = n0 + rot < N ? n0 + rot : n0 + rot - N;
      if (status[i] !== MOVING) continue;
      // someone crawling along inside a queue re-decides three times a second instead of ten (a human reaction time, and
      // most of the cost of a very large crowd). They are still an obstacle to others and still count as waiting.
      if (nextStep[i]! > step) {
        if (slow[i]) queueT[i] = queueT[i]! + dt;
        continue;
      }
      const dti = (step - lastStep[i]!) * dt;
      lastStep[i] = step;
      const px = x[i]!;
      const py = y[i]!;
      const ci = cell[i]!;
      const ri = radius[i]!;

      let e = exitIdx[i]!;
      if (dynamic && agents[i]!.replans && e >= 0 && t >= nextThink[i]! && switches[i]! < ROUTE.maxSwitches) {
        nextThink[i] = t + ROUTE.thinkIntervalS;
        const ne = considerSwitch(i);
        if (ne !== e) { exitIdx[i] = ne; switches[i] = switches[i]! + 1; e = ne; }
      }
      if (e < 0) { reroute(i); continue; }
      const T = epoch.T[e]!;

      // -- where do I want to go? --
      let haveDir = false;
      const dl = doorLines[ctx.exitDoor[e]!];
      if (dl) {
        // close to my exit: walk straight at the opening and on through it
        const ux = dl.bx - dl.ax;
        const uy = dl.by - dl.ay;
        const len = Math.hypot(ux, uy) || 1e-9;
        const along = ((px - dl.ax) * ux + (py - dl.ay) * uy) / len;
        const perp = (px - dl.ax) * dl.nx + (py - dl.ay) * dl.ny; // negative = inside the building
        if (perp <= 0.05 && perp > -CSM.exitAimM && along > -CSM.exitAimM && along < len + CSM.exitAimM) {
          const inset = Math.min(ri + 0.05, len / 2 - 0.02);
          const a2 = Math.min(len - inset, Math.max(inset, along));
          const qx = dl.ax + (ux / len) * a2;
          const qy = dl.ay + (uy / len) * a2;
          if (!moveBlocked(solid, px, py, qx - dl.nx * 0.01, qy - dl.ny * 0.01)) {
            const tx = qx + dl.nx * 0.4 - px;
            const ty = qy + dl.ny * 0.4 - py;
            const tl = Math.hypot(tx, ty) || 1;
            dirX = tx / tl;
            dirY = ty / tl;
            haveDir = true;
          }
        }
      }
      if (!haveDir && !epoch.walk[ci] && epoch.escape && epoch.escape[ci]! < Infinity && descent(epoch.escape, ci)) {
        // caught inside a closed zone: walk out of it by the shortest way
        dirX = gX;
        dirY = gY;
        haveDir = true;
      }
      if (!haveDir) haveDir = routeDir(T, px, py, ci);
      if (!haveDir) {
        // no way forward from here right now
        stall[i] = stall[i]! + dti;
        if (stall[i]! > 5) {
          const before = exitIdx[i]!;
          exitIdx[i] = -1;
          reroute(i);
          if (status[i] === MOVING && exitIdx[i] === before && !(fieldAt(epoch.T[before]!, grid, ci) < Infinity)) { status[i] = STUCK; active--; }
          stall[i] = 0;
        }
        continue;
      }
      const d0x = dirX;
      const d0y = dirY;

      // -- neighbours: steer away, count density, remember them for the spacing rule --
      const bx = Math.min(nbx - 1, Math.max(0, Math.floor((px - grid.originX) / CUT) + 1));
      const by = Math.min(nby - 1, Math.max(0, Math.floor((py - grid.originY) / CUT) + 1));
      let nAll = 0;
      let cnt = 0;
      let repX = 0;
      let repY = 0;
      let pushX = 0;
      let pushY = 0;
      for (let oy = -1; oy <= 1; oy++)
        for (let ox = -1; ox <= 1; ox++) {
          const xx = bx + ox;
          const yy = by + oy;
          if (xx < 0 || yy < 0 || xx >= nbx || yy >= nby) continue;
          const b = yy * nbx + xx;
          if (headStamp[b] !== step) continue;
          for (let j = head[b]!; j >= 0; j = nextInBucket[j]!) {
            if (j === i || status[j] !== MOVING) continue;
            const ddx = x[j]! - px;
            const ddy = y[j]! - py;
            const d2 = ddx * ddx + ddy * ddy;
            if (d2 > CUT2) continue;
            if (d2 <= rad2) nAll++;
            const d = Math.sqrt(d2);
            const lij = ri + radius[j]!;
            const gap = d - lij;
            if (gap < CSM.repulsionCutoffM) {
              let ux: number;
              let uy: number;
              if (d > 1e-6) { ux = ddx / d; uy = ddy / d; }
              else { const a = i * 2.399963; ux = Math.cos(a); uy = Math.sin(a); }
              const w = CSM.neighbourStrength * Math.exp(-Math.max(gap, -0.2) / CSM.neighbourRangeM);
              repX -= w * ux;
              repY -= w * uy;
              // two people face to face would both stop: each steers to their own left and they pass
              if (ex[j]! * d0x + ey[j]! * d0y < -0.3 && ux * d0x + uy * d0y > 0.5) {
                repX += w * CSM.headOnBias * -d0y;
                repY += w * CSM.headOnBias * d0x;
              }
              if (gap < 0) { pushX -= ux * -gap * 0.5; pushY -= uy * -gap * 0.5; }
            }
            if (cnt < 256) { nbDx[cnt] = ddx; nbDy[cnt] = ddy; nbD[cnt] = d; nbL[cnt] = lij; cnt++; }
          }
        }

      // -- density statistics --
      const dStat = Math.min(WEIDMANN.rhoMax, (nAll + 1) / area);
      if (dStat > peak[ci]!) peak[ci] = dStat;
      if (dStat > peakDensity) { peakDensity = dStat; peakCell = ci; }
      if (dStat > BSI.rhoCritical && critStamp[ci] !== step) { critStamp[ci] = step; crit[ci] = crit[ci]! + dt; }

      // -- walls: steer away from the faces that are close --
      const sb = Math.floor((py - solid.by0) / solid.bsize) * solid.bcols + Math.floor((px - solid.bx0) / solid.bsize);
      const k0 = sb >= 0 && sb < solid.bcols * solid.brows ? solid.start[sb]! : 0;
      const k1 = sb >= 0 && sb < solid.bcols * solid.brows ? solid.start[sb + 1]! : 0;
      let wallAheadV = Infinity;
      let wRepX = 0;
      let wRepY = 0;
      for (let k = k0; k < k1; k++) {
        const q = 4 * solid.items[k]!;
        const x0 = SE[q]!;
        const y0 = SE[q + 1]!;
        const sx = SE[q + 2]! - x0;
        const sy = SE[q + 3]! - y0;
        const l2 = sx * sx + sy * sy;
        let tt = l2 > 0 ? ((px - x0) * sx + (py - y0) * sy) / l2 : 0;
        tt = tt < 0 ? 0 : tt > 1 ? 1 : tt;
        const wx = x0 + tt * sx - px;
        const wy = y0 + tt * sy - py;
        const dw = Math.hypot(wx, wy);
        if (dw > rw + 0.45) continue;
        const ux = dw > 1e-6 ? wx / dw : 0;
        const uy = dw > 1e-6 ? wy / dw : 0;
        const w = CSM.wallStrength * Math.exp(-Math.max(dw - rw, -0.1) / CSM.wallRangeM);
        wRepX -= w * ux;
        wRepY -= w * uy;
      }
      // Wedged for a while (a gap narrower than a body, a tight corner): sidle on along the route, slowly, without being
      // pushed around by the walls. Walls still cannot be crossed.
      if (stall[i]! > CSM.stallWiggleAfterS && nAll < 4) squeezeUntil[i] = t + 3;
      const squeeze = t < squeezeUntil[i]!;
      if (!squeeze) { repX += wRepX; repY += wRepY; }

      // -- heading: route direction plus steering, turned towards gradually --
      let tx = d0x + repX;
      let ty = d0y + repY;
      let tl = Math.hypot(tx, ty);
      if (tl < 1e-6) { tx = d0x; ty = d0y; tl = 1; }
      tx /= tl;
      ty /= tl;
      if (stall[i]! > CSM.stallWiggleAfterS && !squeeze) {
        // boxed in for a while: try a step to one side (the side alternates)
        const sgn = ((i + Math.floor(t / 2)) & 1) === 0 ? 1 : -1;
        const c = Math.cos(0.9 * sgn);
        const s = Math.sin(0.9 * sgn);
        const rx = tx * c - ty * s;
        ty = tx * s + ty * c;
        tx = rx;
      }
      let hx = ex[i]!;
      let hy = ey[i]!;
      if (hx === 0 && hy === 0) { hx = tx; hy = ty; }
      else {
        hx += relax * (tx - hx);
        hy += relax * (ty - hy);
        const hl = Math.hypot(hx, hy);
        if (hl < 1e-6) { hx = tx; hy = ty; } else { hx /= hl; hy /= hl; }
      }
      ex[i] = hx;
      ey[i] = hy;

      // -- speed: never closer than the time gap to whoever is ahead --
      const inSmoke = hazards.fires.length > 0 && smokeDoseRate(hazards, ci, t) > 0;
      const vFree = free[i]! * (inSmoke ? FIRE.smokeSpeedFactor : 1) * (grid.speedFactor ? grid.speedFactor[ci]! : 1) * (epoch.slow ? epoch.slow[ci]! : 1);
      let v = vFree;
      for (let k = 0; k < cnt; k++) {
        const along = nbDx[k]! * hx + nbDy[k]! * hy;
        if (along <= 0) continue;
        const lat = Math.abs(nbDy[k]! * hx - nbDx[k]! * hy);
        if (lat > nbL[k]! * CSM.aheadWidthFactor) continue;
        const vv = (nbD[k]! - nbL[k]!) / Tgap;
        if (vv < v) v = vv;
      }
      for (let k = k0; k < k1; k++) {
        const q = 4 * solid.items[k]!;
        const x0 = SE[q]!;
        const y0 = SE[q + 1]!;
        const sx = SE[q + 2]! - x0;
        const sy = SE[q + 3]! - y0;
        const l2 = sx * sx + sy * sy;
        let tt = l2 > 0 ? ((px - x0) * sx + (py - y0) * sy) / l2 : 0;
        tt = tt < 0 ? 0 : tt > 1 ? 1 : tt;
        const wx = x0 + tt * sx - px;
        const wy = y0 + tt * sy - py;
        const along = wx * hx + wy * hy;
        if (along <= 0) continue;
        if (Math.abs(wy * hx - wx * hy) > rw) continue;
        const vv = (Math.hypot(wx, wy) - rw) / Tgap;
        if (vv < wallAheadV) wallAheadV = vv;
      }
      if (squeeze) v = Math.min(v, vFree * CSM.squeezeFactor);
      else if (wallAheadV < v) v = wallAheadV;
      if (v < 0) v = 0;

      // -- step --
      let nx = px + hx * v * dti;
      let ny = py + hy * v * dti;
      if (pushX !== 0 || pushY !== 0) {
        const pl = Math.hypot(pushX, pushY);
        const cap = pl > 0.05 ? 0.05 / pl : 1;
        nx += pushX * cap;
        ny += pushY * cap;
      }
      let moved = true;
      if (moveBlocked(solid, px, py, nx, ny)) {
        // slide along whichever axis is free
        if (!moveBlocked(solid, px, py, nx, py)) ny = py;
        else if (!moveBlocked(solid, px, py, px, ny)) nx = px;
        else moved = false;
      }
      let outVia = -1;
      let outFrac = 1;
      let nearDoor = false;
      if (nDoors > 0) {
        const db = Math.floor((py - grid.doorIndex.by0) / grid.doorIndex.bsize) * grid.doorIndex.bcols + Math.floor((px - grid.doorIndex.bx0) / grid.doorIndex.bsize);
        if (db >= 0 && db < grid.doorIndex.bcols * grid.doorIndex.brows) {
          nearDoor = grid.doorIndex.start[db + 1]! > grid.doorIndex.start[db]!;
          if (moved)
          for (let k = grid.doorIndex.start[db]!; k < grid.doorIndex.start[db + 1]!; k++) {
            const d = grid.doorIndex.items[k]!;
            const L = doorLines[d]!;
            if (!segmentsCross(px, py, nx, ny, L.ax, L.ay, L.bx, L.by)) continue;
            if (doorShut[d] || tokens[d]! < 1) { moved = false; break; }
            tokens[d] = tokens[d]! - 1;
            const xe = exitOfDoor[d]!;
            if (xe >= 0) {
              const s0 = (px - L.ax) * L.nx + (py - L.ay) * L.ny;
              const s1 = (nx - L.ax) * L.nx + (ny - L.ay) * L.ny;
              if (s1 > s0) { outVia = xe; outFrac = s1 - s0 > 1e-9 ? Math.min(1, Math.max(0, -s0 / (s1 - s0))) : 1; }
            }
            break;
          }
        }
      }
      if (outVia >= 0) {
        x[i] = nx;
        y[i] = ny;
        exitIdx[i] = outVia;
        leave(i, outVia, t - dti + outFrac * dti);
        exitsThisWindow++;
        continue;
      }
      if (moved) {
        const nc = cellOfPoint(grid, nx, ny);
        const nci = nc ? nc.row * cols + nc.col : -1;
        // stepping onto a cell that is not floor (flames, an obstacle, off the plan) is refused unless that is where one already is
        if (nci < 0 || (!epoch.walk[nci] && epoch.walk[ci] && !grid.wallBlocked[nci])) moved = false;
        else if (!epoch.walk[nci] && !grid.walk[nci] && !grid.wallBlocked[nci] && grid.walk[ci]) moved = false;
        else { x[i] = nx; y[i] = ny; cell[i] = nci; }
      }
      const stepLen = moved ? Math.hypot(nx - px, ny - py) : 0;
      if (stepLen < 0.02 * dti) stall[i] = stall[i]! + dti;
      else if (stepLen > 0.3 * dti) stall[i] = 0;
      const isSlow = stepLen < CSM.queueSpeedFraction * free[i]! * dti && T[ci]! <= ROUTE.viewTimeS;
      slow[i] = isSlow ? 1 : 0;
      if (isSlow) queueT[i] = queueT[i]! + dt;
      // crawling and not at a door (where every step counts for the capacity): next decision in 0.3 s
      nextStep[i] = step + (!nearDoor && nAll >= 6 && stepLen < CSM.crawlSpeedMS * dti ? CSM.crawlSteps : 1);
      if (moved && moveBlocked(solid, px, py, x[i]!, y[i]!)) wallViolations++; // independent of the slide logic above: must stay 0
    }

    // ---- deadlock watchdog ----
    if (step % windowSteps === 0) {
      let maxDisp = 0;
      for (let i = 0; i < N; i++) {
        if (status[i] !== MOVING) continue;
        const d = Math.hypot(x[i]! - refX[i]!, y[i]! - refY[i]!);
        if (d > maxDisp) maxDisp = d;
        refX[i] = x[i]!;
        refY[i] = y[i]!;
      }
      if (exitsThisWindow === 0 && pendingCount === 0 && maxDisp < 0.5) quietWindows++;
      else quietWindows = 0;
      exitsThisWindow = 0;
      if (quietWindows >= 3) { gaveUp = true; break; } // nobody can make progress any more: the rest are counted as trapped
    }

    if (trace && step % traceEvery === 0) snapshot(t);
  }
  snapshot(step * dt);

  // People who could not get out stay where they are while the smoke keeps thickening; follow their exposure to the end (1 s steps).
  if (hazards.fires.length > 0) {
    const trapped: number[] = [];
    for (let i = 0; i < N; i++) if (status[i] === STUCK || status[i] === MOVING || status[i] === PENDING) trapped.push(i);
    for (let tt = step * dt; trapped.length > 0 && tt < ctx.timeLimitS; tt += 1) {
      for (let k = trapped.length - 1; k >= 0; k--) {
        const i = trapped[k]!;
        dose[i] = dose[i]! + smokeDoseRate(hazards, cell[i]!, tt) + zoneDoseRate(hazards, cell[i]!, tt);
        if (dose[i]! >= 1 || inHazard(hazards, x[i]!, y[i]!, cell[i]!, tt)) {
          status[i] = DEAD;
          casualties++;
          casualtyCells.push({ x: x[i]!, y: y[i]! });
          trapped.splice(k, 1);
        }
      }
    }
  }

  const evacuated = evacuationTimes.length;
  const exitLoads = new Map<string, number>();
  let loadSum = 0;
  ctx.exitIds.forEach((id, e) => { exitLoads.set(id, exitLoad[e]!); loadSum += exitLoad[e]!; });
  // Independent bookkeeping (counted from the final status of every agent), so conservation is a real check.
  let outCount = 0;
  let deadCount = 0;
  let stillIn = 0;
  let notFinished = 0;
  const timedOut = !gaveUp && step >= maxSteps;
  for (let i = 0; i < N; i++) {
    if (status[i] === OUT) outCount++;
    else if (status[i] === DEAD) deadCount++;
    else {
      stillIn++;
      // still waiting or walking when the clock ran out is "not finished"; everything else had no way out
      if (timedOut && (status[i] === MOVING || status[i] === PENDING)) notFinished++;
    }
  }
  const conservationOk = outCount === evacuated && deadCount === casualties && loadSum === evacuated && outCount + deadCount + stillIn === N;
  const sortedT = Float64Array.from(evacuationTimes).sort();
  const t95People = sortedT.length > 0 ? sortedT[Math.min(sortedT.length - 1, Math.floor(0.95 * (sortedT.length - 1) + 0.5))]! : NaN;
  return {
    evacuationTimes,
    casualties,
    remaining: stillIn,
    trapped: stillIn - notFinished,
    notFinished,
    conservationOk,
    exitLoads,
    densityAccum: peak,
    peakDensity,
    peakDensityCell: { row: (peakCell / cols) | 0, col: peakCell % cols },
    lastCompletion,
    critSeconds: crit,
    casualtyCells,
    clusterTimeSum,
    clusterTimeCount,
    clusterExitCounts,
    queueWaitSum,
    queueCount,
    queueMax,
    wallViolations,
    exitFirstT,
    exitLastT,
    t95People,
    trace,
  };
}
