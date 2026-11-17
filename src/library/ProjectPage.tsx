import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { startMonteCarlo } from '../engine/montecarlo';
import { plannedRuns } from '../engine/pipeline';
import { loadPlan } from '../model/load';
import { restoreResult } from '../persistence/db';
import { duplicateAsScenario, listLibrary, planForUse, renameEntry, savePlanWithMeta, softDelete, storeResult, type ProjectEntry, type ScenarioEntry } from '../persistence/library';
import { useApp } from '../store';
import type { Plan } from '../types';
import { PlanThumb } from './PlanThumb';

const fmtT = (s: number) => (!Number.isFinite(s) ? '—' : s < 120 ? `${Math.round(s)} s` : `${(s / 60).toFixed(1)} min`);

/** RES-08: named scenarios of one project, run unattended, tabulated, and picked two at a time for comparison. */
export function ProjectPage() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const hydrated = useApp((s) => s.hydrated);
  const [project, setProject] = useState<ProjectEntry | null | undefined>(undefined);
  const [picked, setPicked] = useState<string[]>([]);
  const [batch, setBatch] = useState<{ done: number; total: number; current: string; progress: number } | null>(null);
  const cancel = useRef<(() => void) | null>(null);

  const refresh = useCallback(() => listLibrary().then((all) => setProject(all.find((p) => p.projectId === id) ?? null), () => setProject(null)), [id]);
  useEffect(() => { if (hydrated) refresh(); }, [hydrated, refresh]);
  useEffect(() => () => cancel.current?.(), []);

  if (project === undefined) return <div className="page"><p className="muted" role="status">Loading…</p></div>;
  if (project === null) return <div className="page"><p>This project is not in the library.</p><Link className="btn" to="/">Back to the library</Link></div>;

  const open = async (s: ScenarioEntry) => {
    const plan = loadPlan(await planForUse(s.plan)).plan;
    useApp.setState({ plan, source: plan.source, result: null, findings: [], analysis: null, scenario: null });
    nav((await restoreResult(plan)) ? '/results' : '/mark');
  };
  const add = async (from: ScenarioEntry) => {
    const name = window.prompt('Name of the new scenario (for example "East stair closed", "Exam day")', `${from.meta.scenarioName} (variant)`);
    if (!name || !name.trim()) return;
    const copy = duplicateAsScenario(from.plan);
    await savePlanWithMeta(copy, { id: copy.id, projectId: project.projectId, scenarioName: name.trim().slice(0, 80) });
    refresh();
  };
  const rename = async (s: ScenarioEntry) => {
    const name = window.prompt('New name for this scenario', s.meta.scenarioName);
    if (!name || !name.trim()) return;
    await renameEntry(s.plan, s.plan.name, name.trim());
    refresh();
  };
  const remove = async (s: ScenarioEntry) => {
    if (s.plan.id === project.projectId) return; // the base is deleted with the project, from the library
    if (!window.confirm(`Delete the scenario "${s.meta.scenarioName}"? It can be recovered for a week from the library's undo.`)) return;
    await softDelete(s.plan);
    refresh();
  };

  /** Run every scenario whose result is missing or out of date, one after another, with the converged trial rule. */
  const runAll = async () => {
    const todo = project.scenarios.filter((s) => !s.current);
    let stopped = false;
    cancel.current = () => { stopped = true; };
    for (let k = 0; k < todo.length && !stopped; k++) {
      const s = todo[k]!;
      const plan: Plan = loadPlan(await planForUse(s.plan)).plan;
      setBatch({ done: k, total: todo.length, current: s.meta.scenarioName, progress: 0 });
      const h = startMonteCarlo(plan, plannedRuns(plan), plan.masterSeed, (p) => setBatch((b) => (b ? { ...b, progress: p.completed / Math.max(1, p.total) } : b)), undefined, { converge: true });
      cancel.current = () => { stopped = true; h.cancel(); };
      try {
        const { result } = await h.promise;
        await storeResult(plan, result);
      } catch {
        if (stopped) break;
      }
    }
    cancel.current = null;
    setBatch(null);
    refresh();
  };

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p.slice(-1), id]));
  const pickedResults = picked.map((pid) => project.scenarios.find((s) => s.plan.id === pid)?.meta.lastResult?.id).filter((x): x is string => !!x);

  return (
    <div className="screen">
      <header className="topbar">
        <Link className="btn small" to="/">← Library</Link>
        <h2>{project.name}: scenarios</h2>
        <button className="btn primary" disabled={!!batch || project.scenarios.every((s) => s.current)} onClick={runAll} data-testid="run-all">Run all out of date</button>
      </header>
      <main className="page wide">
        <p className="muted">
          Each scenario is a complete copy of the plan that you change in one respect. All scenarios of a project use the same seed, so trial 7 of one
          has the same people with the same reactions as trial 7 of another, and a comparison shows the effect of the change, not luck.
        </p>
        {batch ? (
          <div className="panel" role="status" data-testid="batch">
            Running “{batch.current}” ({batch.done + 1} of {batch.total})… {Math.round(batch.progress * 100)} %
            <button className="btn small" onClick={() => cancel.current?.()}>Stop</button>
          </div>
        ) : null}
        <div className="table-scroll">
          <table className="data scenarios" data-testid="scenario-matrix">
            <thead>
              <tr>
                <th scope="col">Compare</th><th scope="col">Scenario</th><th scope="col">Last out (95 of 100)</th><th scope="col">Median</th>
                <th scope="col">Not out per trial</th><th scope="col">Trials</th><th scope="col">Result</th><th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {project.scenarios.map((s) => {
                const r = s.meta.lastResult;
                return (
                  <tr key={s.plan.id} data-testid="scenario-row">
                    <td><input type="checkbox" aria-label={`Compare ${s.meta.scenarioName}`} disabled={!r} checked={picked.includes(s.plan.id)} onChange={() => toggle(s.plan.id)} /></td>
                    <th scope="row"><span className="scenario-name"><PlanThumb plan={s.plan} size={40} /> {s.meta.scenarioName}</span></th>
                    <td className="n">{r ? fmtT(r.p95) : '—'}</td>
                    <td className="n">{r ? fmtT(r.p50) : '—'}</td>
                    <td className={`n ${r && r.notOut > 0 ? 'danger' : ''}`}>{r ? r.notOut.toFixed(1) : '—'}</td>
                    <td className="n">{r ? r.runs : '—'}</td>
                    <td>{!r ? <span className="muted">not run</span> : s.current ? 'current' : <span className="warn-text">out of date</span>}</td>
                    <td>
                      <button className="btn small" onClick={() => open(s)}>Open</button>{' '}
                      <button className="btn small" onClick={() => add(s)} data-testid="add-scenario">Copy as new</button>{' '}
                      <button className="btn small" onClick={() => rename(s)}>Rename</button>{' '}
                      {s.plan.id !== project.projectId ? <button className="btn small danger" onClick={() => remove(s)}>Delete</button> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p>
          <button
            className="btn primary" disabled={pickedResults.length !== 2} data-testid="compare"
            onClick={() => nav(`/compare?a=${encodeURIComponent(pickedResults[0]!)}&b=${encodeURIComponent(pickedResults[1]!)}`)}
          >Compare the two ticked</button>{' '}
          <span className="muted small">Tick two scenarios that have results. Results that are out of date can be compared but are marked so.</span>
        </p>
      </main>
    </div>
  );
}
