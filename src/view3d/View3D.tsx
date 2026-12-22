/**
 * RES-17 (A2, A3). The 2-D | 3-D switch, and the 3-D view loaded on demand. Nothing in this file imports the 3-D
 * library: it arrives as its own chunk the first time a 3-D view is opened, so the 2-D first load and the offline
 * bundle stay as they were (the chunk is cached for offline use once it has been fetched).
 */
import { Component, lazy, Suspense, useState, useEffect, type ReactNode } from 'react';
import { create } from 'zustand';
import type { Scene3DHandle, Scene3DProps } from './Scene3D';
import type { Plan } from '../types';
import { motionReduced } from '../settings';

export type ViewMode = '2d' | '3d';
/** Why 3-D gave way to 2-D, once it has: every switch then shows 2D as the one in use, because that is what is drawn. */
const useBroken = create<{ why: string | null }>(() => ({ why: null }));

const KEY = 'wayfarer.view.mode';
function stored(): ViewMode {
  try { return localStorage.getItem(KEY) === '3d' ? '3d' : '2d'; } catch { return '2d'; }
}

/** The device's choice of 2-D or 3-D, remembered in this browser. `first`: this view opens so whatever was last chosen, and does not change the memory. */
export function useViewMode(first?: ViewMode): [ViewMode, (m: ViewMode) => void] {
  const [mode, setMode] = useState<ViewMode>(() => first ?? stored());
  const set = (m: ViewMode) => {
    if (m === '3d') useBroken.setState({ why: null }); // asked for again: try again
    setMode(m);
    if (first === undefined) try { localStorage.setItem(KEY, m); } catch { /* private mode: the choice lasts for this page only */ }
  };
  return [mode, set];
}

/** Why 3-D cannot be shown here, or null if it can (WebGL2 is needed). */
export function why3dUnavailable(): string | null {
  if (typeof document === 'undefined') return '3-D needs a browser.';
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return 'This browser does not offer WebGL2, which the 3-D view needs: showing 2-D.';
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return null;
  } catch {
    return 'This browser does not offer WebGL2, which the 3-D view needs: showing 2-D.';
  }
}

/** The 2-D | 3-D segmented control, in the style of the app's other switches. */
export function ViewSwitch({ mode: wanted, onChange, testId = 'view-switch' }: { mode: ViewMode; onChange: (m: ViewMode) => void; testId?: string }) {
  const broken = useBroken((s) => s.why !== null);
  const mode = broken ? '2d' : wanted;
  return (
    <div className="choice view-switch" role="group" aria-label="2-D or 3-D view" data-testid={testId}>
      <button className={`btn small ${mode === '2d' ? 'active' : ''}`} aria-pressed={mode === '2d'} onClick={() => onChange('2d')} data-testid={`${testId}-2d`}>2D</button>
      <button className={`btn small ${mode === '3d' ? 'active' : ''}`} aria-pressed={mode === '3d'} onClick={() => onChange('3d')} data-testid={`${testId}-3d`}>3D</button>
    </div>
  );
}

const LazyScene = lazy(() => import('./Scene3D'));

class Guard extends Component<{ onFail: (e: Error) => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: Error) { this.props.onFail(e); }
  render() { return this.state.failed ? null : this.props.children; }
}

/**
 * The 3-D view, or the reason it gave way to 2-D. `fallback` is the 2-D view, drawn whenever 3-D cannot be: no WebGL2,
 * the chunk failed to load (offline before it was ever fetched), or the frame rate stayed too low.
 */
export function View3D({ fallback, sceneRef, still = motionReduced(), ...props }: Omit<Scene3DProps, 'onSlow'> & { fallback: ReactNode; sceneRef?: React.Ref<Scene3DHandle> }) {
  const problem = useBroken((s) => s.why);
  const setProblem = (why: string | null) => useBroken.setState({ why });
  useEffect(() => { const why = why3dUnavailable(); if (why) useBroken.setState({ why }); }, [problem === null]); // eslint-disable-line react-hooks/exhaustive-deps
  if (problem) return <>{<p className="muted view3d-notice" role="status" data-testid="view3d-notice">{problem}</p>}{fallback}</>;
  return (
    <Guard onFail={() => setProblem('The 3-D view could not be loaded (it is fetched the first time it is used, so it needs the network once): showing 2-D.')}>
      <Suspense fallback={<p className="muted" role="status">Loading the 3-D view…</p>}>
        <LazyScene {...props} still={still} ref={sceneRef} onSlow={(fps) => setProblem(`This device draws the 3-D view at about ${Math.round(fps)} frames a second, too slow to use: showing 2-D.`)} />
      </Suspense>
    </Guard>
  );
}

/**
 * A plan view with its own 2-D | 3-D switch: `children` is the 2-D view. `floating` puts the switch over the view (the
 * editor); in 3-D the editor's 2-D tools are hidden by CSS (the canvas area holds a `.view3d-host`). With `onEdit` the 3-D
 * view is the 3-D layout: the plan can be built and changed there.
 */
export function PlanView({ plan, label, testId, floating, first, only2d, onEdit, children }: { plan: Plan; label: string; testId: string; floating?: boolean; first?: ViewMode; /** no switch: this page works on the 2-D plan only */ only2d?: boolean; onEdit?: Scene3DProps['onEdit']; children: ReactNode }) {
  // the drawing tools work on the 2-D plan, so a plan opens in it
  const [mode, setMode] = useViewMode(first ?? '2d');
  if (only2d) return <>{children}</>;
  const sw = <ViewSwitch mode={mode} onChange={setMode} testId={testId} />;
  return <>{floating ? <div className="view-switch-float">{sw}</div> : sw}{mode === '3d' ? <View3D plan={plan} ariaLabel={label} onEdit={onEdit} fallback={children} /> : children}</>;
}
