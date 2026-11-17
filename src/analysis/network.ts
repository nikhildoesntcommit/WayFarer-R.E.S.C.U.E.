/**
 * The capacity network (ANL-03). Rooms are nodes, openings are links that pass so many people per second. The shortest
 * time in which the doors alone could let everybody out (ignoring walking and reaction) is found by asking, for a time
 * T, whether every room's people can be routed to the outside when each opening may carry capacity x T people: a
 * maximum-flow problem. The openings that are full at that shortest time (a minimum cut) are the ones that truly limit
 * the building, and they are often not the final exits.
 */
import type { SpaceGraph } from './spaces';

interface Edge { to: number; cap: number; flow: number; rev: number; door: number }

class FlowNet {
  adj: Edge[][];
  constructor(n: number) { this.adj = Array.from({ length: n }, () => []); }
  add(u: number, v: number, cap: number, door = -1): void {
    this.adj[u]!.push({ to: v, cap, flow: 0, rev: this.adj[v]!.length, door });
    this.adj[v]!.push({ to: u, cap: 0, flow: 0, rev: this.adj[u]!.length - 1, door: -1 });
  }
  /** Edmonds-Karp. The networks here have tens of nodes. */
  maxFlow(s: number, t: number): number {
    let total = 0;
    const n = this.adj.length;
    for (;;) {
      const prevNode = new Int32Array(n).fill(-1);
      const prevEdge = new Int32Array(n).fill(-1);
      const q = [s];
      prevNode[s] = s;
      for (let h = 0; h < q.length && prevNode[t] === -1; h++) {
        const u = q[h]!;
        this.adj[u]!.forEach((e, k) => {
          if (prevNode[e.to] === -1 && e.cap - e.flow > 1e-9) { prevNode[e.to] = u; prevEdge[e.to] = k; q.push(e.to); }
        });
      }
      if (prevNode[t] === -1) break;
      let push = Infinity;
      for (let v = t; v !== s; v = prevNode[v]!) { const e = this.adj[prevNode[v]!]![prevEdge[v]!]!; push = Math.min(push, e.cap - e.flow); }
      for (let v = t; v !== s; v = prevNode[v]!) {
        const e = this.adj[prevNode[v]!]![prevEdge[v]!]!;
        e.flow += push;
        this.adj[v]![e.rev]!.flow -= push;
      }
      total += push;
    }
    return total;
  }
  /** Nodes still reachable from s in the residual network (after maxFlow). */
  reachable(s: number): Uint8Array {
    const seen = new Uint8Array(this.adj.length);
    const q = [s];
    seen[s] = 1;
    for (let h = 0; h < q.length; h++) for (const e of this.adj[q[h]!]!) if (!seen[e.to] && e.cap - e.flow > 1e-9) { seen[e.to] = 1; q.push(e.to); }
    return seen;
  }
}

export interface CapacityAnalysis {
  /** people in the building */
  people: number;
  /**
   * Shortest time (s) in which the openings could pass everybody who has a way out, with no walking or reaction time.
   * People with no way out are not in it: they are counted in `cutOff`. Infinity only when nobody can get out.
   */
  drainTimeS: number;
  /** The openings that are full at that time: widening any one of them is what would shorten it. */
  limiting: { doorId: string; capacity: number; isExit: boolean }[];
  /** People who have to pass the limiting openings (those in the rooms behind them). */
  peopleBehind: number;
  /** Peak rate (persons/s) at which the building as a whole can discharge. */
  peakDischarge: number;
  /** People in rooms from which no opening leads out. */
  cutOff: number;
}

function build(graph: SpaceGraph, T: number, closed: ReadonlySet<string>, supply: boolean): { net: FlowNet; S: number; K: number } {
  const n = graph.spaces.length;
  const S = n;
  const K = n + 1;
  const net = new FlowNet(n + 2);
  graph.spaces.forEach((sp, i) => { if (sp.people > 0) net.add(S, i, supply ? sp.people : 1e12); });
  graph.openings.forEach((o, k) => {
    if (closed.has(o.doorId) || o.capacity <= 0) return;
    const cap = o.capacity * T;
    if (o.b < 0) net.add(o.a, K, cap, k);
    else { net.add(o.a, o.b, cap, k); net.add(o.b, o.a, cap, k); }
  });
  return { net, S, K };
}

export function analyseCapacity(graph: SpaceGraph, closed: ReadonlySet<string> = new Set()): CapacityAnalysis {
  const people = graph.spaces.reduce((s, sp) => s + sp.people, 0);
  const peak = build(graph, 1, closed, false);
  const peakDischarge = peak.net.maxFlow(peak.S, peak.K);
  // who can get out at all, given unlimited time?
  const far = build(graph, 1e9, closed, true);
  const reachablePeople = far.net.maxFlow(far.S, far.K);
  const cutOff = Math.max(0, people - reachablePeople);
  if (people <= 0) return { people: 0, drainTimeS: 0, limiting: [], peopleBehind: 0, peakDischarge, cutOff: 0 };
  if (reachablePeople <= 1e-9) return { people, drainTimeS: Infinity, limiting: [], peopleBehind: 0, peakDischarge, cutOff };
  const feasible = (T: number): boolean => { const b = build(graph, T, closed, true); return b.net.maxFlow(b.S, b.K) >= reachablePeople - 1e-6; };
  let hi = 1;
  while (!feasible(hi)) hi *= 2;
  let lo = 0;
  for (let k = 0; k < 50 && hi - lo > 1e-4; k++) {
    const mid = (lo + hi) / 2;
    if (feasible(mid)) hi = mid; else lo = mid;
  }
  // just short of the shortest time: the openings crossing the cut are the ones that are full
  const b = build(graph, Math.max(lo, hi * (1 - 1e-3)), closed, true);
  b.net.maxFlow(b.S, b.K);
  const seen = b.net.reachable(b.S);
  const limiting = new Map<string, { doorId: string; capacity: number; isExit: boolean }>();
  for (let u = 0; u < graph.spaces.length; u++) {
    if (!seen[u]) continue;
    for (const e of b.net.adj[u]!) {
      if (e.door < 0 || seen[e.to]) continue;
      const o = graph.openings[e.door]!;
      limiting.set(o.doorId, { doorId: o.doorId, capacity: o.capacity, isExit: o.isExit });
    }
  }
  let behind = 0;
  graph.spaces.forEach((sp, i) => { if (seen[i]) behind += sp.people; });
  return { people, drainTimeS: hi, limiting: [...limiting.values()], peopleBehind: behind, peakDischarge, cutOff };
}
