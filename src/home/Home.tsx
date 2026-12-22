import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PlanThumb } from '../library/PlanThumb';
import { loadPlan } from '../model/load';
import { restoreResult } from '../persistence/db';
import { listLibrary, planForUse, withoutCopies, type ProjectEntry } from '../persistence/library';
import { Icon } from '../shell/AppShell';
import { useApp } from '../store';
import type { Plan } from '../types';
import { BehindTheNumbers } from './BehindTheNumbers';

const fmtTime = (s: number) => (s < 120 ? `${Math.round(s)} s` : `${(s / 60).toFixed(1)} min`);

const START = [
  { to: '/scan', icon: 'scan', title: 'Scan a room', text: "Measure it with a phone's camera", testid: 'home-scan' },
  { to: '/draw?new=1', icon: 'plans', title: 'Draw a layout', text: 'Walls and doors, or trace a picture', testid: 'tile-draw' },
  { to: '/draw?new=1&view=3d', icon: 'layout', title: '3D layout', text: 'Build from sizes you know', testid: 'tile-layout' },
  { to: '/map', icon: 'map', title: 'Disaster map of India', text: 'Cyclone, flood or earthquake', testid: 'tile-map' },
] as const;

/** Home: a piece of the mathematics behind the app, the ways to start a plan, and the last few plans. The full library is under Plans. */
export function Home() {
  const reset = useApp((s) => s.reset);
  const hydrated = useApp((s) => s.hydrated);
  const nav = useNavigate();
  const [recent, setRecent] = useState<ProjectEntry[] | null>(null);
  useEffect(() => {
    if (!hydrated) return;
    listLibrary().then((l) => setRecent(withoutCopies(l.filter((p) => !p.archived)).slice(0, 4)), () => setRecent([]));
  }, [hydrated]);

  const open = async (stored: Plan) => {
    let plan: Plan;
    try { plan = loadPlan(await planForUse(stored)).plan; } catch { window.alert('This plan could not be read. It is kept in storage untouched.'); return; }
    useApp.setState({ plan, source: plan.source, result: null, findings: [], analysis: null, scenario: null });
    const ok = await restoreResult(plan);
    nav(ok ? '/results' : '/mark');
  };

  return (
    <div className="home" data-testid="home">
      <div className="home-inner">
        <div className="home-top">
          <span className="brandline"><img className="logo-mark" src={`${import.meta.env.BASE_URL}wayfarer.svg`} alt="" />WayFarer R.E.S.C.U.E.</span>
          <span className="home-tools">
            <Link to="/help" className="btn ghost" aria-label="Help" data-testid="open-help"><Icon name="help" /></Link>
            <Link to="/settings" className="btn ghost" aria-label="Settings" data-testid="open-settings"><Icon name="settings" /></Link>
          </span>
        </div>

        <BehindTheNumbers />

        <h2>Start a plan</h2>
        <nav className="starts" aria-label="Start a plan">
          {START.map((s) => (
            <Link key={s.to} to={s.to} onClick={() => reset()} data-testid={s.testid}>
              <Icon name={s.icon} size={26} />
              <span><strong>{s.title}</strong><small>{s.text}</small></span>
            </Link>
          ))}
        </nav>

        <div className="section-head">
          <h2>Recent plans</h2>
          <Link to="/plans" className="linklike">All plans</Link>
        </div>
        {recent === null ? <p className="muted">Loading…</p> : recent.length === 0 ? (
          <div className="empty" data-testid="library-empty">Nothing saved yet. Plans you make are kept on this device.</div>
        ) : (
          <div className="recent">
            {recent.map((p) => {
              const base = p.scenarios[0]!;
              const last = base.meta.lastResult;
              return (
                <button key={p.projectId} type="button" className="recent-card" onClick={() => void open(base.plan)} data-testid="recent-plan">
                  <span className="thumb"><PlanThumb plan={base.plan} size={100} /></span>
                  <span className="meta">
                    <strong>{p.name}</strong>
                    <span>{last && base.current ? `Usually empty after ${fmtTime(last.p50)}` : 'Not simulated yet'}</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
