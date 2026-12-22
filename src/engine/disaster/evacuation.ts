import { MAP, MONTE_CARLO } from '../../constants';
import type { SimulationResult } from '../../types';
import { bootstrapPercentileCI, mean, percentileSorted, stdDev } from '../../utils/stats';
import { deriveSeed, SeededRandom } from '../../utils/seeds';
import { MinHeap } from '../fmm';
import type { ProgressInfo } from '../pipeline';
import { hav } from './geo';
import { departMedianS, departSpread } from './orders';
import type { MapSimInput } from './roadGraph';

const E = MAP.evac;
const R = MAP.roads;

/** Inverse standard normal CDF (Acklam), for quantile cohorts. */
export function normInv(p: number): number {
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  if (p > 1 - lo) return -normInv(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) / (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1);
}

interface Csr {
  start: Int32Array;
  edges: Int32Array;
}

function csr(nodes: number, from: number[], to: number[]): Csr {
  const deg = new Int32Array(nodes + 1);
  for (let e = 0; e < from.length; e++) {
    deg[from[e]! + 1]!++;
    deg[to[e]! + 1]!++;
  }
  for (let i = 0; i < nodes; i++) deg[i + 1]! += deg[i]!;
  const fill = deg.slice(0, nodes);
  const edges = new Int32Array(deg[nodes]!);
  for (let e = 0; e < from.length; e++) {
    edges[fill[from[e]!]!++] = e;
    edges[fill[to[e]!]!++] = e;
  }
  return { start: deg, edges };
}

interface Tree {
  nextEdge: Int32Array; // edge towards the nearest shelter, -1 at shelters / unreachable
  root: Int32Array; // shelter index, -1 if unreachable
  hops: Int32Array;
}

/** Multi-source Dijkstra from every shelter over the edges that are usable, by travel time. */
function routeTree(input: MapSimInput, adj: Csr, travelS: Float64Array, usable: (e: number) => boolean): Tree {
  const N = input.nodeLat.length;
  const dist = new Float64Array(N).fill(Infinity);
  const nextEdge = new Int32Array(N).fill(-1);
  const root = new Int32Array(N).fill(-1);
  const hops = new Int32Array(N).fill(0);
  const heap = new MinHeap();
  input.shelters.forEach((s, i) => {
    dist[s.node] = 0;
    root[s.node] = i;
    heap.push(0, s.node);
  });
  while (heap.size > 0) {
    const { key, val: u } = heap.pop();
    if (key > dist[u]!) continue;
    for (let k = adj.start[u]!; k < adj.start[u + 1]!; k++) {
      const e = adj.edges[k]!;
      if (!usable(e)) continue;
      const v = input.edgeFrom[e] === u ? input.edgeTo[e]! : input.edgeFrom[e]!;
      const nd = key + travelS[e]!;
      if (nd < dist[v]!) {
        dist[v] = nd;
        nextEdge[v] = e;
        root[v] = root[u]!;
        hops[v] = hops[u]! + 1;
        heap.push(nd, v);
      }
    }
  }
  return { nextEdge, root, hops };
}


/** Single-source Dijkstra from one shelter: travel time to it from every node and the edge each node takes towards it. */
function treeFrom(input: Pick<MapSimInput, 'nodeLat' | 'edgeFrom' | 'edgeTo'>, adj: Csr, travelS: Float64Array, usable: (e: number) => boolean, src: number): { dist: Float64Array; nextEdge: Int32Array } {
  const N = input.nodeLat.length;
  const dist = new Float64Array(N).fill(Infinity);
  const nextEdge = new Int32Array(N).fill(-1);
  const heap = new MinHeap();
  dist[src] = 0;
  heap.push(0, src);
  while (heap.size > 0) {
    const { key, val: u } = heap.pop();
    if (key > dist[u]!) continue;
    for (let k = adj.start[u]!; k < adj.start[u + 1]!; k++) {
      const e = adj.edges[k]!;
      if (!usable(e)) continue;
      const v = input.edgeFrom[e] === u ? input.edgeTo[e]! : input.edgeFrom[e]!;
      const nd = key + travelS[e]!;
      if (nd < dist[v]!) {
        dist[v] = nd;
        nextEdge[v] = e;
        heap.push(nd, v);
      }
    }
  }
  return { dist, nextEdge };
}

