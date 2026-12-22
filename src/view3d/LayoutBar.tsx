/** The 3-D layout's controls: what can be added, or done to the thing picked. Every one is a function in layout.ts. */
import { useState } from 'react';
import type { Plan, WorldPoint } from '../types';
import type { PickKind } from './inspect';
import { addBlock, BLOCKS, copyFurniture, doorAt, firstRoom, moveDoor, raiseFurniture, removePicked, roomOnWall, turnFurniture, type Edit } from './layout';

export interface Picked { kind: PickKind; id: string; level: number; at?: WorldPoint }

export function LayoutBar({ plan, picked, centre, run }: {
  plan: Plan; picked: Picked | null; centre: () => WorldPoint; run: (fn: (p: Plan) => Edit, label: string, key?: string) => void;
}) {
  const [w, setW] = useState('6');
  const [d, setD] = useState('5');
  const [block, setBlock] = useState(0);
  const num = (s: string) => Number(s.replace(',', '.'));
  const act = (label: string, testId: string, fn: (p: Plan) => Edit, name = label, key?: string, main = false) => (
    <button className={`btn ${main ? 'primary' : 'small'}`} data-testid={testId} onClick={() => run(fn, name, key)}>{label}</button>
  );
  const size = (label: string, v: string, set: (s: string) => void, testId: string) => (
    <label className="inline">{label} <input className="layout-num" value={v} inputMode="decimal" onChange={(e) => set(e.target.value)} data-testid={testId} /> m</label>
  );
  if (!(plan.wallSegments ?? []).length) {
    return <div className="layout-bar" data-testid="layout-bar">{size('Width', w, setW, 'layout-w')}{size('Depth', d, setD, 'layout-d')}{act('Add room', 'layout-room', (p) => firstRoom(p, num(w), num(d)), 'Add room', undefined, true)}</div>;
  }
  const id = picked?.id ?? '';
  const door = picked?.kind === 'door' ? plan.doors.find((x) => x.id === id) : undefined;
  return (
    <div className="layout-bar" data-testid="layout-bar">
      {picked?.kind === 'wall' ? (
        <>
          {act('Door here', 'layout-door', (p) => doorAt(p, id, picked.at ?? { x: 0, y: 0 }), 'Add door')}
          {act('Room beyond', 'layout-room-on', (p) => roomOnWall(p, id, num(d)), 'Add room')}{size('depth', d, setD, 'layout-d')}
        </>
      ) : door ? (
        <>
          {act('Narrower', 'layout-narrower', (p) => moveDoor(p, id, null, door.widthM - 0.1), 'Change door width', `3d-width:${id}`)}
          {act('Wider', 'layout-wider', (p) => moveDoor(p, id, null, door.widthM + 0.1), 'Change door width', `3d-width:${id}`)}
        </>
      ) : picked?.kind === 'furniture' ? (
        <>
          {act('Turn', 'layout-turn', (p) => turnFurniture(p, id, 15), 'Turn furniture', `3d-turn:${id}`)}
          {act('Lower', 'layout-lower', (p) => raiseFurniture(p, id, -0.1), 'Change furniture height', `3d-height:${id}`)}
          {act('Higher', 'layout-higher', (p) => raiseFurniture(p, id, 0.1), 'Change furniture height', `3d-height:${id}`)}
          {act('Copy', 'layout-copy', (p) => copyFurniture(p, id), 'Copy furniture')}
        </>
      ) : (
        <>
          <select aria-label="Furniture to add" value={block} onChange={(e) => setBlock(Number(e.target.value))} data-testid="layout-block">
            {BLOCKS.map((b, k) => <option key={b.label} value={k}>{b.label}</option>)}
          </select>
          {act('Add', 'layout-add', (p) => addBlock(p, BLOCKS[block]!, centre()), `Add ${BLOCKS[block]!.label.toLowerCase()}`)}
        </>
      )}
      {picked && ['wall', 'door', 'window', 'furniture', 'stairs', 'ramp'].includes(picked.kind) ? act('Delete', 'layout-delete', (p) => removePicked(p, picked.kind, id), `Delete ${picked.kind}`) : null}
    </div>
  );
}
