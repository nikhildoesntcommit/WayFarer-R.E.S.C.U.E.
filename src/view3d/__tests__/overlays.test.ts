import { describe, expect, it } from 'vitest';
import { areaRoutes, descend, nearestWalkable, smokeAt } from '../overlays';
import { TEMPLATES } from '../../templates/catalogue';
import { runMonteCarloSync } from '../../engine/pipeline';
import { buildModel } from '../geometry';

describe('results drawn in 3-D (RES-17, A5)', () => {
  // a 5 x 4 floor, one blocked cell, the exit at the bottom-left corner: T = distance in cells
  const g = { rows: 4, cols: 5, metresPerCell: 1, originX: 0, originY: 0, walk: new Uint8Array(20).fill(1) };
  g.walk[1 * 5 + 1] = 0;
  const T = new Float32Array(20).map((_, i) => Math.hypot(i % 5, Math.floor(i / 5)));
  T[6] = Infinity;

  it('descends the field to the exit, never through a blocked cell', () => {
    const path = descend(T, g, 3 * 5 + 4, 1);
    expect(path[0]).toEqual({ x: 4.5, y: 3.5 });
    expect(path[path.length - 1]).toEqual({ x: 0.5, y: 0.5 });
    expect(path.some((p) => p.x === 1.5 && p.y === 1.5)).toBe(false);
    for (let k = 1; k < path.length; k++) expect(Math.hypot(path[k]!.x - path[k - 1]!.x, path[k]!.y - path[k - 1]!.y)).toBeLessThanOrEqual(Math.SQRT2 + 1e-9);
  });

  it('starts from the nearest floor when the point is on a blocked cell', () => {
    expect(nearestWalkable(g, { x: 1.5, y: 1.5 })).not.toBe(6);
    expect(g.walk[nearestWalkable(g, { x: 1.5, y: 1.5 })]).toBe(1);
  });

  it('each people area gets a route ending at the exit its people used most; the result is not changed by drawing it', () => {
    const plan = TEMPLATES.find((t) => t.id === 'classroom-block')!.build();
    const a = runMonteCarloSync(plan, 4, plan.masterSeed).result;
    const routes = areaRoutes(plan, a);
    expect(routes.length).toBe(plan.clusters.filter((c) => c.people > 0).length);
    for (const r of routes) {
      const share = a.clusterExitShare![r.from]!;
      expect(share[r.exitId]).toBe(Math.max(...Object.values(share)));
      const door = plan.doors.find((d) => d.id === r.exitId)!;
      const mid = { x: (door.startWorld.x + door.endWorld.x) / 2, y: (door.startWorld.y + door.endWorld.y) / 2 };
      const end = r.points[r.points.length - 1]!;
      expect(Math.hypot(end.x - mid.x, end.y - mid.y)).toBeLessThan(1.5);
    }
    smokeAt(plan, 100);
    buildModel(plan);
    const b = runMonteCarloSync(plan, 4, plan.masterSeed).result;
    expect(Array.from(b.completionTimes)).toEqual(Array.from(a.completionTimes));
    expect([b.p50, b.p95, b.mean]).toEqual([a.p50, a.p95, a.mean]);
  });

  it('smoke: none without a fire; with one, it spreads over time from the fire', () => {
    const plan = TEMPLATES.find((t) => t.id === 'classroom-block')!.build();
    expect(smokeAt(plan, 300)).toBeNull();
    const fire = { ...plan, hazards: [...plan.hazards, { id: 'f', kind: 'fire_origin' as const, polygonWorld: [{ x: 5, y: 3 }, { x: 5.5, y: 3 }, { x: 5.5, y: 3.5 }, { x: 5, y: 3.5 }], activeAtSeconds: 0 }] };
    const early = smokeAt(fire, 20)!, late = smokeAt(fire, 300)!;
    expect(early.cells).toBeGreaterThan(0);
    expect(late.cells).toBeGreaterThan(early.cells);
    for (const s of early.sheets) {
      const l = late.sheets.find((q) => q.space === s.space)!;
      expect(l.heightM).toBeLessThan(s.heightM);
      for (let i = 0; i < s.reached.length; i++) if (s.reached[i]) expect(l.reached[i]).toBe(1);
    }
  });
});
