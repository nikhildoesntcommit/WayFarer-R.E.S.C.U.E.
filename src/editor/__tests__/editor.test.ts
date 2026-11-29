import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { emptyPlan } from '../../draw/tools';
import type { Plan, WorldPoint } from '../../types';
import { makeTools } from '../registry';
import type { Dlg, EditorCtx } from '../types';

/** A context with no screen: the plan lives in a variable, snapping is to the grid, messages and inspectors are recorded. */
function fakeCtx(mode: 'draw' | 'mark' = 'draw') {
  let plan: Plan = emptyPlan('test', 'draw');
  const said: string[] = [];
  const opened: Dlg[] = [];
  let undo = 0;
  const g = (p: WorldPoint) => ({ x: Math.round(p.x * 4) / 4, y: Math.round(p.y * 4) / 4 });
  const ctx: EditorCtx = {
    mode, plan: () => plan, scale: () => 30,
    edit: (fn) => { undo++; plan = fn(plan); }, setPlan: (p) => { plan = p; }, patchPlan: (fn) => { plan = fn(plan); },
    pushUndo: () => { undo++; }, popUndo: () => { undo--; }, say: (m) => said.push(m), open: (d) => opened.push(d), redraw: () => undefined, refresh: () => undefined,
    wallSnap: g, gridSnap: g, gridStep: () => 0.25, setSnap: () => undefined, snapResult: () => null,
    selectedId: () => null, select: () => undefined, selectedIds: () => [], setSelection: () => undefined, setLength: () => undefined,
    areaShape: () => 'rect', setAreaShape: () => undefined, preview: (p) => { plan = p; }, poly: () => [], setPoly: () => undefined,
    submitArea: () => undefined, lastValidation: () => null, removeById: () => undefined,
  };
  return { ctx, get plan() { return plan; }, said, opened, get undo() { return undo; } };
}

describe('the editor is a shell and a set of tools (EDIT-01)', () => {
  it('no file in src/editor is over 400 lines', () => {
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
    for (const f of walk('src/editor').filter((x) => /\.tsx?$/.test(x) && !x.includes('__tests__'))) {
      expect(readFileSync(f, 'utf8').split('\n').length, f).toBeLessThanOrEqual(400);
    }
  });

  it('each step has its tools, each once, each with a hint', () => {
    for (const mode of ['draw', 'mark'] as const) {
      const tools = makeTools(mode);
      expect(new Set(tools.map((t) => t.id)).size).toBe(tools.length);
      const { ctx } = fakeCtx(mode);
      for (const t of tools) expect(t.hint(ctx).length, t.id).toBeGreaterThan(10);
    }
    expect(makeTools('draw').map((t) => t.id)).toEqual(['select', 'wall', 'room', 'door', 'furniture', 'stairs', 'measure', 'notes', 'picture', 'erase', 'calibrate', 'pan']);
    expect(makeTools('mark').map((t) => t.id)).toEqual(['exit', 'area', 'hotspot', 'fire', 'block', 'nogo', 'assembly', 'erase', 'select', 'pan']);
  });

  it('a tool works on its own through the context: the wall tool chains taps into walls, one undo step each', () => {
    const f = fakeCtx();
    const wall = makeTools('draw').find((t) => t.id === 'wall')!;
    const tap = (x: number, y: number) => wall.up!(f.ctx, { w: { x, y }, start: { x, y }, tol: 0.3 });
    tap(0, 0); tap(5, 0); tap(5, 4); tap(5, 4); // the last tap on the same point ends the chain
    expect(f.plan.wallSegments!.map((s) => [s.a.x, s.a.y, s.b.x, s.b.y])).toEqual([[0, 0, 5, 0], [5, 0, 5, 4]]);
    expect(f.undo).toBe(2);
  });

  it('the room tool refuses a box under 1 m and says why; a real box is four walls', () => {
    const f = fakeCtx();
    const room = makeTools('draw').find((t) => t.id === 'room')!;
    room.up!(f.ctx, { w: { x: 0.5, y: 3 }, start: { x: 0, y: 0 }, tol: 0.3 });
    expect(f.said[0]).toMatch(/at least 1 m/);
    room.up!(f.ctx, { w: { x: 6, y: 4 }, start: { x: 0, y: 0 }, tol: 0.3 });
    expect(f.plan.wallSegments!.length).toBe(4);
  });

  it('a box tool for furniture opens the inspector with the box', () => {
    const f = fakeCtx();
    makeTools('draw').find((t) => t.id === 'furniture')!.up!(f.ctx, { w: { x: 3, y: 2 }, start: { x: 1, y: 1 }, tol: 0.3 });
    expect(f.opened[0]?.k).toBe('furniture');
  });
});

describe('two-finger turn in steps (EDIT-19)', () => {
  it('applies whole 15-degree steps and keeps the remainder; nothing selected leaves the view to zoom', async () => {
    const { stepTurner } = await import('../ContextMenu');
    const t = stepTurner(15);
    const steps: number[] = [];
    const on = (_: string[], s: number) => steps.push(s);
    expect(t(10, ['a'], on)).toBe(true);
    expect(steps).toEqual([]);
    t(25, ['a'], on);
    expect(steps).toEqual([15, 15]);
    t(-40, ['a'], on);
    expect(steps).toEqual([15, 15, -15, -15]);
    expect(t(30, [], on)).toBe(false);
  });
});
