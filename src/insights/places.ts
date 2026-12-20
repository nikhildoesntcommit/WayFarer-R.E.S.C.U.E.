import { exitNames, openingLabels } from '../analysis/analyse';
import type { SpaceGraph } from '../analysis/spaces';
import type { Door, Plan, WorldPoint } from '../types';
import { closestOnSegment } from '../utils/geo';
import { peopleSources } from '../utils/sources';

/** Names a reader can find on the plan: "Exit A", and where it is ("beside Class 1", "in the left wall"). */
export interface Places {
  exit: Record<string, string>;
  /** every opening, exits included */
  door: Record<string, string>;
  /** where a door is, to follow its name: "beside Class 1" */
  where: (d: Pick<Door, 'startWorld' | 'endWorld'>) => string;
  /** "Exit A (beside Class 1)" */
  full: (doorId: string) => string;
}

export const midOf = (d: Pick<Door, 'startWorld' | 'endWorld'>): WorldPoint => ({ x: (d.startWorld.x + d.endWorld.x) / 2, y: (d.startWorld.y + d.endWorld.y) / 2 });

/** The side of the plan a point lies on, as it is drawn. */
export function sideOf(plan: Plan, p: WorldPoint): 'left' | 'right' | 'top' | 'bottom' {
  const xs = plan.buildingPerimeterWorld.map((q) => q.x), ys = plan.buildingPerimeterWorld.map((q) => q.y);
  const gaps = [['left', p.x - Math.min(...xs)], ['right', Math.max(...xs) - p.x], ['bottom', p.y - Math.min(...ys)], ['top', Math.max(...ys) - p.y]] as const;
  return [...gaps].sort((a, b) => a[1] - b[1])[0]![0];
}

const shoelace = (p: WorldPoint[]): number => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]!; return s + (a.x * b.y - b.x * a.y) / 2; }, 0);

/** An area's name inside a sentence: "Class 2" reads as a name, "At the checkouts" needs quotation marks. */
export const groupName = (label: string): string => (/\d/.test(label) ? label : `“${label}”`);

const toArea = (p: WorldPoint, poly: WorldPoint[]): number => Math.min(...poly.map((a, i) => closestOnSegment(p, a, poly[(i + 1) % poly.length]!).d));

export function placesOf(plan: Plan, graph: Pick<SpaceGraph, 'spaces' | 'openings'>): Places {
  const exit = exitNames(plan);
  const door = openingLabels(plan, graph);
  const areas = peopleSources(plan).filter((a) => a.people > 0);
  const exits = plan.doors.filter((d) => d.isExit);
  const floor = Math.abs(shoelace(plan.buildingPerimeterWorld));
  const nearest = (p: WorldPoint): string | null => {
    const s = areas.map((a) => ({ label: a.label, d: toArea(p, a.polygonWorld) })).sort((a, b) => a.d - b.d);
    // only when one area is clearly the nearest, and it is near
    // and not one that fills most of the floor: everything is beside it
    const first = areas.find((a) => a.label === s[0]?.label);
    if (first && Math.abs(shoelace(first.polygonWorld)) > 0.35 * floor) return null;
    return s.length > 1 && s[0]!.d < 6 && s[1]!.d > s[0]!.d * 1.5 + 0.5 ? s[0]!.label : null;
  };
  const where = (d: Pick<Door, 'startWorld' | 'endWorld'>): string => {
    const p = midOf(d);
    const a = nearest(p);
    // an area two exits are both beside says nothing about which is which
    if (a && exits.filter((e) => nearest(midOf(e)) === a).length <= 1) return `beside ${groupName(a)}`;
    const side = sideOf(plan, p);
    return side === 'left' || side === 'right' ? `on the ${side}` : `at the ${side}`;
  };
  return {
    exit, door, where,
    full: (id) => {
      const d = plan.doors.find((x) => x.id === id);
      return d?.isExit ? `${exit[id] ?? 'the exit'} (${where(d)})` : (door[id] ?? 'a door');
    },
  };
}
