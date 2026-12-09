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
