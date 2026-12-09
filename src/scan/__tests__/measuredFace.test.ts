import { describe, expect, it } from 'vitest';
import { SIM } from '../../constants';
import type { WorldPolygon } from '../../types';
import { polygonArea } from '../../utils/geo';
import { buildCameraPlan, innerOutline, offsetOutline, scaleMeasuredPlan } from '../planBuilder';
import { scanInfoFromCorners } from '../scanInfo';

const room: WorldPolygon = [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 4 }, { x: 0, y: 4 }];
const L: WorldPolygon = [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 2 }, { x: 3, y: 2 }, { x: 3, y: 4 }, { x: 0, y: 4 }];
const round = (p: WorldPolygon) => p.map((q) => ({ x: Math.round(q.x * 1e6) / 1e6, y: Math.round(q.y * 1e6) / 1e6 }));

describe('a measured room is the floor inside the walls', () => {
  it('moves an outline outwards wall by wall, whichever way round it goes, inside corners included', () => {
    expect(round(offsetOutline(room, 0.1))).toEqual([{ x: -0.1, y: -0.1 }, { x: 6.1, y: -0.1 }, { x: 6.1, y: 4.1 }, { x: -0.1, y: 4.1 }]);
    expect(round(offsetOutline([...room].reverse(), 0.1))).toEqual(round(offsetOutline(room, 0.1)).reverse());
    expect(round(offsetOutline(L, 0.1))[3]).toEqual({ x: 3.1, y: 2.1 });
    expect(round(offsetOutline(offsetOutline(L, 0.1), -0.1))).toEqual(round(L));
  });

  it('draws the walls round the measured room, so the room people walk in is the size that was measured', () => {
    const plan = buildCameraPlan(L, 'Room', scanInfoFromCorners('Type the size', 'typed', L.length));
    const t = SIM.wallThicknessM;
    expect(round(plan.wallSegments!.map((s) => s.a))[0]).toEqual({ x: -t / 2, y: -t / 2 });
    expect(round(innerOutline(plan))).toEqual(round(L));
    expect(plan.scanInfo!.measuredFace).toBe('inner');
    // the building's outline is the outer face, as for a drawn plan
    // (traced on a 10 cm raster)
    expect(Math.abs(polygonArea(plan.buildingPerimeterWorld) / polygonArea(offsetOutline(L, t)) - 1)).toBeLessThan(0.01);
  });

  it('a tape check rescales the measured room, not the wall centre lines', () => {
    const plan = buildCameraPlan(room, 'Room', scanInfoFromCorners('Type the size', 'typed', 4));
    const scaled = scaleMeasuredPlan(plan, 1.1);
    expect(round(innerOutline(scaled))).toEqual(round(room.map((p) => ({ x: p.x * 1.1, y: p.y * 1.1 }))));
  });

  it('a scanned plan saved before 4.5.0, with walls centred on what was measured, is read the way it was drawn', () => {
    const plan = buildCameraPlan(room, 'Room', scanInfoFromCorners('Type the size', 'typed', 4));
    const old = { ...plan, wallSegments: room.map((a, i) => ({ id: `w${i}`, a, b: room[(i + 1) % 4]! })), scanInfo: { ...plan.scanInfo!, measuredFace: undefined } };
    expect(round(innerOutline(old))).toEqual(round(room));
    expect(round(scaleMeasuredPlan(old, 2).wallSegments!.map((s) => s.a))).toEqual(round(room.map((p) => ({ x: 2 * p.x, y: 2 * p.y }))));
  });
});
