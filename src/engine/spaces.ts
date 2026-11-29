/**
 * The floor divided into spaces: floor that can be walked without passing a door or a wall (ANL-03). Lives in the engine
 * because the engine tallies results by the room a person starts in (RES-06); the analysis builds its graph on it.
 */
import { moveBlocked } from './geometry';
import type { Grid } from './grid';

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

const cache = new WeakMap<Grid, { spaceOf: Int32Array; count: number }>();

/** `labelSpaces`, worked out once per grid. */
export function spacesOf(grid: Grid): { spaceOf: Int32Array; count: number } {
  let s = cache.get(grid);
  if (!s) { s = labelSpaces(grid); cache.set(grid, s); }
  return s;
}
