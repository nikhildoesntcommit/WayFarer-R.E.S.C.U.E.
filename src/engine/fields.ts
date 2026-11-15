import type { Grid } from './grid';

/** Value of an exit's field at a cell, falling back to the best 4-neighbour when the cell itself is blocked. */
export function fieldAt(T: Float32Array, grid: Grid, idx: number): number {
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
