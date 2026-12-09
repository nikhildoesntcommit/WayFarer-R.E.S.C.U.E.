import { describe, expect, it } from 'vitest';
import { inspect } from '../inspect';
import { buildModel } from '../geometry';
import { TEMPLATES } from '../../templates/catalogue';

describe('select and inspect in 3-D (RES-17, A7)', () => {
  const plan = TEMPLATES.find((t) => t.id === 'classroom-block')!.build();
  const model = buildModel(plan);

  it('a wall: its length, thickness and height, with the height named as a default when the plan has none', () => {
    const w = plan.wallSegments!.find((s) => s.id === 'o-w')!;
    const r = inspect(plan, model, 'wall', 'o-w')!;
    expect(r.title).toBe('Solid wall');
    expect(r.rows).toContainEqual(['Length', `${Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y).toFixed(2)} m`]);
    expect(r.rows.find((x) => x[0] === 'Height')![1]).toMatch(/^2\.70 m \(drawn: the plan records no height/);
    expect(r.rows.find((x) => x[0] === 'Openings in it')![1]).toBe('exit');
  });

  it('an exit by the name the rest of the app uses, never its internal id; its width as in 2-D', () => {
    const d = plan.doors.find((x) => x.id === 'exit-west')!;
    const r = inspect(plan, model, 'door', 'exit-west')!;
    expect(r.title).toMatch(/^Exit [A-Z]$/);
    expect(r.rows).toContainEqual(['Clear width', `${d.widthM.toFixed(2)} m`]);
    expect(JSON.stringify(r)).not.toContain('exit-west');
    expect(r.rows.find((x) => x[0] === 'Height drawn')![1]).toContain('records no door height');
  });

  it('furniture says its height is a guess; the floor gives the outline area', () => {
    const p = TEMPLATES.find((t) => t.id === 'clinic')!.build();
    const md = buildModel(p);
    const f = md.parts.find((x) => x.kind === 'furniture');
    if (f) expect(inspect(p, md, 'furniture', f.id)!.rows.find((x) => x[0] === 'Height drawn')![1]).toContain('a guess');
    expect(inspect(plan, model, 'floor', 'floor')!.rows[0]![1]).toBe(`${model.levels[0]!.floorAreaM2.toFixed(1)} m²`);
  });

  it('nothing for an id the plan does not have; the plan is not changed', () => {
    const before = JSON.stringify(plan);
    expect(inspect(plan, model, 'wall', 'nope')).toBeNull();
    expect(inspect(plan, model, 'door', 'nope')).toBeNull();
    expect(JSON.stringify(plan)).toBe(before);
  });
});