interface Assignment { node: number; shelter: number; people: number; /** s of driving to it */ travelS: number; /** true: every shelter in reach was full; these people travel to the nearest one but are not given a bed */ overflow?: boolean }
interface Plan {
  assignments: Assignment[];
  /** per shelter: the edge each node takes towards it (null if no one is assigned to it) */
  towards: (Int32Array | null)[];
  overflow: number;
  /** of the overflow, people with no road to any shelter at all */
  noRoad: number;
}

/**
 * Capacity-constrained assignment of evacuees to shelters (a greedy solution of the transportation problem): all
 * (node, shelter) pairs are served in order of increasing travel time; a shelter that fills up drops out and its would-be
 * evacuees move on to their next nearest one. Optimal whenever capacity does not bind, and never worse than "everyone
 * to the nearest shelter" for the shelters. People left over when every reachable shelter is full still go to their
 * nearest one (overflow): the report shows that shelter over capacity rather than hiding the people.
 */
function planAssignments(input: Pick<MapSimInput, 'shelters' | 'people' | 'nodeLat' | 'edgeFrom' | 'edgeTo'>, adj: Csr, travelS: Float64Array, reachable: number[], usable: (e: number) => boolean): Plan {
  const S = input.shelters.length;
  const dist: Float64Array[] = [];
  const nextEdge: Int32Array[] = [];
  for (let s = 0; s < S; s++) {
    const t = treeFrom(input, adj, travelS, usable, input.shelters[s]!.node);
    dist.push(t.dist);
    nextEdge.push(t.nextEdge);
  }
  const cap = input.shelters.map((sh) => Math.floor(sh.capacity));
  const order = new Map<number, Int32Array>();
  const ptr = new Map<number, number>();
  const rem = new Map<number, number>();
  const unplaced: number[] = [];
  const heap = new MinHeap();
  for (const n of reachable) {
    const idx = Array.from({ length: S }, (_, i) => i).filter((i) => dist[i]![n]! < Infinity).sort((a, b) => dist[a]![n]! - dist[b]![n]!);
    order.set(n, Int32Array.from(idx));
    ptr.set(n, 0);
    rem.set(n, input.people[n]!);
    if (idx.length > 0) heap.push(dist[idx[0]!]![n]!, n);
    else unplaced.push(n);
  }
  const got = new Map<string, number>();
  const gotOver = new Map<string, number>();
  while (heap.size > 0) {
    const { val: n } = heap.pop();
    const o = order.get(n)!;
    let p = ptr.get(n)!;
    while (p < o.length && cap[o[p]!]! <= 0) p++;
    if (p >= o.length) { unplaced.push(n); continue; }
    ptr.set(n, p);
    const s = o[p]!;
    const take = Math.min(rem.get(n)!, cap[s]!);
    cap[s]! -= take;
    rem.set(n, rem.get(n)! - take);
    got.set(`${n}:${s}`, (got.get(`${n}:${s}`) ?? 0) + take);
    if (rem.get(n)! > 0) {
      // this shelter is now full: the remainder looks at the next candidate
      ptr.set(n, p + 1);
      let q = p + 1;
      while (q < o.length && cap[o[q]!]! <= 0) q++;
      if (q < o.length) { ptr.set(n, q); heap.push(dist[o[q]!]![n]!, n); } else unplaced.push(n);
    }
  }
  let overflow = 0;
  let noRoad = 0;
  for (const n of unplaced) {
    const left = rem.get(n)!;
    if (left <= 0) continue;
    overflow += left; // every shelter in reach is full, or there is none
    const s = order.get(n)![0] ?? -1;
    if (s < 0) noRoad += left;
    if (s >= 0) gotOver.set(`${n}:${s}`, (gotOver.get(`${n}:${s}`) ?? 0) + left);
  }
  const assignments: Assignment[] = [];
  const used = new Set<number>();
  for (const [key, people] of got) {
    if (people <= 0) continue;
    const [n, s] = key.split(':').map(Number) as [number, number];
    assignments.push({ node: n, shelter: s, people, travelS: dist[s]![n]! });
    used.add(s);
  }
  for (const [key, people] of gotOver) {
    if (people <= 0) continue;
    const [n, s] = key.split(':').map(Number) as [number, number];
    assignments.push({ node: n, shelter: s, people, travelS: dist[s]![n]!, overflow: true });
    used.add(s);
  }
  assignments.sort((a, b) => a.node - b.node || dist[a.shelter]![a.node]! - dist[b.shelter]![b.node]!);
  const towards = nextEdge.map((t, s) => (used.has(s) ? t : null));
  return { assignments, towards, overflow, noRoad };
}

