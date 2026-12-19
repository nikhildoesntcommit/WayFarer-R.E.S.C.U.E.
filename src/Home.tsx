import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { downloadText } from './utils/download';
import { Link, useNavigate } from 'react-router-dom';
import { APP } from './constants';
import { useApp } from './store';
import {
  duplicateAsProject, exportProject, planForUse, importProject, listLibrary, purgeDeleted, renameEntry, savePlanWithMeta, searchProjects, setArchived, softDelete, undoDelete,
  type ProjectEntry,
} from './persistence/library';
import { restoreResult } from './persistence/db';
import { PlanThumb } from './library/PlanThumb';
import { VerifyReport } from './library/VerifyReport';
import { TemplateGallery } from './library/TemplateGallery';
import { startTour } from './tour/tour';
import type { Plan } from './types';
import { loadPlan } from './model/load';

const START = [
  { id: 'scan', kind: 'Building', to: '/scan', cls: 'exit-a', title: 'Scan a space', text: 'Walk round with the phone. Walls, ways out and furniture become a plan in 2D and 3D.' },
  { id: 'draw', kind: 'Building or site', to: '/draw', cls: 'exit-b', title: 'Draw a layout', text: 'Draw the plan from scratch or trace a picture of one.' },
  { id: 'layout', kind: 'Building', to: '/draw?view=3d', cls: 'exit-d', title: '3D layout', text: 'Build it in 3D: add rooms, doors and furniture blocks, and drag them into place.' },
  { id: 'map', kind: 'Region', to: '/map', cls: 'exit-c', title: 'Use the map', text: 'A natural disaster: pick an area, the disaster type and where it began.' },
  { id: 'scout', kind: 'Live room', to: '/scout', cls: 'exit-e', title: 'S.C.O.U.T. live count', text: 'Our doorway sensor counts who walks in and out. See how long the room would take to empty right now, or time a real drill.' },
] as const;

/** Deleted projects stay recoverable for this long before they are removed for good. */
const UNDO_KEEP_MS = 7 * 24 * 3600 * 1000;

