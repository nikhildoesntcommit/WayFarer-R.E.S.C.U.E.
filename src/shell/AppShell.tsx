import type { ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { APP } from '../constants';
import { useScout } from '../scout/store';
import { useApp } from '../store';

/**
 * One frame round every screen: a sidebar on a laptop, a tab bar at the bottom of a phone. Screens that need the whole
 * screen (a scan in progress, a simulation running, the editor on a phone) are shown without it.
 */

type Item = { to: string; label: string; /** where room is short */ short?: string; icon: ReactNode; match: (p: string) => boolean };

const I = {
  home: <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />,
  scan: <><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3" /><path d="M8 12h8M12 8v8" /></>,
  plans: <><rect x="3.5" y="3.5" width="17" height="17" rx="2" /><path d="M3.5 12h8V3.5M11.5 12v8.5M15 12h5.5" /></>,
  scout: <><circle cx="12" cy="12" r="2.5" /><path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14" /></>,
  science: <><path d="M9 3h6M10 3v6L4.5 18.5A1.6 1.6 0 0 0 5.9 21h12.2a1.6 1.6 0 0 0 1.4-2.5L14 9V3" /><path d="M7 15h10" /></>,
  map: <><path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6z" /><path d="M9 4v14M15 6v14" /></>,
  layout: <><path d="M12 3 20.500 7.500v9L12 21l-8.500-4.500v-9z" /><path d="M3.500 7.500 12 12l8.500-4.500M12 12v9" /></>,
  help: <><circle cx="12" cy="12" r="9" /><path d="M9.6 9.3a2.5 2.5 0 1 1 3.4 2.3c-.7.3-1 .8-1 1.4v.6M12 16.8v.2" /></>,
  settings: <><circle cx="12" cy="12" r="3.1" /><path d="M10.300 2.900h3.400l.5 2.500 1.700.7 2.100-1.400 2.400 2.400-1.400 2.100.7 1.700 2.500.5v3.400l-2.500.5-.7 1.700 1.400 2.100-2.400 2.400-2.100-1.400-1.700.7-.5 2.500h-3.400l-.5-2.500-1.700-.7-2.100 1.400-2.400-2.400 1.400-2.100-.7-1.700-2.500-.5v-3.400l2.500-.5.7-1.700-1.400-2.100 2.400-2.400 2.100 1.400 1.700-.7z" transform="translate(12 12) scale(.88) translate(-12 -12.300)" /></>,
};

export function Icon({ name, size = 22 }: { name: keyof typeof I; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {I[name]}
    </svg>
  );
}

const PLAN_ROUTES = ['/plans', '/project', '/mark', '/draw', '/results', '/whatif', '/report', '/compare'];

const ITEMS: Item[] = [
  { to: '/', label: 'Home', icon: <Icon name="home" />, match: (p) => p === '/' },
  { to: '/scan', label: 'Scan', icon: <Icon name="scan" />, match: (p) => p.startsWith('/scan') },
  { to: '/plans', label: 'Plans', icon: <Icon name="plans" />, match: (p) => PLAN_ROUTES.some((r) => p.startsWith(r)) },
  { to: '/scout', label: 'S.C.O.U.T.', icon: <Icon name="scout" />, match: (p) => p.startsWith('/scout') },
  { to: '/science', label: 'Science', icon: <Icon name="science" />, match: (p) => p.startsWith('/science') },
];
const SIDE_EXTRA: Item[] = [
  { to: '/map', label: 'Disaster map', short: 'Map', icon: <Icon name="map" />, match: (p) => p.startsWith('/map') },
];
const FOOT: Item[] = [
  { to: '/help', label: 'Help', icon: <Icon name="help" />, match: (p) => p.startsWith('/help') },
  { to: '/settings', label: 'Settings', icon: <Icon name="settings" />, match: (p) => p.startsWith('/settings') },
];

/** Screens shown on their own, with nothing round them. */
const IMMERSIVE = ['/scan/room', '/scan/practice', '/scan/camera', '/scan/setup', '/simulate', '/map-simulate', '/field'];
/** Screens where the plan needs every pixel: a narrow rail on a laptop, no tab bar on a phone. */
const WORKSPACE = ['/mark', '/draw', '/results', '/whatif', '/report', '/compare', '/map'];

function NavItem({ it, compact, tab }: { it: Item; compact?: boolean; tab?: boolean }) {
  const { pathname } = useLocation();
  // the results of a flood, cyclone or earthquake belong to the map, not to a plan
  const ofMap = useApp((s) => !!s.result?.mapStats) && pathname.startsWith('/results');
  const on = ofMap ? it.to === '/map' : it.match(pathname);
  return (
    <NavLink to={it.to} className={`nav-item${on ? ' on' : ''}`} aria-current={on ? 'page' : undefined} title={compact ? it.label : undefined} aria-label={tab && it.short ? it.label : undefined} data-testid={`nav-${it.to.replace(/\//g, '') || 'home'}`}>
      {it.icon}
      <span className="nav-label">{tab ? it.short ?? it.label : it.label}</span>
    </NavLink>
  );
}

function ScoutDot() {
  const status = useScout((s) => s.status);
  const occ = useScout((s) => s.occ);
  if (status !== 'live') return null;
  return <NavLink to="/scout" className="scout-live" title="S.C.O.U.T. is connected"><span className="pulse" aria-hidden="true" />S.C.O.U.T. live: <strong>{occ}</strong> inside</NavLink>;
}

export function AppShell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const immersive = IMMERSIVE.some((r) => pathname.startsWith(r));
  const workspace = WORKSPACE.some((r) => pathname.startsWith(r));
  if (immersive) return <div className="shell immersive">{children}</div>;
  return (
    <div className={`shell${workspace ? ' workspace-mode' : ''}`}>
      <aside className="sidebar" aria-label="Main">
        <NavLink to="/" className="side-brand" aria-label={`${APP.name}, home`}>
          <img className="logo-mark" src={`${import.meta.env.BASE_URL}icon.svg`} alt="" />
          <span className="side-brand-text"><strong>WayFarer</strong><small>R.E.S.C.U.E.</small></span>
        </NavLink>
        <nav className="side-nav">
          {ITEMS.map((it) => <NavItem key={it.to} it={it} compact={workspace} />)}
          {SIDE_EXTRA.map((it) => <NavItem key={it.to} it={it} compact={workspace} />)}
        </nav>
        <div className="side-scout"><ScoutDot /></div>
        <nav className="side-foot">
          {FOOT.map((it) => <NavItem key={it.to} it={it} compact={workspace} />)}
        </nav>
      </aside>
      <div className="shell-main">{children}</div>
      <nav className="tabbar" aria-label="Main">
        {[...ITEMS.slice(0, 3), ...SIDE_EXTRA, ...ITEMS.slice(3)].map((it) => <NavItem key={it.to} it={it} tab />)}
      </nav>
    </div>
  );
}