/**
 * Name a stretch of road by the towns it lies between: the one nearest its middle, and the nearest one on the far side.
 * (Until 20 December 2026 only the first was named, and six different roads all read "the road near Cuttack".)
 */
function edgeLabel(input: MapSimInput, e: number): string {
  const a = input.edgeFrom[e]!;
  const b = input.edgeTo[e]!;
  const lat = (input.nodeLat[a]! + input.nodeLat[b]!) / 2;
  const lon = (input.nodeLon[a]! + input.nodeLon[b]!) / 2;
  const k = Math.cos((lat * Math.PI) / 180);
  const near = input.towns.map((t) => ({ t, d: hav(lat, lon, t.lat, t.lon), x: (t.lon - lon) * k, y: t.lat - lat })).sort((p, q) => p.d - q.d);
  const one = near[0];
  if (!one) return `the road near ${input.regionName}`;
  // along the road itself: the direction from its middle to the end farther from the first town
  const ends = [a, b].map((n) => ({ x: (input.nodeLon[n]! - lon) * k, y: input.nodeLat[n]! - lat, d: hav(input.nodeLat[n]!, input.nodeLon[n]!, one.t.lat, one.t.lon) })).sort((p, q) => q.d - p.d);
  const far = ends[0]!;
  const len = Math.hypot(far.x, far.y) || 1e-9;
  const two = near.slice(1).find((c) => c.t.name !== one.t.name && (c.x * far.x + c.y * far.y) / (len * (Math.hypot(c.x, c.y) || 1e-9)) > 0.6);
  return two && two.d < 250 ? `the road between ${[one.t.name, two.t.name].sort().join(' and ')}` : `the road near ${one.t.name}`;
}

export class MapSimError extends Error {}

/** Share of a node's people whose homes the danger has reached by time t. */
export function reachedBy(h: { t: number[]; share: number[] } | undefined, t: number): number {
  if (!h) return 0;
  let v = 0;
  for (let k = 0; k < h.t.length && h.t[k]! <= t; k++) v = h.share[k]!;
  return v;
}

const CURVE_BIN_S = 300;
const CURVE_POINTS = 2000;

/**
 * Road-network evacuation: columns of people leave each population node after a lognormal delay and follow the fastest
 * route to safe ground. Individuals are not simulated. A column has a head (when its first person passes a point) and a
 * length in time (how long until its last one does). A road passes no more than its capacity, so a column that arrives
 * faster than that is stretched, and columns that want the same road take turns; but its head goes on as soon as the road
 * is free, and does not wait for its tail. (Until 21 December 2026 every column had to finish loading each road before its
 * first person could enter the next, which paid the loading time again on every one of the many stretches of a route.)
 * If a road closes while a column is on it, those who are through are through and the rest are overtaken.
 */
