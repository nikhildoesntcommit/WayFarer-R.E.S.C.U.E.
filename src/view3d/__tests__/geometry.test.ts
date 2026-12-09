import { describe, expect, it } from 'vitest';
import { buildModel, DEFAULTS, furnitureHeight, meshVolume, triangulate, upFacingArea, type Part } from '../geometry';
import { TEMPLATES, buildFromSpec } from '../../templates/catalogue';
import { polygonArea } from '../../utils/geo';
import { SIM } from '../../constants';
import { planHash } from '../../uq/manifest';
import type { Plan } from '../../types';

const room = (): Plan => buildFromSpec('Test room', {
  walls: { s: [0, 0, 10, 0], e: [10, 0, 10, 6], n: [10, 6, 0, 6], w: [0, 6, 0, 0] },
  doors: [{ id: 'd1', wall: 's', at: [3, 0], width: 1.0 }],
  areas: [{ label: 'Room', rect: [1, 1, 9, 5], people: 10 }],
  obstacles: [{ label: 'Table', rect: [4, 2, 6, 3] }, { label: 'Cupboard', rect: [8, 4, 9, 5] }],
});

const xy = (p: Part) => { const o: { x: number; y: number; z: number }[] = []; for (let k = 0; k < p.positions.length; k += 3) o.push({ x: p.positions[k]!, y: p.positions[k + 1]!, z: p.positions[k + 2]! }); return o; };

