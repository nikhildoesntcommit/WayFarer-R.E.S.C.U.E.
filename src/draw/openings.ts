/**
 * EDIT-14. Openings in walls as numbers: where a door or window starts along its wall and how wide it is. A window is
 * an opening people cannot pass (it matters for smoke and for rescue, later); a door is the only way through a wall.
 */
import type { Plan, WindowOpening, WorldPoint } from '../types';
import { dist } from '../utils/geo';
import { uid } from './tools';

interface Span { wallId: string; startWorld: WorldPoint; endWorld: WorldPoint }

/** Where a door or window starts along its wall (m from the wall's start) and its width. */
export function spanOf(plan: Plan, o: Span): { offsetM: number; widthM: number; wallM: number } | null {
  const w = (plan.wallSegments ?? []).find((s) => s.id === o.wallId);
  if (!w) return null;
  const len = dist(w.a, w.b);
  const ux = (w.b.x - w.a.x) / (len || 1);
  const uy = (w.b.y - w.a.y) / (len || 1);
  const t0 = (o.startWorld.x - w.a.x) * ux + (o.startWorld.y - w.a.y) * uy;
  const t1 = (o.endWorld.x - w.a.x) * ux + (o.endWorld.y - w.a.y) * uy;
  return { offsetM: Math.min(t0, t1), widthM: Math.abs(t1 - t0), wallM: len };
}

/** The ends of an opening `offsetM` from the wall's start and `widthM` wide, kept inside the wall; null if it cannot fit. */
export function spanAt(plan: Plan, wallId: string, offsetM: number, widthM: number): { startWorld: WorldPoint; endWorld: WorldPoint } | null {
  const w = (plan.wallSegments ?? []).find((s) => s.id === wallId);
  if (!w || !(widthM > 0)) return null;
  const len = dist(w.a, w.b);
  if (widthM > len) return null;
  const off = Math.min(len - widthM, Math.max(0, offsetM));
  const ux = (w.b.x - w.a.x) / len;
  const uy = (w.b.y - w.a.y) / len;
  return { startWorld: { x: w.a.x + ux * off, y: w.a.y + uy * off }, endWorld: { x: w.a.x + ux * (off + widthM), y: w.a.y + uy * (off + widthM) } };
}

/** Move or resize a door along its wall. */
export function setDoorSpan(plan: Plan, doorId: string, offsetM: number, widthM: number): Plan {
  const d = plan.doors.find((x) => x.id === doorId);
  const s = d ? spanAt(plan, d.wallId, offsetM, widthM) : null;
  if (!d || !s) return plan;
  return { ...plan, doors: plan.doors.map((x) => (x.id === doorId ? { ...x, ...s, widthM } : x)) };
}

/** Resize a door by dragging one end: the other end stays where it is. */
export function dragDoorEnd(plan: Plan, doorId: string, end: 'start' | 'end', to: WorldPoint, minWidthM = 0.5): Plan {
  const d = plan.doors.find((x) => x.id === doorId);
  if (!d) return plan;
  const sp = spanOf(plan, d);
  const w = (plan.wallSegments ?? []).find((s) => s.id === d.wallId);
  if (!sp || !w) return plan;
  const ux = (w.b.x - w.a.x) / sp.wallM;
  const uy = (w.b.y - w.a.y) / sp.wallM;
  const t = Math.min(sp.wallM, Math.max(0, (to.x - w.a.x) * ux + (to.y - w.a.y) * uy));
  // which wall coordinate is the end being dragged
  const tStart = (d.startWorld.x - w.a.x) * ux + (d.startWorld.y - w.a.y) * uy;
  const tEnd = (d.endWorld.x - w.a.x) * ux + (d.endWorld.y - w.a.y) * uy;
  const fixed = end === 'start' ? tEnd : tStart;
  let lo = Math.min(fixed, t);
  let hi = Math.max(fixed, t);
  if (hi - lo < minWidthM) { if (t < fixed) lo = fixed - minWidthM; else hi = fixed + minWidthM; }
  return setDoorSpan(plan, doorId, lo, Math.round((hi - lo) * 100) / 100);
}

/** A window of `widthM` centred where the wall was tapped. */
export function placeWindow(plan: Plan, wallId: string, at: WorldPoint, widthM = 1.2): Plan {
  const w = (plan.wallSegments ?? []).find((s) => s.id === wallId);
  if (!w) return plan;
  const len = dist(w.a, w.b);
  const width = Math.min(widthM, len);
  const t = ((at.x - w.a.x) * (w.b.x - w.a.x) + (at.y - w.a.y) * (w.b.y - w.a.y)) / (len || 1);
  const s = spanAt(plan, wallId, t - width / 2, width);
  if (!s) return plan;
  const win: WindowOpening = { id: uid('window'), wallId, ...s, widthM: width };
  return { ...plan, windows: [...(plan.windows ?? []), win] };
}

export function setWindowSpan(plan: Plan, id: string, offsetM: number, widthM: number): Plan {
  const win = (plan.windows ?? []).find((x) => x.id === id);
  const s = win ? spanAt(plan, win.wallId, offsetM, widthM) : null;
  if (!win || !s) return plan;
  return { ...plan, windows: (plan.windows ?? []).map((x) => (x.id === id ? { ...x, ...s, widthM } : x)) };
}
