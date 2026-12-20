import { DOOR, SANITY, SIM } from '../constants';
import { doorCapacity } from '../engine/doors';
import { fastMarchingFlat } from '../engine/fmm';
import { cellCentre, rasterize } from '../engine/grid';
import type { Plan } from '../types';
import { pointInPolygon, polygonArea, polygonCentroid } from '../utils/geo';
import { exitLabels } from '../ai/rules';
import { traceFootprint } from '../utils/footprint';
import { peopleSources, totalPeople } from '../utils/sources';
import { planAreaProblems } from './areas';
import { hyp } from '../utils/dmath';

export interface Check {
  id: 'perimeter' | 'exits' | 'zones' | 'connected' | 'people' | 'room' | 'doors' | 'areas' | 'resolution';
  label: string;
  ok: boolean;
  /** A blocking check prevents the simulation from starting. */
  blocking: boolean;
  detail: string;
}

export interface Validation {
  checks: Check[];
  perimeterClosed: boolean;
  canMark: boolean;
  canSimulate: boolean;
  /** Zones whose floor cannot reach any exit. */
  unreachableZones: string[];
  /** Things that are allowed but look like a mistake or a dangerous design (V4). Never blocking. */
  warnings: Warning[];
}

export interface Warning {
  id: string;
  /** 'severe' = the result will be dominated by this; 'warn' = worth a second look */
  level: 'severe' | 'warn';
  text: string;
}

/** Is the floor plan a closed building? Camera scans carry their own perimeter; drawn plans are traced from the walls. */
export function perimeterIsClosed(plan: Plan): boolean {
  if (plan.source === 'camera' && plan.buildingPerimeterWorld.length >= 3 && (plan.wallSegments ?? []).length >= 3) return true;
  return traceFootprint(plan.wallSegments ?? []).closed;
}

/**
 * Pre-flight validation (spec: validation bar on the draw and marking screens).
 * Only things that make the simulation meaningless are blocking; an unreachable zone is reported (and again as a finding).
 */
