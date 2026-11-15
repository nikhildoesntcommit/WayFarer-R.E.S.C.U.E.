/**
 * Do two line segments meet? One place for the three questions the code asks (QA-09: these were three separate copies).
 * All are exact for the orientation test; they differ only in what counts as meeting.
 */
const orient = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
const within = (px: number, py: number, qx: number, qy: number, rx: number, ry: number, eps: number): boolean =>
  Math.min(px, qx) - eps <= rx && rx <= Math.max(px, qx) + eps && Math.min(py, qy) - eps <= ry && ry <= Math.max(py, qy) + eps;

/** AB and CD cross at a single interior point of both. Touching at an end, or lying along each other, does not count. */
export function segmentsCrossProperly(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const d1 = orient(cx, cy, dx, dy, ax, ay);
  const d2 = orient(cx, cy, dx, dy, bx, by);
  const d3 = orient(ax, ay, bx, by, cx, cy);
  const d4 = orient(ax, ay, bx, by, dx, dy);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/**
 * AB and CD share at least one point: crossing, touching at an end, or overlapping. `eps` is the slack allowed for a
 * point to count as lying on the other segment (0 = exact, which is what stops a person crossing a wall).
 */
export function segmentsMeet(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number, eps = 0): boolean {
  const d1 = orient(cx, cy, dx, dy, ax, ay);
  const d2 = orient(cx, cy, dx, dy, bx, by);
  const d3 = orient(ax, ay, bx, by, cx, cy);
  const d4 = orient(ax, ay, bx, by, dx, dy);
  if (((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))) return true;
  const slack = eps === 0 ? 1e-12 : eps;
  if (Math.abs(d1) <= eps && within(cx, cy, dx, dy, ax, ay, slack)) return true;
  if (Math.abs(d2) <= eps && within(cx, cy, dx, dy, bx, by, slack)) return true;
  if (Math.abs(d3) <= eps && within(ax, ay, bx, by, cx, cy, slack)) return true;
  if (Math.abs(d4) <= eps && within(ax, ay, bx, by, dx, dy, slack)) return true;
  return false;
}
