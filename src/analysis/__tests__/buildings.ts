/** Small buildings with a known weak point, shared by the analysis tests. */
import { HALF_WALL, outlineWalls, rectWalls, vvPlan, type Seg } from '../../engine/vv/build';
import type { Plan } from '../../types';

export interface Planted { id: string; plan: Plan; /** door id of the planted bottleneck, or a point for a passage with no door */ at: string | [number, number] }

export function plantedBuildings(): Planted[] {
  const out: Planted[] = [];
  // 1. two rooms: a narrow door between them, a wide exit
  out.push({
    id: 'narrow-interior-door', at: 'mid',
    plan: vvPlan({
      walls: { ...rectWalls(0, 0, 20, 8), part: [10, 0, 10, 8] },
      doors: [{ id: 'mid', wall: 'part', at: [10, 4], width: 0.8 }, { id: 'out', wall: 'w-right', at: [20, 4], width: 2.4 }],
      areas: [{ rect: [1, 1, 8, 7], people: 120, label: 'Hall' }],
    }),
  });
  // 2. three rooms in a row: the second door is the narrow one
  out.push({
    id: 'second-of-three', at: 'd2',
    plan: vvPlan({
      walls: { ...rectWalls(0, 0, 27, 8), p1: [9, 0, 9, 8], p2: [18, 0, 18, 8] },
      doors: [{ id: 'd1', wall: 'p1', at: [9, 4], width: 1.8 }, { id: 'd2', wall: 'p2', at: [18, 4], width: 0.8 }, { id: 'out', wall: 'w-right', at: [27, 4], width: 2.4 }],
      areas: [{ rect: [1, 1, 8, 7], people: 110, label: 'Back room' }],
    }),
  });
  // 3. classrooms off a corridor whose only exit is narrow
  {
    const walls: Record<string, Seg> = { ...rectWalls(0, 0, 18, 8), 'c-low': [0, 3, 18, 3], 'c-high': [0, 5, 18, 5] };
    for (let k = 1; k < 3; k++) { walls[`pl${k}`] = [6 * k, 0, 6 * k, 3]; walls[`ph${k}`] = [6 * k, 5, 6 * k, 8]; }
    const doors = [{ id: 'corridor-exit', wall: 'w-left', at: [0, 4] as [number, number], width: 0.8 }];
    const areas: { rect: [number, number, number, number]; people: number; label: string }[] = [];
    for (let k = 0; k < 3; k++) {
      doors.push({ id: `low-${k}`, wall: 'c-low', at: [6 * k + 3, 3], width: 1.2 }, { id: `high-${k}`, wall: 'c-high', at: [6 * k + 3, 5], width: 1.2 });
      areas.push({ rect: [6 * k + 0.6, 0.5, 6 * k + 5.4, 2.4], people: 20, label: `Room ${k + 1}` }, { rect: [6 * k + 0.6, 5.6, 6 * k + 5.4, 7.5], people: 20, label: `Room ${k + 4}` });
    }
    out.push({ id: 'corridor-exit', at: 'corridor-exit', plan: vvPlan({ walls, doors, areas }) });
  }
  // 4. a hall whose way out leads through a passage 0.9 m wide and 3 m long (no door object there at all)
  {
    const hw = 0.45 + HALF_WALL;
    out.push({
      id: 'passage', at: [10, 5], // the mouth of the passage, where the queue forms
      plan: vvPlan({
        walls: outlineWalls([[0, 0], [10, 0], [10, 5 - hw], [13, 5 - hw], [13, 0], [22, 0], [22, 10], [13, 10], [13, 5 + hw], [10, 5 + hw], [10, 10], [0, 10]]),
        doors: [{ id: 'out', wall: 'o-5', at: [22, 5], width: 3 }],
        areas: [{ rect: [1, 1, 8.5, 9], people: 130, label: 'Hall' }],
      }),
    });
  }
  // 5. two exits: the crowd stands next to the narrow one, the wide one is far away
  out.push({
    id: 'near-narrow-exit', at: 'near',
    plan: vvPlan({
      walls: rectWalls(0, 0, 30, 10),
      doors: [{ id: 'near', wall: 'w-left', at: [0, 5], width: 0.8 }, { id: 'far', wall: 'w-right', at: [30, 5], width: 2.4 }],
      areas: [{ rect: [1, 1, 9, 9], people: 140, label: 'Stalls' }],
    }),
  });
  // 6. an L-shaped corridor ending in a narrow final exit
  out.push({
    id: 'ell-exit', at: 'out',
    plan: vvPlan({
      walls: outlineWalls([[0, 0], [16, 0], [16, 14], [12, 14], [12, 4], [0, 4]]),
      doors: [{ id: 'out', wall: 'o-2', at: [14, 14], width: 0.8 }],
      areas: [{ rect: [0.5, 0.5, 9, 3.5], people: 90, label: 'Corridor' }],
    }),
  });
  return out;
}
