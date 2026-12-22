/**
 * Where the time goes (ANL-02). The simulation records, for every floor cell, the person-seconds lost there to other
 * people and to waiting at doors. A queue shows up as a patch of such cells; the thing that causes it is where the patch
 * is most intense, the last steps everybody in the queue has to shuffle through. That place is the bottleneck, whether it is a
 * door, a narrow passage between two walls or the point where two streams merge. This replaces "the densest cell".
 */
import type { Grid } from '../engine/grid';
import { spacesOf } from '../engine/spaces';
import type { WorldPoint } from '../types';
import type { SpaceGraph } from './spaces';

export interface Bottleneck {
  /** where the queue's head is */
  at: WorldPoint;
  /** the door there, if the head is at a door */
  doorId?: string;
  /** the space the queue stands in (index into the space graph), -1 if unknown */
  space: number;
  /** person-seconds lost in this queue, mean per trial */
  personSecondsLost: number;
  /** share of all the time lost in the building */
  share: number;
  /** floor the queue covers, m² */
  queueAreaM2: number;
  /** cells of the patch (flat indices), for drawing and for counting who stood in it */
  cells: number[];
}

export interface BottleneckOptions {
  /** patches are grown over the cells that together hold this share of all lost time */
  coverage?: number;
  /** a head within this distance of a door's line is "at" that door (m) */
  doorReachM?: number;
  /** patches with less than this share of all lost time are not reported */
  minShare?: number;
}

function pointSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const ex = bx - ax;
  const ey = by - ay;
  const l2 = ex * ex + ey * ey;
  let t = l2 > 0 ? ((px - ax) * ex + (py - ay) * ey) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = px - (ax + t * ex);
  const dy = py - (ay + t * ey);
  return Math.sqrt(dx * dx + dy * dy);
}

export function findBottlenecks(
  maps: { delayS: Float32Array; delayTau: Float32Array },
  grid: Grid,
  graph: SpaceGraph | null,
  opts: BottleneckOptions = {},
): Bottleneck[] {
  const { rows, cols, links } = grid;
  const m = grid.metresPerCell;
  const n = rows * cols;
  const delay = maps.delayS;
  let total = 0;
  for (let i = 0; i < n; i++) total += delay[i]!;
  if (!(total > 0)) return [];
  // the cells that, taken from the worst down, hold `coverage` of all lost time
  const order: number[] = [];
  for (let i = 0; i < n; i++) if (delay[i]! > 0) order.push(i);
  order.sort((a, b) => delay[b]! - delay[a]! || a - b);
  const want = (opts.coverage ?? 0.9) * total;
  const hot = new Uint8Array(n);
  let acc = 0;
  for (const i of order) {
    if (acc >= want) break;
    hot[i] = 1;
    acc += delay[i]!;
  }
  // patches: hot cells joined through open links (a queue does not continue through a wall)
  const patchOf = new Int32Array(n).fill(-1);
  const patches: number[][] = [];
  for (const s of order) {
    if (!hot[s] || patchOf[s] !== -1) continue;
    const id = patches.length;
    const cells = [s];
    patchOf[s] = id;
    for (let h = 0; h < cells.length; h++) {
      const i = cells[h]!;
      const r = (i / cols) | 0;
      const c = i - r * cols;
      const step = (j: number, open: boolean): void => { if (open && hot[j] && patchOf[j] === -1) { patchOf[j] = id; cells.push(j); } };
      if (c < cols - 1) step(i + 1, !(links[i]! & 1));
      if (c > 0) step(i - 1, !(links[i - 1]! & 1));
      if (r < rows - 1) step(i + cols, !(links[i]! & 2));
      if (r > 0) step(i - cols, !(links[i - cols]! & 2));
    }
    patches.push(cells);
  }
  const reach = opts.doorReachM ?? 1.5;
  const merged = new Map<string, Bottleneck>();
  patches.forEach((cells, id) => {
    // The head of the queue is where the most time is lost per square metre: the last few steps before the thing that
    // holds people up, which everybody in the queue has to shuffle through. (The cell with the shortest walk left is
    // not it: people are still a little slow for some way after they are through, and that tail belongs to the patch.)
    let lost = 0;
    let head = cells[0]!; // cells are in order of falling delay, so this is the worst one
    for (const i of cells) { lost += delay[i]!; if (delay[i]! > delay[head]!) head = i; }
    let wx = 0;
    let wy = 0;
    let ww = 0;
    for (const i of cells) {
      if (delay[i]! < 0.5 * delay[head]!) continue;
      ww += delay[i]!;
      wx += delay[i]! * ((i % cols) + 0.5);
      wy += delay[i]! * (((i / cols) | 0) + 0.5);
    }
    const at = { x: grid.originX + (wx / ww) * m, y: grid.originY + (wy / ww) * m };
    let doorId: string | undefined;
    let best = reach;
    for (const d of grid.doorLines) {
      const dd = pointSegment(at.x, at.y, d.ax, d.ay, d.bx, d.by);
      if (dd < best) { best = dd; doorId = d.id; }
    }
    const key = doorId ?? `patch-${id}`;
    const prev = merged.get(key);
    if (prev) {
      // two patches with their heads at the same door (either side of a pillar, say) are one queue
      const keepHead = delay[head]! > delay[prev.cells[0]!]!;
      prev.personSecondsLost += lost;
      prev.cells = keepHead ? [head, ...prev.cells, ...cells.filter((c) => c !== head)] : [...prev.cells, ...cells];
      if (keepHead) prev.at = at;
    } else {
      merged.set(key, { at, doorId, space: graph ? graph.spaceOf[head]! : -1, personSecondsLost: lost, share: 0, queueAreaM2: 0, cells: [head, ...cells.filter((c) => c !== head)] });
    }
  });
  const out = [...merged.values()];
  for (const b of out) { b.share = b.personSecondsLost / total; b.queueAreaM2 = b.cells.length * m * m; }
  out.sort((a, b) => b.personSecondsLost - a.personSecondsLost);
  return out.filter((b) => b.share >= (opts.minShare ?? 0.03));
}