const fmtTime = (s: number) => (s < 120 ? `${Math.round(s)} s` : `${(s / 60).toFixed(1)} min`);
const fmtSize = (b: number) => (b < 1024 ? `${b} B` : b < 1024 * 1024 ? `${Math.round(b / 1024)} kB` : `${(b / 1024 / 1024).toFixed(1)} MB`);
const fmtDate = (t: number) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** MODEL-05, PLAT-01: Home is the project library. */
export function Home() {
  const reset = useApp((s) => s.reset);
  const current = useApp((s) => s.plan);
  const hydrated = useApp((s) => s.hydrated);
  const nav = useNavigate();
  const [projects, setProjects] = useState<ProjectEntry[] | null>(null);
  const [query, setQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [undo, setUndo] = useState<{ plans: Plan[]; name: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [imported, setImported] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(() => {
    listLibrary().then(setProjects, () => { setProjects([]); setFailed(true); });
  }, []);
  useEffect(() => {
    if (!hydrated) return;
    purgeDeleted(UNDO_KEEP_MS).catch(() => {}).finally(refresh);
  }, [hydrated, refresh, current?.updatedAt]);

  const shown = useMemo(() => searchProjects((projects ?? []).filter((p) => p.archived === showArchived), query), [projects, query, showArchived]);
  const archivedCount = (projects ?? []).filter((p) => p.archived).length;

  const open = async (stored: Plan) => {
    let plan: Plan;
    try { plan = loadPlan(await planForUse(stored)).plan; } catch { window.alert('This plan could not be read. It is kept in storage untouched.'); return; }
    useApp.setState({ plan, source: plan.source, result: null, findings: [], analysis: null, scenario: null });
    const ok = await restoreResult(plan);
    nav(ok ? '/results' : '/mark');
  };
  const rename = async (p: ProjectEntry) => {
    const name = window.prompt('New name for this project', p.name);
    if (!name || !name.trim()) return;
    const base = p.scenarios[0]!.plan;
    const renamed = await renameEntry(base, name.trim());
    if (current?.id === base.id) useApp.setState({ plan: renamed });
    refresh();
  };
  const duplicate = async (p: ProjectEntry) => {
    const copy = duplicateAsProject(p.scenarios[0]!.plan);
    await savePlanWithMeta(copy, { id: copy.id, projectId: copy.id, scenarioName: 'Base' });
    refresh();
  };
  const remove = async (p: ProjectEntry) => {
    const plans = p.scenarios.map((s) => s.plan);
    for (const pl of plans) await softDelete(pl);
    if (plans.some((pl) => pl.id === current?.id)) reset();
    setUndo({ plans, name: p.name });
    refresh();
  };
  const restore = async () => {
    if (!undo) return;
    for (const pl of undo.plans) await undoDelete(pl);
    setUndo(null);
    refresh();
  };
  const exportFile = async (p: ProjectEntry) => {
    try {
      const { name, bytes } = await exportProject(p.projectId, APP.version);
      downloadText(`${name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'project'}.wayfarer`, bytes, 'application/zip');
    } catch (e) { window.alert(`The project could not be exported: ${e instanceof Error ? e.message : String(e)}`); }
  };
  const importFile = async (f: File) => {
    try {
      const r = await importProject(new Uint8Array(await f.arrayBuffer()));
      setImported(`“${r.name}” added: ${r.scenarios} scenario${r.scenarios === 1 ? '' : 's'} and ${r.results} stored result${r.results === 1 ? '' : 's'}.`);
      refresh();
    } catch (e) { setImported(`The file could not be opened: ${e instanceof Error ? e.message : String(e)}`); }
  };
  const archive = async (p: ProjectEntry, on: boolean) => {
    await setArchived(p.scenarios.map((s) => s.plan), on);
    refresh();
  };

  return (
    <div className="screen-home">
      <header className="brand">
        <div className="brand-row">
          <div>
            <h1>{APP.name}</h1>
            <p>How long does it take to get everyone out?</p>
          </div>
          <nav className="brand-actions" aria-label="Help and settings">
            <Link to="/settings" className="btn" data-testid="open-settings" aria-label="Settings">⚙ Settings</Link>
            <Link to="/help" className="btn" data-testid="open-help" aria-label="Help">? Help</Link>
          </nav>
        </div>
      </header>
      <div className="tape" aria-hidden="true" />
      <main className="page">
        <h2 className="section-title">Start something new</h2>
        <div className="start-grid">
          {START.map((p) => (
            <Link key={p.id} to={p.to} className={`card ${p.cls}`} onClick={() => { if (p.id !== 'scout') reset(); }}>
              <span className="path">{p.kind}</span>
              <h2>{p.title}</h2>
              <p>{p.text}</p>
            </Link>
          ))}
        </div>

        <TemplateGallery />
        <p className="small"><button className="linklike" onClick={startTour} data-testid="home-tour">Take the two-minute guided tour</button> · open an example, run it, read a finding, try a change.</p>

        <div className="library-head">
          <h2 className="section-title">Your projects</h2>
          <button className="btn small" onClick={() => fileRef.current?.click()} data-testid="open-project-file">Open a project file…</button>
          <input ref={fileRef} type="file" accept=".wayfarer,application/zip" hidden data-testid="open-project-input" onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = ''; }} />
          {(projects?.length ?? 0) > 0 ? (
            <input type="search" placeholder="Search projects" aria-label="Search projects" value={query} onChange={(e) => setQuery(e.target.value)} data-testid="library-search" />
          ) : null}
        </div>
        {imported ? <p role="status" data-testid="import-msg">{imported}</p> : null}
        {undo ? (
          <div className="toast" role="status" data-testid="undo-toast">
            “{undo.name}” deleted. <button className="btn small" onClick={restore} data-testid="undo-delete">Undo</button>
          </div>
        ) : null}
        {failed ? <p className="danger" role="alert">This browser is not letting the app read its storage, so saved projects cannot be listed.</p> : null}
        {projects === null ? <p className="muted" role="status">Loading your projects…</p> : null}
        {projects !== null && projects.length === 0 && !failed ? (
          <p className="muted" data-testid="library-empty">Nothing saved yet. Every plan you make is kept here on this device, with its results; nothing is sent anywhere.</p>
        ) : null}
        <ul className="library" data-testid="library">
          {shown.map((p) => {
            const base = p.scenarios[0]!;
            const last = base.meta.lastResult;
            return (
              <li key={p.projectId} className="project" data-testid="project">
                <button className="project-open" onClick={() => open(base.plan)} aria-label={`Open ${p.name}`}>
                  <PlanThumb plan={base.plan} />
                </button>
                <div className="project-body">
                  <h3><button className="linklike" onClick={() => open(base.plan)} data-testid="project-name">{p.name}</button></h3>
                  <p className="muted small">
                    Edited {fmtDate(p.updatedAt)} · {fmtSize(p.sizeBytes)} · {p.scenarios.length} scenario{p.scenarios.length === 1 ? '' : 's'}
                    {base.plan.id === current?.id ? <> · <strong>open now</strong></> : null}
                  </p>
                  <p className="small" data-testid="project-status">
                    {last ? (
                      base.current
                        ? <>Last out by <strong>{fmtTime(last.p95)}</strong> in 95 of 100 trials · {last.runs} trials{last.notOut > 0 ? <span className="danger"> · {last.notOut.toFixed(1)} not out</span> : null}</>
                        : <span className="warn-text">Result out of date: the plan has changed since it was run</span>
                    ) : <span className="muted">Not run yet</span>}
                  </p>
                  <div className="project-actions">
                    <button className="btn small primary" onClick={() => open(base.plan)}>Open</button>
                    <Link className="btn small" to={`/project/${encodeURIComponent(p.projectId)}`} data-testid="project-scenarios">Scenarios</Link>
                    <button className="btn small" onClick={() => rename(p)}>Rename</button>
                    <button className="btn small" onClick={() => duplicate(p)} data-testid="project-duplicate">Duplicate</button>
                    <button className="btn small" onClick={() => exportFile(p)} data-testid="project-export">Export</button>
                    <button className="btn small" onClick={() => archive(p, !p.archived)}>{p.archived ? 'Unarchive' : 'Archive'}</button>
                    <button className="btn small danger" onClick={() => remove(p)} data-testid="project-delete">Delete</button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
        {archivedCount > 0 || showArchived ? (
          <button className="btn small" onClick={() => setShowArchived((v) => !v)}>{showArchived ? 'Show current projects' : `Show archived (${archivedCount})`}</button>
        ) : null}
        <VerifyReport />
      </main>
      <footer className="home-foot" data-testid="home-exhibition">
        <Link to="/help">{APP.exhibition.name}</Link> · {APP.exhibition.subTheme} · {APP.exhibition.school} · by {APP.history.authors}
      </footer>
    </div>
  );
}
