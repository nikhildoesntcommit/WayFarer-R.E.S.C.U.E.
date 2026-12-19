/**
 * RES-17 (A4). The arithmetic of the 3-D view's camera aids, kept apart from the 3-D library so that it is tested in
 * Node. Plan coordinates (x, y; z up).
 */

export interface Flat { x: number; y: number }

/**
 * Dollhouse: which walls to fade so that the rooms can be seen. A wall is faded when it stands on the camera's side of
 * the building, well out from its middle: its offset from the building's centre points the way the camera looks from
 * (more than `cos` along it) and it lies beyond `inner` of the building's half-size from the centre. Walls in the
 * middle of the building and on the far side stay.
 */
export function dollhouseFaded(walls: Flat[], centre: Flat, camera: Flat, halfSize: number, cos = 0.35, inner = 0.3): boolean[] {
  const dx = camera.x - centre.x, dy = camera.y - centre.y;
  const dl = Math.hypot(dx, dy);
  if (dl < 1e-9) return walls.map(() => false); // straight above: nothing is in the way
  const ux = dx / dl, uy = dy / dl;
  return walls.map((w) => {
    const ox = w.x - centre.x, oy = w.y - centre.y;
    const ol = Math.hypot(ox, oy);
    if (ol < inner * halfSize) return false;
    return (ox * ux + oy * uy) / ol > cos;
  });
}

/**
 * How far each level is lifted in the exploded view: `explode` (0 to 1) of an extra storey's gap between
 * neighbouring levels, so that at 1 each floor floats a full storey above the one below.
 */
export function levelLift(levelIndex: number, explode: number, storeyM: number): number {
  return Math.max(0, levelIndex) * Math.max(0, Math.min(1, explode)) * storeyM;
}

/** Which levels are drawn: all, or the chosen one and those below it (as with a floor plan, the floor above is lifted off). */
export function levelShown(levelIndex: number, chosen: number | 'all'): boolean {
  return chosen === 'all' || levelIndex <= chosen;
}

/** A glide from one camera position to another, eased (smoothstep); `still` (reduced motion) jumps. */
export function glide(t: number, durationMs: number, still: boolean): number {
  if (still || durationMs <= 0) return 1;
  const u = Math.max(0, Math.min(1, t / durationMs));
  return u * u * (3 - 2 * u);
}

/**
 * How far back the camera must stand, looking along `dir` (a unit vector from the building's middle to the camera), for
 * every corner of a box of half-sizes `half` to be inside the picture. `aspect` is width over height: on a phone held
 * upright it is the width that limits.
 */
export function fitDistance(half: [number, number, number], dir: [number, number, number], fovYDeg: number, aspect: number, margin = 1.08): number {
  const tanV = Math.tan((fovYDeg * Math.PI) / 360), tanH = tanV * aspect;
  const dot = (a: number[], b: number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  // the picture's own right and up, for a world whose second axis is up
  const rl = Math.hypot(dir[2], dir[0]) || 1;
  const right = rl > 1e-6 && Math.hypot(dir[2], dir[0]) > 1e-6 ? [dir[2] / rl, 0, -dir[0] / rl] : [1, 0, 0];
  const up = [dir[1] * right[2]! - dir[2] * right[1]!, dir[2] * right[0]! - dir[0] * right[2]!, dir[0] * right[1]! - dir[1] * right[0]!];
  let far = 0;
  for (const i of [-1, 1]) for (const j of [-1, 1]) for (const k of [-1, 1]) {
    const p = [i * half[0], j * half[1], k * half[2]];
    const towards = dot(p, dir);
    far = Math.max(far, towards + Math.abs(dot(p, right)) / tanH, towards + Math.abs(dot(p, up)) / tanV);
  }
  return far * margin;
}
