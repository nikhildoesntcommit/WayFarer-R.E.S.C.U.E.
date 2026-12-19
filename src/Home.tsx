import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { APP } from './constants';
import { useApp } from './store';
import { listLibrary, planForUse, type ProjectEntry } from './persistence/library';
import { restoreResult } from './persistence/db';
import { PlanThumb } from './library/PlanThumb';
import { openTemplate, TemplateGallery } from './library/TemplateGallery';
import { startTour } from './tour/tour';
import { loadPlan } from './model/load';
import { Icon } from './shell/AppShell';
import { useScout } from './scout/store';
import type { Plan } from './types';

const fmtTime = (s: number) => (s < 120 ? `${Math.round(s)} s` : `${(s / 60).toFixed(1)} min`);

/** A floor plan with people heading for the two ways out: the app's question in one picture. */
function HeroArt() {
  const dots: [number, number][] = [[70, 92], [96, 120], [128, 86], [150, 132], [182, 98], [210, 128], [238, 90], [262, 122], [112, 150], [196, 156], [238, 150], [84, 136]];
  return (
    <svg viewBox="0 0 340 230" role="img" aria-label="A plan of rooms, with people moving towards two exits">
      <rect x="30" y="40" width="280" height="150" rx="6" fill="rgba(255,255,255,0.04)" stroke="#fff" strokeWidth="5" />
      <path d="M170 40v54M170 136v54M30 112h70M130 112h80M240 112h70" stroke="#fff" strokeWidth="3.5" />
      <path d="M26 64v36" stroke="#3ddc84" strokeWidth="9" strokeLinecap="round" />
      <path d="M314 136v36" stroke="#3ddc84" strokeWidth="9" strokeLinecap="round" />
      <path d="M60 82c-14 0-22-4-24-0" stroke="#3ddc84" strokeWidth="2.5" fill="none" strokeDasharray="4 5" />
      <path d="M280 150c16 2 24 4 30 4" stroke="#3ddc84" strokeWidth="2.5" fill="none" strokeDasharray="4 5" />
      {dots.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="5.5" fill={i % 5 === 0 ? '#FFC20E' : '#dfe5ee'} />)}
      <text x="34" y="30" fill="#3ddc84" fontSize="13" fontWeight="700" fontFamily="IBM Plex Mono, monospace">EXIT</text>
      <text x="290" y="208" fill="#3ddc84" fontSize="13" fontWeight="700" fontFamily="IBM Plex Mono, monospace">EXIT</text>
      <text x="200" y="26" fill="#FFC20E" fontSize="15" fontWeight="700" fontFamily="IBM Plex Mono, monospace">t = 183 s</text>
    </svg>
  );
}

function Tile({ to, onClick, tone, icon, title, text, foot, testid }: { to?: string; onClick?: () => void; tone: string; icon: ReactNode; title: string; text: string; foot?: ReactNode; testid?: string }) {
  const body = (
    <>
      <span className="tile-icon">{icon}</span>
      <h3>{title}</h3>
      <p>{text}</p>
      {foot ? <span className="tile-foot">{foot}</span> : null}
    </>
  );
  return to
    ? <Link to={to} className={`tile ${tone}`} onClick={onClick} data-testid={testid}>{body}</Link>
    : <button type="button" className={`tile ${tone}`} onClick={onClick} data-testid={testid}>{body}</button>;
}

function ScoutFoot() {
  const status = useScout((s) => s.status);
  const occ = useScout((s) => s.occ);
  return status === 'live' ? <span className="ok">● Connected · {occ} inside</span> : <>Connect by USB, or practise without it →</>;
}

