import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { NumberField } from '../editor/Bars';
import { useHistory } from '../editor/history';
import { useApp } from '../store';
import type { Plan } from '../types';
import { DEFAULTS } from '../view3d/geometry';
import { addBlock, BLOCKS, copyFurniture, furnitureSize, moveFurniture, raiseFurniture, removePicked, sizeFurniture, turnFurniture, type Edit } from '../view3d/layout';
import type { Picked } from '../view3d/LayoutBar';
import type { Scene3DHandle } from '../view3d/Scene3D';
import { useViewMode, View3D, ViewSwitch } from '../view3d/View3D';
import { CEILING, withCeiling } from './corner/model';
import { FlowNext, FlowTop } from './Flow';
import { FurnishPlan, type FurnishPlanHandle } from './FurnishPlan';
import { FurnitureIcon } from './FurnitureIcon';

/**
 * The step after a scan: the furniture and the ceiling. The 2-D and the 3-D view show and change the same plan through
 * the same functions (view3d/layout.ts), and what is chosen in one stays chosen in the other.
 */
export function Furnish() {
  const nav = useNavigate();
  const plan = useApp((s) => s.plan);
  const hydrated = useApp((s) => s.hydrated);
  const setPlanStore = useApp((s) => s.setPlan);
  const patchPlan = useApp((s) => s.patchPlan);
  const [view, setView] = useViewMode('2d');
  const [picked, setPicked] = useState<Picked | null>(null);
  const [sizing, setSizing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const flat = useRef<FurnishPlanHandle>(null);
  const scene = useRef<Scene3DHandle>(null);
  const planRef = useRef(plan);
  planRef.current = plan;
  const history = useHistory(useCallback(() => planRef.current, []), useCallback((p: Plan) => setPlanStore({ ...p, updatedAt: Date.now() }), [setPlanStore]));
  const { push } = history;
  const edit = useCallback((fn: (p: Plan) => Plan, label: string, key?: string) => {
    if (!planRef.current) return;
    push(planRef.current, label, key);
    patchPlan(fn);
  }, [push, patchPlan]);
  const run = (fn: (p: Plan) => Edit, label: string, key?: string) => {
    if (!planRef.current) return;
    const r = fn(planRef.current);
    if ('problem' in r) { setNote(r.problem); return; }
    setNote(null);
    edit(() => r.plan, label, key);
    if (r.pick) setPicked({ ...r.pick, level: 0 });
  };
  const pick = (p: Picked | null) => { setPicked(p); setNote(null); if (p?.id !== picked?.id) setSizing(false); };

  useEffect(() => { if (hydrated && !plan) nav('/scan', { replace: true }); }, [hydrated, plan, nav]);

  // the slider moves freely; the building is redrawn when it rests
  const ceiling = plan?.container?.heightM ?? DEFAULTS.levelHeightM;
  const [height, setHeight] = useState(ceiling);
  useEffect(() => setHeight(ceiling), [ceiling]);
  useEffect(() => {
    if (Math.abs(height - ceiling) < 1e-6) return;
    const t = window.setTimeout(() => edit((p) => withCeiling(p, height), 'Change ceiling height', 'ceiling'), 140);
    return () => window.clearTimeout(t);
  }, [height, ceiling, edit]);

  const id = picked?.id ?? '';
  const piece = plan && picked ? furnitureSize(plan, id) : null;
  const remove = () => { run((p) => removePicked(p, 'furniture', id), 'Delete furniture'); setPicked(null); setSizing(false); };
  const undo = () => { history.back(); setNote(null); };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest('input, select, textarea')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) history.forward(); else undo(); }
      else if (!piece) return;
      else if (e.key === 'Escape') pick(null);
      else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(); }
      else if (view === '2d' && e.key.startsWith('Arrow')) {
        e.preventDefault();
        const [dx, dy] = { ArrowLeft: [-0.1, 0], ArrowRight: [0.1, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] }[e.key] as [number, number];
        run((p) => moveFurniture(p, id, dx, dy), 'Move furniture', `nudge:${id}`);
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  if (!plan) return null;
  const plan2d = <FurnishPlan ref={flat} plan={plan} picked={piece ? id : null} pick={(f) => pick(f ? { kind: 'furniture', id: f, level: 0 } : null)} run={run} />;
  const step = (d: number) => setHeight((h) => Math.round(Math.min(CEILING.maxM, Math.max(CEILING.minM, h + d)) * 10) / 10);
  const middle = () => (view === '3d' ? scene.current?.centre() : null) ?? flat.current?.centre() ?? { x: 0, y: 0 };
  return (
    <div className="screen flow furnish" data-testid="furnish">
      <FlowTop step={0} back={() => nav('/scan')}>
        <button className="btn small" disabled={!history.canUndo} onClick={undo} data-testid="furnish-undo">Undo</button>
      </FlowTop>
      <div className="flow-body">
        <div className="flow-view">
          <div className="flow-switch"><ViewSwitch mode={view} onChange={setView} testId="furnish-view" /></div>
          {view === '3d' ? <View3D plan={plan} sceneRef={scene} furnish={{ picked: piece ? picked : null, pick, run }} ariaLabel="The room in 3-D" fallback={plan2d} /> : plan2d}
          {note ? <p className="toast" role="alert" data-testid="furnish-note">{note}</p> : null}
        </div>
        <div className="furnish-tray">
          {piece ? (
            <div className="tray-row piece" role="group" aria-label={piece.label} data-testid="piece">
              {sizing ? (
                <>
                  <NumberField label="Width" unit="m" value={piece.w} min={0.1} max={50} onSet={(w) => run((p) => sizeFurniture(p, id, w, piece.d), 'Change furniture size')} testId="piece-w" />
                  <NumberField label="Depth" unit="m" value={piece.d} min={0.1} max={50} onSet={(d) => run((p) => sizeFurniture(p, id, piece.w, d), 'Change furniture size')} testId="piece-d" />
                  <NumberField label="Height" unit="m" value={piece.h} min={0.1} max={10} onSet={(h) => run((p) => raiseFurniture(p, id, h - piece.h), 'Change furniture height')} testId="piece-h" />
                </>
              ) : (
                <>
                  <button className="btn small" onClick={() => run((p) => turnFurniture(p, id, 45), 'Turn furniture', `turn:${id}`)} data-testid="piece-turn">Turn</button>
                  <button className="btn small" onClick={() => setSizing(true)} data-testid="piece-size">Size</button>
                  <button className="btn small" onClick={() => run((p) => copyFurniture(p, id), 'Copy furniture')} data-testid="piece-copy">Copy</button>
                  <button className="btn small" onClick={remove} data-testid="piece-delete">Delete</button>
                </>
              )}
              <button className="btn small" onClick={() => (sizing ? setSizing(false) : pick(null))} data-testid="piece-done">Done</button>
            </div>
          ) : (
            <div className="tray-row">
              <label htmlFor="ceiling">Ceiling</label>
              <button className="btn small step" onClick={() => step(-CEILING.stepM)} aria-label="Lower the ceiling">−</button>
              <input id="ceiling" type="range" min={CEILING.minM} max={Math.max(6, Math.ceil(height))} step={CEILING.stepM} value={height} onChange={(e) => setHeight(Number(e.target.value))} data-testid="ceiling" />
              <button className="btn small step" onClick={() => step(CEILING.stepM)} aria-label="Raise the ceiling">+</button>
              <output data-testid="ceiling-value">{height.toFixed(1)} m</output>
            </div>
          )}
          <div className="furn-tiles" role="group" aria-label="Add furniture">
            {BLOCKS.map((b) => (
              <button key={b.label} type="button" className="furn-tile" onClick={() => { setSizing(false); run((p) => addBlock(p, b, middle()), `Add ${b.label.toLowerCase()}`); }} title={`${b.w} × ${b.d} m`} data-testid={`add-${b.label.toLowerCase()}`}>
                <FurnitureIcon label={b.label} />{b.label}
              </button>
            ))}
          </div>
          <FlowNext label="Continue to people and hazards" go={() => nav('/scan/mark')} />
        </div>
      </div>
    </div>
  );
}
