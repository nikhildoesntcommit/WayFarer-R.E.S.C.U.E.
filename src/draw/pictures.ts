/** EDIT-18. The pictures of a level (the main one is index 0): finding, changing and placing them. Pure functions. */
import type { Plan, Underlay, WorldPoint } from '../types';

export const pictureCount = (p: Plan): number => (p.underlay ? 1 : 0) + (p.moreUnderlays?.length ?? 0);
export const pictureAt = (p: Plan, k: number): Underlay | undefined => (k === 0 ? p.underlay : p.moreUnderlays?.[k - 1]);

export function setPicture(p: Plan, k: number, u: Underlay): Plan {
  if (k === 0) return { ...p, underlay: u };
  const more = [...(p.moreUnderlays ?? [])];
  more[k - 1] = u;
  return { ...p, moreUnderlays: more };
}

export function addPicture(p: Plan, u: Underlay): { plan: Plan; index: number } {
  if (!p.underlay) return { plan: { ...p, underlay: u }, index: 0 };
  return { plan: { ...p, moreUnderlays: [...(p.moreUnderlays ?? []), u] }, index: 1 + (p.moreUnderlays?.length ?? 0) };
}

/** Remove a picture; when the main one goes, the next becomes the main one. */
export function removePicture(p: Plan, k: number): Plan {
  const all = [p.underlay, ...(p.moreUnderlays ?? [])].filter((u): u is Underlay => !!u);
  all.splice(k, 1);
  const { underlay: _u, moreUnderlays: _m, ...rest } = p;
  void _u; void _m;
  return { ...rest, ...(all[0] ? { underlay: all[0] } : {}), ...(all.length > 1 ? { moreUnderlays: all.slice(1) } : {}) } as Plan;
}

const centreOf = (u: Underlay): WorldPoint => ({ x: u.x + u.widthM / 2, y: u.y + u.heightM / 2 });
const turn = (p: WorldPoint, c: WorldPoint, deg: number): WorldPoint => {
  const r = (deg * Math.PI) / 180;
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  return { x: c.x + dx * Math.cos(r) - dy * Math.sin(r), y: c.y + dx * Math.sin(r) + dy * Math.cos(r) };
};

/** A plan point in the picture's own frame: metres from its lower-left corner before it was turned. */
export const toPictureFrame = (u: Underlay, w: WorldPoint): WorldPoint => { const q = turn(w, centreOf(u), -(u.rotationDeg ?? 0)); return { x: q.x - u.x, y: q.y - u.y }; };

/** The four corners on the plan: top-left, top-right, bottom-right, bottom-left (as the picture is seen). */
export function pictureCorners(u: Underlay): WorldPoint[] {
  const c = centreOf(u);
  return [{ x: u.x, y: u.y + u.heightM }, { x: u.x + u.widthM, y: u.y + u.heightM }, { x: u.x + u.widthM, y: u.y }, { x: u.x, y: u.y }].map((p) => turn(p, c, u.rotationDeg ?? 0));
}

export function insidePicture(u: Underlay, w: WorldPoint): boolean {
  const q = toPictureFrame(u, w);
  return q.x >= 0 && q.y >= 0 && q.x <= u.widthM && q.y <= u.heightM;
}

/** Where a plan point falls in the picture's pixels (x right, y down). */
export function toPixel(u: Underlay, w: WorldPoint, iw: number, ih: number): WorldPoint {
  const q = toPictureFrame(u, w);
  return { x: (q.x / u.widthM) * iw, y: (1 - q.y / u.heightM) * ih };
}

/** Scale a picture about its lower-left corner (in its own frame) so that its top-right corner lands as near `to` as the aspect allows. */
export function scaleTo(u: Underlay, to: WorldPoint): Underlay {
  const q = toPictureFrame(u, to);
  const k = Math.max(0.05, Math.max(q.x / u.widthM, q.y / u.heightM));
  const next = { ...u, widthM: u.widthM * k, heightM: u.heightM * k };
  // keep the lower-left corner where it is on the plan, whatever the turn
  const ll = pictureCorners(u)[3]!;
  const nextLL = pictureCorners({ ...next, x: u.x, y: u.y })[3]!;
  return { ...next, x: u.x + (ll.x - nextLL.x), y: u.y + (ll.y - nextLL.y) };
}