describe('the plan in 3-D (RES-17, A1)', () => {
  it('triangulates a non-convex outline into triangles covering its area', () => {
    const L = [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 3 }, { x: 3, y: 3 }, { x: 3, y: 6 }, { x: 0, y: 6 }];
    const t = triangulate(L);
    expect(t.length).toBe(3 * (L.length - 2));
    let a = 0;
    for (let k = 0; k < t.length; k += 3) {
      const [p, q, r] = [L[t[k]!]!, L[t[k + 1]!]!, L[t[k + 2]!]!];
      a += ((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)) / 2;
    }
    expect(a).toBeCloseTo(27, 9);
  });

  it('one wall part per wall, as tall as the level, with the floor area of the 2-D outline', () => {
    const plan = room();
    const m = buildModel(plan);
    expect(m.parts.filter((p) => p.kind === 'wall').map((p) => p.id).sort()).toEqual(['e', 'n', 's', 'w']);
    expect(m.max.z).toBeCloseTo(DEFAULTS.levelHeightM, 9);
    expect(m.min.z).toBeCloseTo(0, 9);
    expect(m.assumed.levelHeight).toBe(true);
    const floor = m.parts.find((p) => p.kind === 'floor')!;
    expect(upFacingArea(floor, 0)).toBeCloseTo(polygonArea(plan.buildingPerimeterWorld), 9);
    expect(m.levels[0]!.floorAreaM2).toBeCloseTo(polygonArea(plan.buildingPerimeterWorld), 9);
  });

  it('the stored level height is used when there is one', () => {
    const plan = { ...room(), container: { buildingId: 'b', buildingName: 'B', levelId: 'l', levelName: 'Ground', elevationM: 0, heightM: 3.4 } };
    const m = buildModel(plan);
    expect(m.max.z).toBeCloseTo(3.4, 9);
    expect(m.assumed.levelHeight).toBe(false);
  });

  it('a door is cut out of its wall where the plan has it, full width, from the floor to its head', () => {
    const plan = room();
    const door = plan.doors[0]!;
    const m = buildModel(plan);
    const o = m.openings.find((x) => x.id === 'd1')!;
    expect(o.kind).toBe('door');
    expect(o.wallId).toBe('s');
    expect(o.widthM).toBeCloseTo(1.0, 9);
    expect((o.a.x + o.b.x) / 2).toBeCloseTo((door.startWorld.x + door.endWorld.x) / 2, 9);
    expect(o.sillM).toBe(0);
    expect(o.headM).toBeCloseTo(DEFAULTS.doorHeadM, 9);
    // the wall's volume is its solid box less the hole
    const s = m.parts.find((p) => p.kind === 'wall' && p.id === 's')!;
    const t = SIM.wallThicknessM, H = DEFAULTS.levelHeightM;
    expect(meshVolume(s)).toBeCloseTo(10 * t * H - 1.0 * t * DEFAULTS.doorHeadM, 6);
    // and nothing of the wall stands in the doorway below the head
    const inHole = xy(s).filter((p) => p.x > o.a.x + 1e-6 && p.x < o.b.x - 1e-6 && p.z < o.headM - 1e-6);
    expect(inHole).toEqual([]);
    // a wall with no opening is a whole box
    const e = m.parts.find((p) => p.kind === 'wall' && p.id === 'e')!;
    expect(meshVolume(e)).toBeCloseTo(6 * t * H, 6);
  });

  it('a window keeps its recorded sill, and the wall stands below and above it', () => {
    const plan = room();
    plan.windows = [{ id: 'w1', wallId: 'n', startWorld: { x: 7, y: 6 }, endWorld: { x: 5, y: 6 }, widthM: 2, sillM: 1.1 }];
    const m = buildModel(plan);
    const o = m.openings.find((x) => x.id === 'w1')!;
    expect(o.sillM).toBeCloseTo(1.1, 9);
    expect(o.headM).toBeCloseTo(DEFAULTS.windowHeadM, 9);
    const n = m.parts.find((p) => p.kind === 'wall' && p.id === 'n')!;
    const t = SIM.wallThicknessM, H = DEFAULTS.levelHeightM;
    expect(meshVolume(n)).toBeCloseTo(10 * t * H - 2 * t * (DEFAULTS.windowHeadM - 1.1), 6);
    expect(m.assumed.windowSills).toBe(false);
    plan.windows[0]!.sillM = undefined;
    const m2 = buildModel(plan);
    expect(m2.openings.find((x) => x.id === 'w1')!.sillM).toBeCloseTo(DEFAULTS.windowSillM, 9);
    expect(m2.assumed.windowSills).toBe(true);
  });

  it('in a room lower than a door, the opening stops below the ceiling', () => {
    const plan = { ...room(), container: { buildingId: 'b', buildingName: 'B', levelId: 'l', levelName: 'G', elevationM: 0, heightM: 2.0 } };
    expect(buildModel(plan).openings[0]!.headM).toBeCloseTo(2.0 - DEFAULTS.headClearM, 9);
  });

  it('furniture is a box over its outline, at a height chosen from its label', () => {
    const m = buildModel(room());
    const f = m.parts.filter((p) => p.kind === 'furniture');
    expect(f).toHaveLength(2);
    expect(Math.max(...xy(f[0]!).map((p) => p.z))).toBeCloseTo(0.75, 9);
    expect(Math.max(...xy(f[1]!).map((p) => p.z))).toBeCloseTo(1.8, 9);
    expect(meshVolume(f[0]!)).toBeCloseTo(2 * 1 * 0.75, 9);
    expect(furnitureHeight('Pillar', 3)).toBe(3);
    expect(m.assumed.furniture).toBe(true);
  });

  it('stairs rise one storey along their longer side, ramps 1 in 12', () => {
    const plan = room();
    plan.zones = [
      { id: 'st', kind: 'stairs', label: 'Stairs', polygonWorld: [{ x: 1, y: 1 }, { x: 5, y: 1 }, { x: 5, y: 2.2 }, { x: 1, y: 2.2 }], speedFactor: 0.5 },
      { id: 'rp', kind: 'ramp', label: 'Ramp', polygonWorld: [{ x: 6, y: 1 }, { x: 7, y: 1 }, { x: 7, y: 4.6 }, { x: 6, y: 4.6 }], speedFactor: 0.8 },
    ];
    const m = buildModel(plan);
    const st = xy(m.parts.find((p) => p.id === 'st')!);
    // highest at the far end in x, floor level at the near end
    expect(Math.max(...st.filter((p) => p.x === 5).map((p) => p.z))).toBeCloseTo(DEFAULTS.levelHeightM, 9);
    expect(Math.max(...st.filter((p) => p.x === 1).map((p) => p.z))).toBeCloseTo(0, 9);
    const rp = xy(m.parts.find((p) => p.id === 'rp')!);
    expect(Math.max(...rp.map((p) => p.z))).toBeCloseTo(3.6 / 12, 9);
    expect(Math.max(...rp.filter((p) => p.y === 1).map((p) => p.z))).toBeCloseTo(0, 9);
  });

  it('levels stack by elevation', () => {
    const a = room(), b = room();
    const m = buildModel([{ plan: a, elevationM: 0, name: 'Ground' }, { plan: b, elevationM: 3.2, name: 'First' }]);
    expect(m.levels.map((l) => l.elevationM)).toEqual([0, 3.2]);
    expect(m.parts.filter((p) => p.kind === 'wall' && p.level === 1)).toHaveLength(4);
    expect(m.max.z).toBeCloseTo(3.2 + DEFAULTS.levelHeightM, 9);
    const f1 = m.parts.find((p) => p.kind === 'floor' && p.level === 1)!;
    expect(upFacingArea(f1, 3.2)).toBeCloseTo(polygonArea(b.buildingPerimeterWorld), 9);
  });

  for (const t of TEMPLATES) {
    it(`${t.name}: every wall, door and window drawn, the floor area as in 2-D, and the plan untouched`, () => {
      const plan = t.build();
      const before = JSON.stringify(plan);
      const hash = planHash(plan);
      const m = buildModel(plan);
      expect(JSON.stringify(plan)).toBe(before);
      expect(planHash(plan)).toBe(hash);
      expect(new Set(m.parts.filter((p) => p.kind === 'wall').map((p) => p.id))).toEqual(new Set((plan.wallSegments ?? []).map((s) => s.id)));
      expect(m.openings.filter((o) => o.kind === 'door').map((o) => o.id).sort()).toEqual(plan.doors.map((d) => d.id).sort());
      expect(m.openings.filter((o) => o.kind === 'door').every((o) => Math.abs(Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y) - o.widthM) < 1e-6)).toBe(true);
      const floor = m.parts.find((p) => p.kind === 'floor')!;
      expect(upFacingArea(floor, 0)).toBeCloseTo(polygonArea(plan.buildingPerimeterWorld), 6);
      // every wall is closed and its volume is its solid less its openings
      const t0 = SIM.wallThicknessM, H = DEFAULTS.levelHeightM;
      let solid = 0, holes = 0, vol = 0;
      for (const s of plan.wallSegments ?? []) solid += Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) * (s.thicknessM ?? t0) * H;
      for (const o of m.openings) holes += o.widthM * t0 * (o.headM - o.sillM);
      for (const p of m.parts) if (p.kind === 'wall') vol += meshVolume(p);
      expect(vol).toBeCloseTo(solid - holes, 4);
    });
  }
});
