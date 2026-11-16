/**
 * The exact length of the shortest walking path between two points among solid edges, by an independent method (a
 * visibility graph over the corners of every wall and obstacle, then Dijkstra). Used only to check the routing solver:
 * it shares no code with it beyond the segment-intersection test.
 *
 * `clearanceM` is how far the walker's centre stays from every solid edge (a person is not a point: the movement model
 * keeps a body's centre about 0.15 m off a wall face). With a clearance the path bends round a small circle about each
 * corner instead of touching it; the circle is represented by a 16-sided polygon drawn just outside it, which
 * over-states the length of each bend by under 1.5 % of the bend itself (millimetres).
 */
import type { WorldPoint } from '../../types';
import { segmentsMeet } from '../../utils/segments';

const EPS = 1e-3;
const SIDES = 16;

function pointSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const ex = bx - ax;
  const ey = by - ay;
  const l2 = ex * ex + ey * ey;
  let t = l2 > 0 ? ((px - ax) * ex + (py - ay) * ey) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (ax + t * ex), py - (ay + t * ey));
}

export function exactPathLength(edges: Float64Array, a: WorldPoint, b: WorldPoint, clearanceM = 0): number {
  const nE = edges.length / 4;
  const r = clearanceM;
  const visible = (p: WorldPoint, q: WorldPoint): boolean => {
    for (let e = 0; e < nE; e++) {
      const x0 = edges[4 * e]!, y0 = edges[4 * e + 1]!, x1 = edges[4 * e + 2]!, y1 = edges[4 * e + 3]!;
      if (segmentsMeet(p.x, p.y, q.x, q.y, x0, y0, x1, y1, 0)) return false;
      if (r > 0) {
        const d = Math.min(pointSegment(p.x, p.y, x0, y0, x1, y1), pointSegment(q.x, q.y, x0, y0, x1, y1), pointSegment(x0, y0, p.x, p.y, q.x, q.y), pointSegment(x1, y1, p.x, p.y, q.x, q.y));
        if (d < r - 1e-9) return false;
      }
    }
    return true;
  };
  if (visible(a, b)) return Math.hypot(a.x - b.x, a.y - b.y);
  const nodes: WorldPoint[] = [a, b];
  const seen = new Set<string>();
  for (let e = 0; e < nE; e++) for (let k = 0; k < 2; k++) {
    const x = edges[4 * e + 2 * k]!;
    const y = edges[4 * e + 2 * k + 1]!;
    const key = `${Math.round(x * 1e6)},${Math.round(y * 1e6)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (r > 0) {
      const R = (r * (1 + 1e-6)) / Math.cos(Math.PI / SIDES);
      for (let j = 0; j < SIDES; j++) nodes.push({ x: x + R * Math.cos((2 * Math.PI * (j + 0.5)) / SIDES), y: y + R * Math.sin((2 * Math.PI * (j + 0.5)) / SIDES) });
    } else for (const sx of [-EPS, EPS]) for (const sy of [-EPS, EPS]) nodes.push({ x: x + sx, y: y + sy });
  }
  // a node that is itself too close to some other edge can never be on a path
  const usable = nodes.filter((p, i) => i < 2 || r === 0 || !Array.from({ length: nE }, (_, e) => pointSegment(p.x, p.y, edges[4 * e]!, edges[4 * e + 1]!, edges[4 * e + 2]!, edges[4 * e + 3]!)).some((d) => d < r - 1e-9));
  const n = usable.length;
  const dist = new Float64Array(n).fill(Infinity);
  const done = new Uint8Array(n);
  dist[0] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && dist[i]! < Infinity && (u < 0 || dist[i]! < dist[u]!)) u = i;
    if (u < 0 || u === 1) break;
    done[u] = 1;
    const p = usable[u]!;
    for (let v = 0; v < n; v++) {
      if (done[v]) continue;
      const q = usable[v]!;
      const d = dist[u]! + Math.hypot(p.x - q.x, p.y - q.y);
      if (d < dist[v]! && visible(p, q)) dist[v] = d;
    }
  }
  return dist[1]!;
}