export function validatePlan(plan: Plan): Validation {
  const closed = perimeterIsClosed(plan);
  const exits = plan.doors.filter((d) => d.isExit);
  const narrow = plan.doors.filter((d) => d.widthM < DOOR.minUsableWidthM);
  const people = totalPeople(plan);
  const zones = peopleSources(plan).filter((c) => c.polygonWorld.length >= 3);
  const areaProblems = planAreaProblems(plan);

  const unreachable: string[] = [];
  const warnings: Warning[] = [];
  let connectedDetail = 'Not checked yet.';
  let connected = false;
  let tooFull: string | undefined;
  if (closed && exits.length > 0 && zones.length > 0) {
    try {
      const g = rasterize(plan);
      const src: number[] = [];
      for (const e of exits) for (const c of g.exits.get(e.id) ?? []) src.push(c.row * g.cols + c.col);
      // walking distance (m) from every floor cell to the nearest final exit
      const T = fastMarchingFlat(g.walk, g.rows, g.cols, src, 1, g.metresPerCell, g.links, undefined, { diag: g.diag });
      let farthest = 0;
      for (const z of zones) {
        let ok = false;
        let floorCells = 0;
        let allCells = 0;
        for (let i = 0; i < g.walk.length; i++) {
          if (!pointInPolygon(cellCentre(g, i), z.polygonWorld)) continue;
          allCells++;
          if (!g.walk[i]) continue;
          floorCells++;
          if (!Number.isFinite(T[i]!)) continue;
          ok = true;
          if (z.people > 0 && T[i]! > farthest) farthest = T[i]!;
        }
        if (!ok) unreachable.push(z.id);
        const floorM2 = floorCells * g.metresPerCell * g.metresPerCell;
        if (z.people > 0 && floorM2 > 0) {
          const dens = z.people / floorM2;
          // it used to be a warning only, and 5000 people on 55 m² then kept the simulation busy for minutes
          if (dens > SANITY.impossibleDensity) tooFull ??= `${z.people.toLocaleString('en-IN')} people do not fit in "${z.label}": its ${floorM2.toFixed(0)} m² of floor has room for at most ${Math.floor(floorM2 * SANITY.impossibleDensity).toLocaleString('en-IN')}. Use fewer people or a larger area.`;
          else if (dens > SANITY.crushDensity && !z.hotspot) warnings.push({ id: `dens-${z.id}`, level: 'warn', text: `"${z.label}" is packed at ${dens.toFixed(1)} people per m². Above about ${SANITY.crushDensity} per m² a crowd is dangerously tight even before anyone moves.` });
        }
        if (allCells > 0 && floorCells / allCells < 0.5 && !z.hotspot) warnings.push({ id: `floor-${z.id}`, level: 'warn', text: `Less than half of "${z.label}" is open floor (the rest is walls, furniture or outside the building).` });
      }
      if (farthest > SANITY.travelDistanceM) warnings.push({ id: 'travel', level: 'warn', text: `The farthest person has ${farthest.toFixed(0)} m to walk to an exit. Building codes commonly limit this to somewhere between 20 and 45 m depending on the use of the building; ${SANITY.travelDistanceM} m is used here as the reminder.` });

      // fire beside an exit
      const names = exitLabels(plan);
      for (const h of plan.hazards) {
        if (h.kind !== 'fire_origin' || !h.polygonWorld || h.polygonWorld.length === 0) continue;
        const f = h.polygonWorld.length === 1 ? h.polygonWorld[0]! : polygonCentroid(h.polygonWorld);
        const near = exits
          .map((e) => ({ e, d: hyp((e.startWorld.x + e.endWorld.x) / 2 - f.x, (e.startWorld.y + e.endWorld.y) / 2 - f.y) }))
          .filter((x) => x.d < SANITY.fireNearExitM);
        for (const { e, d } of near) {
          warnings.push(exits.length === 1
            ? { id: `fire-${h.id}`, level: 'severe', text: `The fire starts ${d.toFixed(1)} m from the ONLY exit. Almost nobody can get past it: the result will show most people trapped. If that is not what you mean to test, move the fire or add another exit.` }
            : { id: `fire-${h.id}-${e.id}`, level: 'warn', text: `The fire starts ${d.toFixed(1)} m from ${names[e.id] ?? 'an exit'}, so that exit will be cut off early and its crowd has to turn back to the others.` });
        }
        const walkable = (() => { const c = Math.floor((f.x - g.originX) / g.metresPerCell); const r = Math.floor((f.y - g.originY) / g.metresPerCell); return r >= 0 && c >= 0 && r < g.rows && c < g.cols && g.walk[r * g.cols + c] === 1; })();
        if (!walkable) warnings.push({ id: `fire-floor-${h.id}`, level: 'warn', text: 'A fire is placed on a wall, on furniture or outside the building; it will be moved to the nearest open floor.' });
        if (h.activeAtSeconds < plan.alarmTimeSeconds - 120) warnings.push({ id: `fire-early-${h.id}`, level: 'warn', text: `A fire starts ${Math.round(plan.alarmTimeSeconds - h.activeAtSeconds)} s before the alarm sounds: smoke will reach people before they are told to leave.` });
      }
      connected = unreachable.length === 0;
      connectedDetail = connected
        ? 'Everyone can reach a final exit.'
        : `${unreachable.length} area(s) or hotspot(s) have no walkable route to a final exit.`;
    } catch (e) {
      connectedDetail = (e as Error).message;
    }
  } else {
    connectedDetail = 'Needs a closed outer wall, a final exit and some people.';
  }

  // ---- exits against the crowd (no grid needed) ----
  if (exits.length > 0 && people > 0) {
    let capacity = 0;
    for (const e of exits) if (e.widthM >= DOOR.minUsableWidthM) capacity += doorCapacity(e.widthM);
    const drainS = capacity > 0 ? people / capacity : Infinity;
    if (exits.length === 1 && people > SANITY.singleExitPeople) warnings.push({ id: 'one-exit', level: 'warn', text: `There is only one exit for ${people} people. Building codes generally ask for at least two separate ways out once a space holds more than about ${SANITY.singleExitPeople}, because one exit can be blocked.` });
    if (drainS > SANITY.drainTimeS) warnings.push({ id: 'drain', level: 'warn', text: `The exits are small for this crowd: even with no walking and no delay, ${people} people need ${(drainS / 60).toFixed(1)} min to pass through ${exits.length === 1 ? 'it' : 'them'} (${capacity.toFixed(1)} people per second in total).` });
    const wheel = peopleSources(plan).some((c) => c.people > 0 && (c.groupMix?.wheelchair ?? 0) > 0);
    const tight = plan.doors.filter((d) => d.widthM < SANITY.wheelchairDoorM);
    if (wheel && tight.length > 0) warnings.push({ id: 'wheelchair', level: 'warn', text: `${tight.length} door(s) are narrower than ${SANITY.wheelchairDoorM} m, and some of the people are wheelchair users. A wheelchair needs about ${SANITY.wheelchairDoorM} m of clear width; the simulation sends wheelchair users round these doors, and reports anyone who has no other way out.` });
  }
  if (plan.buildingPerimeterWorld.length >= 3 && closed) {
    const a = polygonArea(plan.buildingPerimeterWorld);
    if (a < SANITY.tinyBuildingM2) warnings.push({ id: 'scale-small', level: 'warn', text: `The whole building is only ${a.toFixed(1)} m². If that is not right, fix the scale with Calibrate.` });
    if (a > SANITY.hugeBuildingM2) warnings.push({ id: 'scale-large', level: 'warn', text: `The building covers ${(a / 10000).toFixed(1)} hectares. If that is not right, fix the scale with Calibrate.` });
    const wide = plan.doors.filter((d) => d.widthM > SANITY.wideDoorM);
    if (wide.length > 0) warnings.push({ id: 'door-wide', level: 'warn', text: `${wide.length} door(s) are wider than ${SANITY.wideDoorM} m. Check the scale, or draw a real opening that wide as a gap in the wall.` });
  }

  const checks: Check[] = [
    {
      id: 'perimeter',
      label: 'Perimeter closed',
      ok: closed,
      blocking: true,
      detail: closed ? 'The walls enclose a floor area.' : 'The walls do not enclose a floor area. Close every corner.',
    },
    {
      id: 'exits',
      label: 'Final exit on the outer wall',
      ok: exits.length > 0,
      blocking: true,
      detail: exits.length > 0 ? `${exits.length} final exit(s) in the outer wall.` : closed ? 'No door in the outer wall yet. Doors between rooms do not count as ways out.' : 'No final exit yet. Close the outer wall, then put a door in it.',
    },
    {
      id: 'zones',
      label: 'People placed',
      ok: zones.length > 0,
      blocking: true,
      detail: zones.length > 0 ? `${plan.clusters.length} area(s) and ${(plan.hotspots ?? []).length} hotspot(s) placed.` : 'Place a people area (or a hotspot) where people are when the alarm sounds.',
    },
    {
      id: 'people',
      label: 'Someone inside',
      ok: people > 0,
      blocking: true,
      detail: people > 0 ? `${people} people in total.` : 'The areas and hotspots contain nobody.',
    },
    {
      id: 'room',
      label: 'Everyone fits',
      ok: tooFull === undefined,
      blocking: true,
      detail: tooFull ?? 'There is floor for everyone.',
    },
    {
      id: 'areas',
      label: 'Areas do not overlap',
      ok: areaProblems.length === 0,
      blocking: true,
      detail: areaProblems.length === 0 ? 'No overlapping or self-crossing areas.' : `${areaProblems[0]} Fix or delete it (Select tool).`,
    },
    {
      id: 'doors',
      label: 'Doors wide enough',
      ok: narrow.length === 0,
      blocking: true,
      detail: narrow.length === 0 ? 'All doors have a usable width.' : `${narrow.length} door(s) are narrower than the ${DOOR.minUsableWidthM} m minimum.`,
    },
    {
      id: 'resolution',
      label: 'Size is workable',
      ok: plan.metresPerCell <= SIM.defaultMetresPerCell + 1e-9,
      blocking: false,
      detail: plan.metresPerCell <= SIM.defaultMetresPerCell + 1e-9
        ? `Floor simulated in ${plan.metresPerCell} m cells.`
        : `This plan is large, so the floor is simulated in ${plan.metresPerCell.toFixed(2)} m cells. Door widths still set exit capacity exactly, but narrow passages may behave wider than drawn.`,
    },
    {
      id: 'connected',
      label: 'Everyone can reach an exit',
      ok: connected,
      blocking: false,
      detail: connectedDetail,
    },
  ];
  return {
    checks,
    perimeterClosed: closed,
    canMark: closed,
    canSimulate: checks.filter((c) => c.blocking).every((c) => c.ok),
    unreachableZones: unreachable,
    warnings,
  };
}
