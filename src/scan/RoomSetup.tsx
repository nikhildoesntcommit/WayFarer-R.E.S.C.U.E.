import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { DEFAULT_MIX } from '../components/Dialogs';
import { RESPONSE_PRESETS, type ResponsePreset } from '../constants';
import { newCluster, rebuildPlan } from '../draw/tools';
import { useHistory } from '../editor/history';
import { buildSimContext, sampleAgents } from '../engine/agents';
import { PlanThumb } from '../library/PlanThumb';
import { useApp } from '../store';
import { COLOURS } from '../theme';
import type { Plan } from '../types';
import { SeededRandom } from '../utils/seeds';
import { DEFAULTS } from '../view3d/geometry';
import type { Scene3DHandle } from '../view3d/Scene3D';
import { useViewMode, View3D, ViewSwitch } from '../view3d/View3D';
import { CEILING, defaultPeople, withCeiling } from './corner/model';
import { innerOutline, offsetOutline } from './planBuilder';

/** The plan with this many people: the area there is takes them, or the whole floor if none has been marked. */
export function withPeople(plan: Plan, people: number): Plan {
  const n = Math.min(5000, Math.max(0, Math.round(people)));
  const total = plan.clusters.reduce((s, c) => s + c.people, 0);
  if (plan.clusters.length === 0) {
    if (n === 0) return plan;
    return rebuildPlan({ ...plan, clusters: [{ ...newCluster(1, offsetOutline(innerOutline(plan), -0.45), n, DEFAULT_MIX), label: 'People in the room' }] });
  }
  // several areas keep their shares; the last one takes what rounding leaves
  let left = n;
  return { ...plan, clusters: plan.clusters.map((c, i) => {
    const k = i === plan.clusters.length - 1 ? left : Math.min(left, Math.round(total > 0 ? (n * c.people) / total : n / plan.clusters.length));
    left -= k;
    return { ...c, people: k };
  }) };
}

/** The room after a scan, in 3-D: set the ceiling, put in the furniture, say who is there, and simulate. */
export function RoomSetup() {
  const nav = useNavigate();
  const plan = useApp((s) => s.plan);
  const hydrated = useApp((s) => s.hydrated);
  const setPlanStore = useApp((s) => s.setPlan);
  const patchPlan = useApp((s) => s.patchPlan);
  const [view, setView] = useViewMode('3d');
  const scene = useRef<Scene3DHandle>(null);
  const [ready, setReady] = useState(0);
  const planRef = useRef(plan);
  planRef.current = plan;
  const history = useHistory(useCallback(() => planRef.current, []), useCallback((p: Plan) => setPlanStore({ ...p, updatedAt: Date.now() }), [setPlanStore]));
  const { push } = history;
  const edit = useCallback((fn: (p: Plan) => Plan, label: string, key?: string) => {
    if (!planRef.current) return;
    push(planRef.current, label, key);
    patchPlan(fn);
  }, [push, patchPlan]);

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

  // the people, standing where the first run will start them: they also give the ceiling its scale
  const standing = useMemo(() => {
    if (!plan || plan.clusters.length === 0) return null;
    try {
      const a = sampleAgents(buildSimContext(plan), new SeededRandom(plan.masterSeed));
      return { pos: Float32Array.from(a.flatMap((p) => [p.x, p.y])), status: new Uint8Array(a.length) };
    } catch { return null; }
  }, [plan]);
  useEffect(() => { scene.current?.setPeople(standing ? { ...standing, colour: () => COLOURS.inkSoft, follow: null } : null); }, [standing, ready, view]);

  if (!plan) return null;
  const people = plan.clusters.reduce((s, c) => s + c.people, 0);
  const exits = plan.doors.filter((d) => d.isExit).length;
  const problem = exits === 0 ? 'There is no way out yet. Tap a wall, then Door here.' : people === 0 ? 'Say how many people are in the room.' : null;
  const suggestion = plan.buildingPerimeterWorld.length >= 3 ? defaultPeople(plan.buildingPerimeterWorld) : 0;
  const flat = <div className="setup-flat"><PlanThumb plan={plan} size={320} /></div>;
  const step = (d: number) => setHeight((h) => Math.round(Math.min(CEILING.maxM, Math.max(CEILING.minM, h + d)) * 10) / 10);
  return (
    <div className="screen setup" data-testid="room-setup">
      <header className="topbar">
        <button className="btn small" onClick={() => nav('/scan')}>Scan again</button>
        <input className="setup-name" aria-label="Name of the room" value={plan.name} onChange={(e) => edit((p) => ({ ...p, name: e.target.value }), 'Rename', 'name')} data-testid="setup-name" />
        <button className="btn small" disabled={!history.canUndo} onClick={() => history.back()} data-testid="setup-undo">Undo</button>
      </header>
      <div className="setup-view">
        <div className="setup-switch"><ViewSwitch mode={view} onChange={setView} testId="setup-view" /></div>
        {view === '3d'
          ? <View3D plan={plan} sceneRef={scene} onReady={() => setReady((k) => k + 1)} onEdit={edit} ariaLabel="The room in 3-D" fallback={flat} />
          : flat}
      </div>
      <div className="setup-panel">
        <div className="setup-row">
          <label htmlFor="setup-ceiling">Ceiling</label>
          <button className="btn small step" onClick={() => step(-CEILING.stepM)} aria-label="Lower the ceiling">−</button>
          <input id="setup-ceiling" type="range" min={CEILING.minM} max={Math.max(6, Math.ceil(height))} step={CEILING.stepM} value={height} onChange={(e) => setHeight(Number(e.target.value))} data-testid="setup-ceiling" />
          <button className="btn small step" onClick={() => step(CEILING.stepM)} aria-label="Raise the ceiling">+</button>
          <output data-testid="setup-ceiling-value">{height.toFixed(1)} m</output>
        </div>
        <div className="setup-row">
          <label htmlFor="setup-people">People</label>
          <input id="setup-people" type="number" inputMode="numeric" min={0} max={5000} value={people || ''} placeholder={String(suggestion)} onChange={(e) => edit((p) => withPeople(p, Number(e.target.value) || 0), 'Change people', 'people')} data-testid="setup-people" />
          <label htmlFor="setup-response">They react</label>
          <select id="setup-response" value={plan.response ?? 'typical'} onChange={(e) => edit((p) => ({ ...p, response: e.target.value as ResponsePreset }), 'Change reaction')} data-testid="setup-response">
            {(Object.keys(RESPONSE_PRESETS) as ResponsePreset[]).map((r) => <option key={r} value={r}>{RESPONSE_PRESETS[r].label}</option>)}
          </select>
        </div>
        {problem ? <p className="warn-text" role="status" data-testid="setup-problem">{problem}</p> : null}
        <div className="setup-go">
          <Link to="/mark" className="btn" data-testid="setup-editor">Open in the editor</Link>
          <button className="btn go big" disabled={!!problem} onClick={() => nav('/simulate')} data-testid="setup-simulate">Simulate</button>
        </div>
      </div>
    </div>
  );
}
