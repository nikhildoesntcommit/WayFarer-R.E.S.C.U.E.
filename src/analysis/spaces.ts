/**
 * The building as rooms and openings (ANL-03). A "space" is the floor that can be walked without passing a door or a
 * wall; every door joins two spaces, or a space and the outside. This is the graph the capacity analysis, the N-1
 * analysis and the plain-language findings all speak about.
 */
import { DOOR } from '../constants';
import { doorCapacity } from '../engine/doors';
import { moveBlocked } from '../engine/geometry';
import type { Grid } from '../engine/grid';
import type { SimContext } from '../engine/simTypes';
import type { WorldPoint } from '../types';

export interface Space {
  index: number;
  label: string;
  areaM2: number;
  centroid: WorldPoint;
  /** people who start here */
  people: number;
}

export interface Opening {
  doorId: string;
  isExit: boolean;
  widthM: number;
  /** persons per second (the same handbook capacity the simulation holds the door to) */
  capacity: number;
  /** indices of the spaces it joins; `b` is -1 for a final exit (the outside) */
  a: number;
  b: number;
  mid: WorldPoint;
}

export interface SpaceGraph {
  /** per grid cell: the space it belongs to, -1 where there is no floor */
  spaceOf: Int32Array;
  spaces: Space[];
  openings: Opening[];
}

export function labelSpaces(grid: Grid): { spaceOf: Int32Array; count: number } {
  const { rows, cols, walk, links } = grid;
  const m = grid.metresPerCell;
  const n = rows * cols;
  const spaceOf = new Int32Array(n).fill(-1);
  const queue = new Int32Array(n);
  const cx = (i: number): number => grid.originX + ((i % cols) + 0.5) * m;
  const cy = (i: number): number => grid.originY + (((i / cols) | 0) + 0.5) * m;
  const hasDoors = grid.doorLines.length > 0;
  let count = 0;
  for (let s = 0; s < n; s++) {
    if (!walk[s] || spaceOf[s] !== -1) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = s;
    spaceOf[s] = count;
    while (head < tail) {
      const i = queue[head++]!;
      const r = (i / cols) | 0;
      const c = i - r * cols;
      const tryStep = (j: number, open: boolean): void => {
        if (!open || !walk[j] || spaceOf[j] !== -1) return;
        if (hasDoors && moveBlocked(grid.doorIndex, cx(i), cy(i), cx(j), cy(j))) return; // a door line separates two spaces
        spaceOf[j] = count;
        queue[tail++] = j;
      };
      if (c < cols - 1) tryStep(i + 1, !(links[i]! & 1));
      if (c > 0) tryStep(i - 1, !(links[i - 1]! & 1));
      if (r < rows - 1) tryStep(i + cols, !(links[i]! & 2));
      if (r > 0) tryStep(i - cols, !(links[i - cols]! & 2));
    }
    count++;
  }
  return { spaceOf, count };
}

export function buildSpaceGraph(ctx: SimContext): SpaceGraph {
  const grid = ctx.grid;
  const { cols } = grid;
  const m = grid.metresPerCell;
  const { spaceOf, count } = labelSpaces(grid);
  const area = new Float64Array(count);
  const sx = new Float64Array(count);
  const sy = new Float64Array(count);
  for (let i = 0; i < spaceOf.length; i++) {
    const s = spaceOf[i]!;
    if (s < 0) continue;
    area[s] = area[s]! + 1;
    sx[s] = sx[s]! + (i % cols);
    sy[s] = sy[s]! + ((i / cols) | 0);
  }
  // people: each area's head count is shared out over the spaces its cells lie in
  const people = new Float64Array(count);
  const labelVotes: Map<string, number>[] = Array.from({ length: count }, () => new Map());
  for (const cl of ctx.clusters) {
    if (cl.cells.length === 0 || cl.people <= 0) continue;
    const per = cl.people / cl.cells.length;
    for (const c of cl.cells) {
      const s = spaceOf[c]!;
      if (s < 0) continue;
      people[s] = people[s]! + per;
      labelVotes[s]!.set(cl.label, (labelVotes[s]!.get(cl.label) ?? 0) + 1);
    }
  }
  // tiny slivers of floor (a cell or two cut off by a door frame) are not rooms: they are folded into the opening analysis by being skipped as nodes with no people
  const spaces: Space[] = [];
  for (let s = 0; s < count; s++) {
    let label = '';
    let best = 0;
    for (const [l, v] of labelVotes[s]!) if (v > best) { best = v; label = l; }
    spaces.push({
      index: s, label: label || `Space ${s + 1}`, areaM2: area[s]! * m * m, people: people[s]!,
      centroid: { x: grid.originX + (sx[s]! / Math.max(1, area[s]!) + 0.5) * m, y: grid.originY + (sy[s]! / Math.max(1, area[s]!) + 0.5) * m },
    });
  }
  const openings: Opening[] = [];
  for (const line of grid.doorLines) {
    const mid = { x: (line.ax + line.bx) / 2, y: (line.ay + line.by) / 2 };
    // which spaces lie on either side: probe along the normal, a little way off the wall
    const side = (sign: number): number => {
      for (const off of [0.25, 0.4, 0.6, 0.9]) {
        for (const along of [0, -0.25, 0.25]) {
          const ux = (line.bx - line.ax);
          const uy = (line.by - line.ay);
          const px = mid.x + sign * line.nx * off + ux * along * 0.5;
          const py = mid.y + sign * line.ny * off + uy * along * 0.5;
          const col = Math.floor((px - grid.originX) / m);
          const row = Math.floor((py - grid.originY) / m);
          if (col < 0 || row < 0 || col >= cols || row >= grid.rows) continue;
          const s = spaceOf[row * cols + col]!;
          if (s >= 0) return s;
        }
      }
      return -1;
    };
    const inside = side(-1); // an exit's normal points out of the building
    const other = line.isExit ? -1 : side(1);
    let capacity = 0;
    // the capacity the simulation holds this door to (its own basis, ENG-12); a locked-from-the-start door passes nobody
    const k = grid.doorLines.indexOf(line);
    try { capacity = ctx.doorCapacity[k] ?? doorCapacity(line.widthM, DOOR.specificFlowDefault, line.id); } catch { capacity = 0; }
    if (ctx.hazards.epochs[0]!.lockedDoors.has(line.id)) capacity = 0;
    const a = inside >= 0 ? inside : other;
    const b = inside >= 0 ? other : -1;
    if (a < 0) continue;
    openings.push({ doorId: line.id, isExit: line.isExit, widthM: line.widthM, capacity, a, b: line.isExit ? -1 : b, mid });
  }
  return { spaceOf, spaces, openings };
}