export function runMapMonteCarlo(
  input: MapSimInput,
  runs: number,
  masterSeed: number,
  onProgress?: (p: ProgressInfo) => void,
): SimulationResult {
  const N = input.nodeLat.length;
  const M = input.edgeFrom.length;
  if (input.shelters.length === 0 && input.refuges.length === 0) throw new MapSimError('No shelter outside the hazard is reachable from this area of the map.');
  // People first get out of danger (reach a refuge just outside the footprint), which is what decides who is caught.
  // Where they then sleep is planned separately and capacity-aware (see the shelter plan at the end).
  const dests = input.refuges.length > 0
    ? input.refuges.map((node, i) => ({ id: `refuge-${i}`, name: 'Safe ground', node, capacity: Infinity }))
    : input.shelters;
  const formal = input;
  input = { ...input, shelters: dests };
  const adj = csr(N, input.edgeFrom, input.edgeTo);
  const travelS = new Float64Array(M);
  for (let e = 0; e < M; e++) travelS[e] = (input.edgeLenKm[e]! / R.roadSpeedKmh) * 3600;
  const capPerS = (R.roadCapacityPerHour / 3600) * (input.roadFactor ?? 1);
  const intakePerS = input.shelters.map((sh) => (Number.isFinite(sh.capacity) ? Math.max(R.shelterIntakeMinPerHour, R.shelterIntakeCapacityFractionPerHour * sh.capacity) / 3600 : Infinity));

  // baseline connectivity (no random blocking): who can ever get out?
  const base = routeTree(input, adj, travelS, (e) => input.edgeBlockTimeS[e]! !== 0);
  const reachable: number[] = [];
  let totalPeople = 0;
  let hopSum = 0;
  for (let n = 0; n < N; n++) {
    if (input.people[n]! <= 0) continue;
    if (base.root[n]! >= 0) {
      reachable.push(n);
      totalPeople += input.people[n]!;
      hopSum += base.hops[n]!;
    }
  }
  if (totalPeople === 0 && !input.local?.some((p) => p > 0)) throw new MapSimError('Nobody in the affected area has a road route to a shelter.');
  // whoever is not in the simulation had no road out; taken as the difference, so that the two always add up to everybody
  const leaving = Math.max(totalPeople + (input.local ?? []).reduce((a, p) => a + p, 0), Math.round(input.evacPopulation));
  const local = input.local ?? [];
  const localNodes = local.flatMap((p, n) => (p > 0 ? [n] : []));
  const localPeople = localNodes.reduce((a, n) => a + local[n]!, 0);
  const unreachablePop = Math.max(0, leaving - totalPeople - localPeople);
  totalPeople += localPeople;
  const departMedian = departMedianS(input.warningS) * (input.departFactor ?? 1);
  const spread = departSpread(input.warningS);
  const cohorts = Math.max(1, Math.min(E.maxCohortsPerNode, Math.floor(E.eventBudgetPerTrial / Math.max(1, hopSum))));
  // the plan: who goes to which shelter (capacity-aware), on the roads that are open at the start
  const plan = planAssignments(input, adj, travelS, reachable, (e) => input.edgeBlockTimeS[e]! !== 0);
  const byNode = new Map<number, Assignment[]>();
  for (const a of plan.assignments) {
    const l = byNode.get(a.node);
    if (l) l.push(a);
    else byNode.set(a.node, [a]);
  }

  const S = input.shelters.length;
  const exitTimes: number[] = [];
  const arrivedIn = new Float64Array(Math.ceil(E.maxTimeS / CURVE_BIN_S) + 2); // people reaching safety in each five minutes, over all trials
  const t90s: number[] = [];
  let evacuated = 0;
  let casualties = 0;
  let remaining = 0;
  let cutOff = 0;
  let localOut = 0;
  let conservation = true;
  const shelterLoad = new Float64Array(S);
  const edgeFlow = new Float64Array(M);
  const edgeEverUsed = new Uint8Array(M);
  const progressEvery = MONTE_CARLO.progressEvery;
  const sortedSoFar: number[] = [];

  const blocked0 = new Uint8Array(M);
  const blockT = new Float64Array(M);
  const free = new Float64Array(2 * M);
  const shelterFree = new Float64Array(S);

  for (let run = 0; run < runs; run++) {
    const rng = new SeededRandom(deriveSeed(masterSeed, run));
    const trialFactor = Math.exp(E.trialJitterSigma * rng.normal());
    for (let e = 0; e < M; e++) {
      const bp = input.edgeBlockProb[e]!;
      const bt = input.edgeBlockTimeS[e]!;
      blocked0[e] = bp > 0 && rng.next() < bp ? 1 : bt === 0 ? 1 : 0;
      blockT[e] = blocked0[e] ? 0 : bt < 0 ? Infinity : bt;
    }
    const tree = routeTree(input, adj, travelS, (e) => !blocked0[e]);
    free.fill(0);
    shelterFree.fill(0);

    // cohorts: each departs after its own delay and is bound for the shelter the plan gave it
    const cNode: number[] = [];
    const cSize: number[] = [];
    const cShelter: number[] = [];
    const cLen: number[] = []; // s from the column's first person to its last
    const cFallback: number[] = [];
    const heap = new MinHeap();
    let caught = 0;
    let stuck = 0;
    let out = 0;
    let lastFinish = 0;
    const arrivals: { t0: number; t: number; m: number }[] = [];
    /** `m` people reach safety evenly between two moments */
    const arrive = (from: number, to: number, m: number): void => {
      out += m;
      const b0 = Math.floor(from / CURVE_BIN_S), b1 = Math.floor(to / CURVE_BIN_S);
      for (let b = b0; b <= b1; b++) arrivedIn[b]! += m / (b1 - b0 + 1);
      arrivals.push({ t0: from, t: to, m });
      if (to > lastFinish) lastFinish = to;
    };
    // those whose own town still stands: from home to a sound building there
    for (const n of localNodes) {
      const jitter = E.nodeJitterSigma * rng.normal();
      const P = local[n]!;
      const k = Math.min(E.maxCohortsPerNode, P);
      const at = (z: number): number => departMedian * trialFactor * Math.exp(spread * z + jitter);
      for (let q = 0; q < k; q++) {
        const size = Math.floor(P / k) + (q < P % k ? 1 : 0);
        const lost = Math.round(size * reachedBy(input.homeBlock[n], at(normInv((q + 0.5) / k))));
        caught += lost;
        const from = at(normInv((q + 0.05) / k)) + E.localMoveS, to = at(normInv((q + 0.95) / k)) + E.localMoveS;
        if (size > lost) { if (from <= E.maxTimeS) { arrive(from, Math.min(to, E.maxTimeS), size - lost); localOut += size - lost; } else stuck += size - lost; }
      }
    }
    for (const n of reachable) {
      const P = input.people[n]!;
      const k = Math.min(cohorts, P);
      const jitter = E.nodeJitterSigma * rng.normal();
      const home = input.homeBlock[n];
      const slots = byNode.get(n) ?? [];
      let ai = 0;
      let aLeft = slots[0]?.people ?? 0;
      for (let q = 0; q < k; q++) {
        const size = Math.floor(P / k) + (q < P % k ? 1 : 0);
        if (size === 0) continue;
        const z = normInv((q + 0.5) / k);
        // the k-th part of the node's people leaves between two quantiles of the departure curve
        const at = (z1: number): number => departMedian * trialFactor * Math.exp(spread * z1 + jitter);
        const depart = at(z);
        const first = k > 1 ? at(normInv((q + 0.05) / k)) : depart;
        const length = k > 1 ? at(normInv((q + 0.95) / k)) - first : 0;
        const late = reachedBy(home, depart); // the share whose homes the danger reaches before they set off
        let left = size;
        while (left > 0 && ai < slots.length) {
          const take = Math.min(left, aLeft);
          left -= take;
          aLeft -= take;
          const lost = Math.round(take * late);
          caught += lost;
          if (take > lost) {
            const c = cNode.length;
            cNode.push(n);
            cSize.push(take - lost);
            cLen.push(length);
            cShelter.push(slots[ai]!.shelter);
            cFallback.push(0);
            heap.push(first + input.accessS[n]!, c);
          }
          if (aLeft === 0) { ai++; aLeft = slots[ai]?.people ?? 0; }
        }
        if (left > 0) stuck += left; // rounding guard: never happens when the plan covers everyone
      }
    }

    while (heap.size > 0) {
      const { key: t, val: c } = heap.pop();
      const n = cNode[c]!;
      const m = cSize[c]!;
      if (t > E.maxTimeS) {
        stuck += m;
        continue;
      }
      let e = -1;
      let arrivedAt = -1;
      if (cFallback[c] === 0) {
        const sh = cShelter[c]!;
        if (n === input.shelters[sh]!.node) arrivedAt = sh;
        else {
          e = plan.towards[sh]![n]!;
          if (e < 0 || blocked0[e]) cFallback[c] = 1; // the planned route is cut in this trial: take the nearest open way out
        }
      }
      if (cFallback[c] === 1) {
        e = tree.nextEdge[n]!;
        if (e < 0) arrivedAt = tree.root[n]!;
      }
      if (arrivedAt >= 0 || e < 0) {
        const s = arrivedAt;
        if (s < 0) {
          stuck += m; // this trial's blocked roads cut the node off
          cutOff += m;
          continue;
        }
        const start = Math.max(t, shelterFree[s]!);
        shelterFree[s] = start + m / intakePerS[s]!;
        const finish = Math.max(t + cLen[c]!, shelterFree[s]!);
        // whoever is not in by the time cap has not finished
        const inTime = finish <= E.maxTimeS ? m : finish > start ? Math.floor(m * Math.max(0, (E.maxTimeS - start) / (finish - start))) : 0;
        stuck += m - inTime;
        if (inTime === 0) continue;
        const end = Math.min(finish, E.maxTimeS);
        shelterLoad[s]! += inTime;
        arrive(start, end, inTime);
        continue;
      }
      const dir = input.edgeFrom[e] === n ? 0 : 1;
      const slot = 2 * e + dir;
      const start = Math.max(t, free[slot]!);
      free[slot] = start + m / capPerS;
      const tail = Math.max(t + cLen[c]!, free[slot]!); // when the last person of the column enters the road
      // the road closes at blockT: only those who entered early enough to be across by then get through
      const lastEntry = blockT[e]! - travelS[e]!;
      let through = m;
      if (lastEntry < tail) through = lastEntry <= start ? 0 : Math.floor(m * ((lastEntry - start) / (tail - start)));
      caught += m - through;
      if (through === 0) continue;
      edgeFlow[e]! += through;
      edgeEverUsed[e] = 1;
      cSize[c] = through;
      cLen[c] = Math.min(tail, lastEntry) - start;
      cNode[c] = input.edgeFrom[e] === n ? input.edgeTo[e]! : input.edgeFrom[e]!;
      heap.push(start + travelS[e]!, c);
    }

    evacuated += out;
    casualties += caught;
    remaining += stuck;
    if (out + caught + stuck !== totalPeople) conservation = false;
    // people arriving evenly along each column: when are `doneShare` of those who get out, out?
    if (out > 0) {
      let lo = 0;
      let hi = lastFinish;
      for (let k = 0; k < 24; k++) {
        const mid = (lo + hi) / 2;
        let n = 0;
        for (const a of arrivals) n += a.m * (a.t <= mid ? 1 : a.t0 >= mid ? 0 : (mid - a.t0) / (a.t - a.t0));
        if (n < E.doneShare * out) lo = mid; else hi = mid;
      }
      exitTimes.push(hi);
      sortedSoFar.push(hi);
    }
    arrivals.sort((a, b) => a.t - b.t);
    let cum = 0;
    let t90 = Infinity;
    for (const a of arrivals) {
      cum += a.m;
      if (cum >= 0.9 * totalPeople) { t90 = a.t; break; }
    }
    t90s.push(t90);

    if ((run + 1) % progressEvery === 0 || run === runs - 1) {
      const s = Float64Array.from(sortedSoFar).sort();
      onProgress?.({ completed: run + 1, total: runs, p50: percentileSorted(s, 50), p95: percentileSorted(s, 95) });
    }
  }

  if (evacuated + casualties + remaining !== runs * totalPeople) conservation = false;
  const sortedExit = Float64Array.from(exitTimes).sort();
  const ci = bootstrapPercentileCI(sortedExit, masterSeed ^ 0x9e3779b9, MONTE_CARLO.bootstrapIterations);
  // the arrival curve, as evenly spaced quantiles over the people who got there
  const completionSorted = new Float32Array(evacuated > 0 ? CURVE_POINTS : 0);
  {
    const step = evacuated / CURVE_POINTS;
    let b = 0;
    let before = 0;
    for (let q = 0; q < completionSorted.length; q++) {
      const want = (q + 0.5) * step;
      while (b < arrivedIn.length - 1 && before + arrivedIn[b]! < want) before += arrivedIn[b++]!;
      completionSorted[q] = (b + (arrivedIn[b]! > 0 ? (want - before) / arrivedIn[b]! : 0.5)) * CURVE_BIN_S;
    }
  }

  // ---- where everybody sleeps: the people who reach safety, from the place where they reach it, to the nearest shelter
  // with a free place, however far that is. (Until 20 December 2026 the places were handed out from people's homes and
  // only within four hours of driving, so millions were reported without one while most shelters stood empty.)
  const exitLoads: Record<string, number> = {};
  const exitUtilisation: Record<string, number> = {};
  const exitQueueTimes: Record<string, number> = {};
  const shelterLoads: { shelterId: string; name: string; load: number; capacity: number; lat?: number; lon?: number }[] = [];
  const onward = new Float64Array(M); // people on each road between safe ground and a shelter
  let plannedOverflow = 0;
  let noRoadToShelter = 0;
  let farFromShelter = 0;
  let totalCapacity = 0;
  if (formal.shelters.length > 0) {
    const safeAt = new Array<number>(N).fill(0);
    input.shelters.forEach((d, i) => { safeAt[d.node]! += Math.round(shelterLoad[i]! / runs); });
    const arrivedAt = safeAt.flatMap((p, n) => (p > 0 ? [n] : []));
    const loadOf = new Float64Array(formal.shelters.length);
    // on roads the danger never reaches; from a place those do not serve, on any road that is open at the start
    const left = formal.shelters.map((s) => ({ ...s, capacity: Math.floor(s.capacity) }));
    const stay = [(e: number) => input.edgeBlockTimeS[e]! < 0, (e: number) => input.edgeBlockTimeS[e]! !== 0];
    let waiting = arrivedAt;
    stay.forEach((usable, round) => {
      if (waiting.length === 0) return;
      const reach = routeTree({ ...input, shelters: formal.shelters }, adj, travelS, usable);
      const now = round === stay.length - 1 ? waiting : waiting.filter((n) => reach.root[n]! >= 0);
      waiting = waiting.filter((n) => !now.includes(n));
      const sp = planAssignments({ ...formal, shelters: left, people: safeAt }, adj, travelS, now, usable);
      for (const a of sp.assignments) {
        if (a.overflow) continue; // nobody is piled onto a full shelter: they are reported as having no place
        loadOf[a.shelter]! += a.people;
        left[a.shelter]!.capacity -= a.people;
        if (a.travelS > E.farShelterS) farFromShelter += a.people;
        // the drive on from safe ground to the shelter uses the roads as well
        const way = sp.towards[a.shelter]!;
        const goal = left[a.shelter]!.node;
        for (let n = a.node, hop = 0; n !== goal && hop < N; hop++) {
          const e = way[n]!;
          if (e < 0) break;
          onward[e]! += a.people;
          n = input.edgeFrom[e] === n ? input.edgeTo[e]! : input.edgeFrom[e]!;
        }
      }
      plannedOverflow += sp.overflow - sp.noRoad;
      noRoadToShelter += sp.noRoad;
    });
    totalCapacity = formal.shelters.reduce((a, sh) => a + Math.floor(sh.capacity), 0);
    formal.shelters.forEach((s, i) => {
      exitLoads[s.id] = loadOf[i]!;
      exitUtilisation[s.id] = loadOf[i]! / totalPeople;
      exitQueueTimes[s.id] = 0;
      if (loadOf[i]! > 0) shelterLoads.push({ shelterId: s.id, name: s.name, load: loadOf[i]!, capacity: s.capacity, lat: formal.nodeLat[s.node]!, lon: formal.nodeLon[s.node]! });
    });
    // idle shelters nearby so "redirect to ..." has candidates with spare capacity
    const coord = (sh: { node: number }) => ({ lat: formal.nodeLat[sh.node]!, lon: formal.nodeLon[sh.node]! });
    const loaded = formal.shelters.filter((_, i) => loadOf[i]! > 0).map(coord);
    for (const [i, s] of formal.shelters.entries()) {
      if (loadOf[i]! > 0 || shelterLoads.length >= 60) continue;
      const c = coord(s);
      if (loaded.some((l) => hav(c.lat, c.lon, l.lat, l.lon) <= E.alternateRangeKm)) shelterLoads.push({ shelterId: s.id, name: s.name, load: 0, capacity: s.capacity, lat: c.lat, lon: c.lon });
    }
  }

  // the busiest stretches of road, one line for each name: a long road is many stretches, and nearly the same people use them all
  const byLabel = new Map<string, { edgeId: string; share: number; label: string }>();
  for (let e = 0; e < M; e++) {
    const share = (edgeFlow[e]! / runs + onward[e]!) / totalPeople;
    if (share < 0.02) continue;
    const label = edgeLabel(input, e);
    if (share > (byLabel.get(label)?.share ?? 0)) byLabel.set(label, { edgeId: `e${e}`, share, label });
  }
  const edgeFlowShare = [...byLabel.values()].sort((a, b) => b.share - a.share);

  // when does the hazard first reach a road that evacuees use, versus when 90% have escaped (median trial)?
  let tFirst = Infinity;
  for (let e = 0; e < M; e++) {
    const bt = input.edgeBlockTimeS[e]!;
    if (edgeEverUsed[e] && bt > 0 && bt < tFirst) tFirst = bt;
  }
  const finiteT90 = Float64Array.from(t90s.filter(Number.isFinite)).sort();
  const t90Median = finiteT90.length > 0 ? percentileSorted(finiteT90, 50) : Infinity;
  const gap = Number.isFinite(tFirst) && Number.isFinite(t90Median) && tFirst < t90Median ? (t90Median - tFirst) / 60 : undefined;

  return {
    strategy: 'as_marked',
    runs,
    completionTimes: completionSorted,
    exitTimes: Float32Array.from(exitTimes),
    p50: percentileSorted(sortedExit, 50),
    p95: percentileSorted(sortedExit, 95),
    mean: mean(sortedExit),
    stdDev: stdDev(sortedExit),
    ci95P50Lower: ci.p50Lower,
    ci95P50Upper: ci.p50Upper,
    ci95P95Lower: ci.p95Lower,
    ci95P95Upper: ci.p95Upper,
    evacuated,
    casualties,
    remaining,
    unreachable: [],
    exitLoads,
    exitUtilisation,
    exitQueueTimes,
    densityHeatmap: new Float32Array(0),
    heatmapRows: 0,
    heatmapCols: 0,
    conservationPass: conservation,
    totalPeople,
    mapStats: {
      edgeFlowShare: edgeFlowShare.slice(0, 12),
      shelterLoads,
      unreachablePopulation: unreachablePop,
      mustLeave: leaving + input.stayPopulation,
      stayed: input.stayPopulation,
      unfinished: (remaining - cutOff) / runs,
      cutOff: cutOff / runs,
      farFromShelter,
      floodTimingGapMin: gap,
      floodRegion: input.regionName,
      plannedOverflow,
      noRoadToShelter,
      localPeople,
      localSafe: localOut / runs,
      totalShelterCapacity: totalCapacity,
    },
  };
}
