/**
 * RES-17 (A7). What the 3-D view says about the thing tapped: read from the plan and its 3-D model, never changed.
 * Editing is done in 2-D. Heights the plan does not record are named as drawn defaults, not as facts about the building.
 */
import type { Model3D } from './geometry';
import { DEFAULTS, furnitureHeight } from './geometry';
import { DOOR_TYPES } from '../engine/doors';
import { exitNames } from '../analysis/analyse';
import { SIM } from '../constants';
import { boundingBox, polygonArea } from '../utils/geo';
import type { Plan, WallKind } from '../types';

export type PickKind = 'wall' | 'door' | 'window' | 'furniture' | 'floor' | 'stairs' | 'ramp';

export interface Inspected {
  title: string;
  rows: [string, string][];
}

const WALL_KIND: Record<WallKind, string> = { solid: 'Solid wall', barrier: 'Half-height barrier', glazed: 'Glazed wall', partition: 'Movable partition', fence: 'Fence' };
const m = (v: number, d = 2) => `${v.toFixed(d)} m`;

/** The text for one picked object; null if it is not in the plan. `level` is the model's level index. */
const countOpenings = (kinds: string[]) => ['exit', 'door', 'window'].map((k) => [k, kinds.filter((x) => x === k).length] as const).filter(([, n]) => n).map(([k, n]) => `${n} ${k}${n > 1 ? 's' : ''}`).join(', ') || 'none';

export function inspect(plan: Plan, model: Model3D, kind: PickKind, id: string, level = 0): Inspected | null {
  const L = model.levels[level];
  const H = L?.heightM ?? DEFAULTS.levelHeightM;
  const heightNote = plan.container?.heightM === undefined ? `${m(H)} (assumed)` : m(H);
  if (kind === 'wall') {
    const pieces = (plan.wallSegments ?? []).filter((s) => s.id === id);
    if (!pieces.length) return null;
    const len = pieces.reduce((s, p) => s + Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y), 0);
    const w = pieces[0]!;
    const openings = model.openings.filter((o) => o.wallId === id);
    return {
      title: w.curve ? 'Curved wall' : WALL_KIND[w.kind ?? 'solid'],
      rows: [
        ['Length', m(len)],
        ['Thickness', `${m(w.thicknessM ?? SIM.wallThicknessM)}${w.thicknessM === undefined ? ' (default)' : ''}`],
        ['Height', heightNote],
        ['Openings in it', countOpenings(openings.map((o) => (o.kind === 'door' ? (o.isExit ? 'exit' : 'door') : 'window')))],
      ],
    };
  }
  if (kind === 'door') {
    const d = plan.doors.find((x) => x.id === id);
    const o = model.openings.find((x) => x.kind === 'door' && x.id === id);
    if (!d || !o) return null;
    const name = d.isExit ? exitNames(plan)[d.id] ?? 'Exit' : 'Door';
    return {
      title: name,
      rows: [
        ['Clear width', m(d.widthM)],
        ['Kind', DOOR_TYPES[d.doorType ?? 'opening'].label],
        ['Leads', d.isExit ? 'outside (a final exit)' : 'between rooms'],
        ['Height', `${m(o.headM)} (assumed)`],
        ...(d.lockedFromS !== undefined ? [['Locked from', `${Math.round(d.lockedFromS)} s after the alarm`] as [string, string]] : []),
      ],
    };
  }
  if (kind === 'window') {
    const w = (plan.windows ?? []).find((x) => x.id === id);
    const o = model.openings.find((x) => x.kind === 'window' && x.id === id);
    if (!w || !o) return null;
    return {
      title: 'Window',
      rows: [
        ['Width', m(w.widthM)],
        ['Sill', w.sillM === undefined ? `${m(o.sillM)} (assumed)` : m(w.sillM)],
        ['Top', `${m(o.headM)} (assumed)`],
      ],
    };
  }
  if (kind === 'furniture') {
    const k = plan.obstacleIds?.indexOf(id) ?? -1;
    const i = k >= 0 ? k : Number(/^obstacle-(\d+)$/.exec(id)?.[1] ?? -1);
    const poly = plan.obstaclesWorld[i];
    if (!poly) return null;
    const bb = boundingBox(poly);
    const label = plan.obstacleLabels?.[i];
    return {
      title: label || 'Furniture',
      rows: [
        ['Footprint', `${m(bb.maxX - bb.minX)} × ${m(bb.maxY - bb.minY)}, ${polygonArea(poly).toFixed(2)} m²`],
        plan.obstacleHeights?.[i] ? ['Height', m(plan.obstacleHeights[i]!)] : ['Height', `${m(furnitureHeight(label, H))} (assumed)`],
      ],
    };
  }
  if (kind === 'floor') {
    return { title: L?.name ?? 'Floor', rows: [['Floor area (building outline)', `${(L?.floorAreaM2 ?? polygonArea(plan.buildingPerimeterWorld)).toFixed(1)} m²`], ['Height', heightNote]] };
  }
  const z = (plan.zones ?? []).find((x) => x.id === id);
  if (!z) return null;
  return {
    title: z.label || (kind === 'stairs' ? 'Stairs' : 'Ramp'),
    rows: [
      ['Walking speed here', `${Math.round(z.speedFactor * 100)} % of level floor`],
      ['Rise', kind === 'stairs' ? `one storey, ${m(H)} (assumed)` : '1 in 12 (assumed)'],
    ],
  };
}
