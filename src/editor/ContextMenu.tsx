/** EDIT-19. What a held finger (or a right-click) on the plan offers: the actions for the thing under it. */
import type { MouseEvent } from 'react';
import type { Plan, WorldPoint } from '../types';
import { hitTest, objectName } from './hit';
import type { Dlg, EditorMode } from './types';

/** The form for an object, as a tap with Select opens it (objects without one show their numbers in the selection bar). */
export function formFor(p: Plan, id: string): Dlg | null {
  if (p.doors.some((d) => d.id === id)) return { k: 'doorEdit', id };
  if (p.clusters.some((c) => c.id === id)) return { k: 'areaEdit', id };
  if ((p.hotspots ?? []).some((h) => h.id === id)) return { k: 'hotspotEdit', id };
  if ((p.zones ?? []).some((z) => z.id === id)) return { k: 'zoneEdit', id };
  const hz = p.hazards.find((h) => h.id === id);
  return hz ? (hz.kind === 'no_go_zone' ? { k: 'zoneHaz', editId: hz.id } : { k: 'hazTime', hk: hz.kind, editId: hz.id }) : null;
}

/** A two-finger turn applied in whole steps: the remainder waits for the next movement. False when nothing is selected. */
export function stepTurner(stepDeg: number) {
  let left = 0;
  return (deg: number, ids: string[], turn: (ids: string[], step: number) => void): boolean => {
    if (!ids.length) return false;
    left += deg;
    while (Math.abs(left) >= stepDeg) {
      const step = Math.sign(left) * stepDeg;
      left -= step;
      turn(ids, step);
    }
    return true;
  };
}

/** A right-click is the desktop's long press: where on the plan it was, from the canvas's published view. */
export function menuAt(e: MouseEvent<HTMLElement>): MenuState | null {
  e.preventDefault();
  const r = e.currentTarget.getBoundingClientRect();
  const sx = e.clientX - r.left;
  const sy = e.clientY - r.top;
  const v = e.currentTarget.querySelector('canvas')?.dataset.view?.split(',').map(Number);
  return v ? { at: { x: v[0]! + (sx - v[3]! / 2) / v[2]!, y: v[1]! - (sy - v[4]! / 2) / v[2]! }, screen: { x: sx, y: sy } } : null;
}

export interface MenuState { at: WorldPoint; screen: { x: number; y: number } }

export function ContextMenu({ menu, plan, mode, tol, close, select, edit: editObj, remove, duplicate, paste, canPaste, fit }: {
  menu: MenuState; plan: Plan; mode: EditorMode; tol: number; close: () => void;
  select: (id: string) => void; edit: (id: string) => void; remove: (id: string) => void; duplicate: (id: string) => void; paste: () => void; canPaste: boolean; fit: () => void;
}) {
  const h = hitTest(plan, menu.at, tol, mode === 'draw', mode === 'mark');
  const item = (label: string, run: () => void, testId: string) => <li><button className="btn small" data-testid={testId} onClick={() => { run(); close(); }}>{label}</button></li>;
  return (
    <div className="context-menu" role="menu" data-testid="context-menu" style={{ left: menu.screen.x, top: menu.screen.y }} onPointerDown={(e) => e.stopPropagation()}>
      <ul>
        {h ? <>
          <li className="muted small">{objectName(plan, h.id)[0]!.toUpperCase() + objectName(plan, h.id).slice(1)}</li>
          {item('Select', () => select(h.id), 'menu-select')}
          {h.type !== 'wall' ? item('Edit…', () => editObj(h.id), 'menu-edit') : null}
          {h.type === 'obstacle' || h.type === 'zone' || h.type === 'hotspot' ? item('Duplicate', () => duplicate(h.id), 'menu-duplicate') : null}
          {item('Delete', () => remove(h.id), 'menu-delete')}
        </> : <>
          {canPaste ? item('Paste', paste, 'menu-paste') : null}
          {item('Fit the plan', fit, 'menu-fit')}
        </>}
        <li><button className="btn small" onClick={close} data-testid="menu-close">Close</button></li>
      </ul>
    </div>
  );
}