/**
 * How many people stood in a queue for at least `minS` seconds, counted on the recorded frames of one trial.
 * (Frames: time, positions x0,y0,x1,y1,..., status per person with 3 = out and 4 = casualty.)
 */
export function peopleInQueue(b: Bottleneck, grid: Grid, frames: { t: number; pos: Float32Array; status: Uint8Array }[], minS = 5): number {
  if (frames.length < 2) return 0;
  const inPatch = new Uint8Array(grid.rows * grid.cols);
  // At a door only the side the queue stands on counts: the slow stretch goes on through the doorway, and people of other
  // rooms walk through it on the far side (found 22 December 2026: 59 people "in the queue" of a class of 31).
  const { spaceOf } = spacesOf(grid);
  const side = b.doorId ? spaceOf[b.cells[0]!]! : -1;
  for (const c of b.cells) if (side < 0 || spaceOf[c] === side) inPatch[c] = 1;
  const N = frames[0]!.status.length;
  const seconds = new Float32Array(N);
  for (let k = 1; k < frames.length; k++) {
    const f = frames[k]!;
    const dt = f.t - frames[k - 1]!.t;
    for (let i = 0; i < N; i++) {
      if (f.status[i] === 3 || f.status[i] === 4) continue;
      const col = Math.floor((f.pos[2 * i]! - grid.originX) / grid.metresPerCell);
      const row = Math.floor((f.pos[2 * i + 1]! - grid.originY) / grid.metresPerCell);
      if (col < 0 || row < 0 || col >= grid.cols || row >= grid.rows) continue;
      if (inPatch[row * grid.cols + col]) seconds[i] = seconds[i]! + dt;
    }
  }
  let count = 0;
  for (let i = 0; i < N; i++) if (seconds[i]! >= minS) count++;
  return count;
}