/** Home: the question, the ways in, and the last few plans. The full library is under Plans. */
export function Home() {
  const reset = useApp((s) => s.reset);
  const hydrated = useApp((s) => s.hydrated);
  const nav = useNavigate();
  const [recent, setRecent] = useState<ProjectEntry[] | null>(null);
  useEffect(() => {
    if (!hydrated) return;
    listLibrary().then((l) => setRecent(l.filter((p) => !p.archived).slice(0, 4)), () => setRecent([]));
  }, [hydrated]);

  const open = async (stored: Plan) => {
    let plan: Plan;
    try { plan = loadPlan(await planForUse(stored)).plan; } catch { window.alert('This plan could not be read. It is kept in storage untouched.'); return; }
    useApp.setState({ plan, source: plan.source, result: null, findings: [], analysis: null, scenario: null });
    const ok = await restoreResult(plan);
    nav(ok ? '/results' : '/mark');
  };
  const example = () => { void openTemplate('classroom-block', nav); };

  return (
    <div className="home" data-testid="home">
      <div className="home-inner">
        <div className="home-top">
          <span className="brandline"><span className="logo-mark" aria-hidden="true">W</span>WayFarer R.E.S.C.U.E.</span>
          <span style={{ display: 'flex', gap: 6 }}>
            <Link to="/help" className="btn small ghost" aria-label="Help" data-testid="open-help"><Icon name="help" size={20} /></Link>
            <Link to="/settings" className="btn small ghost" aria-label="Settings" data-testid="open-settings"><Icon name="settings" size={20} /></Link>
          </span>
        </div>

        <section className="hero" aria-label="WayFarer R.E.S.C.U.E.">
          <div style={{ position: 'relative', zIndex: 1 }}>
            <p className="eyebrow">Evacuation simulator · CBSE Science Exhibition</p>
            <h1>If the alarm rang now, how long until everyone is out?</h1>
            <p>Scan a room with your phone or draw a building. WayFarer simulates every person walking to the exits, 200 times over, and shows where the crowd gets stuck and what would fix it.</p>
            <div className="hero-actions">
              <Link to="/scan" className="btn go big" onClick={() => reset()} data-testid="home-scan">Scan a room</Link>
              <button type="button" className="btn big ghostlight" onClick={example} data-testid="home-example">Try a classroom block</button>
            </div>
          </div>
          <div className="hero-art"><HeroArt /></div>
        </section>

        <div className="home-grid">
          <Tile to="/scan" onClick={() => reset()} tone="t-green" icon={<Icon name="scan" />} title="Scan a space" text="Aim the phone at the corners and doors of a room. It becomes a plan in a minute." testid="tile-scan" />
          <Tile to="/draw" onClick={() => reset()} tone="t-blue" icon={<Icon name="plans" />} title="Draw a layout" text="Draw the walls and doors of a building, or trace a photo of its fire-escape plan." testid="tile-draw" />
          <Tile to="/scout" tone="t-yellow" icon={<Icon name="scout" />} title="S.C.O.U.T. live count" text="Our doorway sensor counts who is inside, and the app simulates exactly those people." foot={<ScoutFoot />} testid="tile-scout" />
          <Tile to="/map" onClick={() => reset()} tone="t-red" icon={<Icon name="map" />} title="Disaster map of India" text="Use the map for a cyclone, flood or earthquake: who gets to a shelter, and how fast." testid="tile-map" />
          <Tile to="/science" tone="" icon={<Icon name="science" />} title="The science" text="The equations, the hypothesis, and the experiment you can run live." testid="tile-science" />
          <Tile to="/draw?view=3d" onClick={() => reset()} tone="t-blue" icon={<Icon name="plans" />} title="3D layout" text="Know the sizes? Build the rooms in 3D and drag doors and furniture into place." testid="tile-layout" />
        </div>

        <div className="home-examples">
          <TemplateGallery />
          <p className="small"><button className="linklike" onClick={startTour} data-testid="home-tour">Take the two-minute guided tour</button> · open an example, run it, read a finding, try a change.</p>
        </div>

        <div className="exhibit-banner">
          <p><strong>At the exhibition stall?</strong> The presenter shows our question, method and finding on the big screen, with the simulation running live.</p>
          <Link to="/science/present" className="btn primary" data-testid="home-present">Open the presenter</Link>
        </div>

        <div className="section-head">
          <h2>Recent plans</h2>
          <Link to="/plans" className="linklike">All plans →</Link>
        </div>
        {recent === null ? <p className="muted">Loading…</p> : recent.length === 0 ? (
          <div className="empty" data-testid="library-empty">Nothing saved yet. Everything you make is kept on this device, with its results; nothing is sent anywhere.</div>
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
                    <span>{last && base.current ? `Everyone out by ${fmtTime(last.p95)}` : 'Not run yet'}</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <footer className="home-foot" data-testid="home-exhibition">
          <p className="small muted">
            {APP.exhibition.name} · {APP.exhibition.category} · {APP.exhibition.subTheme} · {APP.exhibition.school} · {APP.exhibition.team}
          </p>
          <p className="small muted">A planning aid, not a safety certificate. Works offline; nothing you make leaves this device.</p>
        </footer>
      </div>
    </div>
  );
}
