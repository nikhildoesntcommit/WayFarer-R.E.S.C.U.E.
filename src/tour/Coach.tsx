import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { openTemplate } from '../library/TemplateGallery';
import { useApp } from '../store';
import { advance, onTourEvent, readTour, TOUR_STEPS, TOUR_TEMPLATE, writeTour, type TourState, type TourStep } from './tour';

const NUMBERED: TourStep[] = ['open', 'run', 'read', 'change'];

/** DOC-01. The guided project's card: one at a time, at the foot of the screen, never covering a dialog. */
export function Coach() {
  const { pathname } = useLocation();
  const nav = useNavigate();
  const hasPlan = useApp((s) => !!s.plan);
  const hasResult = useApp((s) => !!s.result);
  const [state, setState] = useState<TourState>(readTour);

  // the stored state can change from elsewhere (a replay link on Help or Home)
  useEffect(() => onTourEvent((e) => {
    if (e === 'state') { setState(readTour()); return; }
    setState((s) => {
      if (s.status !== 'active') return s;
      const step = advance(s.step, { path: pathname, hasPlan, hasResult, event: e });
      if (step === s.step) return s;
      const next = { ...s, step };
      writeTour(next);
      return next;
    });
  }), [pathname, hasPlan, hasResult]);

  // the route moved on
  useEffect(() => {
    if (state.status !== 'active') return;
    const step = advance(state.step, { path: pathname, hasPlan, hasResult });
    if (step !== state.step) writeTour({ ...state, step });
  }, [pathname, hasPlan, hasResult, state]);

  const set = useCallback((s: TourState) => { writeTour(s); setState(s); }, []);
  const skip = () => set({ status: 'skipped', step: state.step });

  if (state.status !== 'active') return null;

  const n = NUMBERED.indexOf(state.step);
  const body = (() => {
    switch (state.step) {
      case 'open':
        return (
          <div className="actions"><button className="btn small primary" onClick={() => void openTemplate(TOUR_TEMPLATE, nav)} data-testid="tour-open">Open the example building</button></div>
        );
      case 'run':
        return pathname === '/simulate' ? (
          <p>Each dot is a person. When the bar is full, press <strong>View results</strong>.</p>
        ) : pathname === '/mark' || pathname === '/draw' ? (
          <p>Four classes, with an exit at each end of the corridor. Press <strong>Run simulation</strong>.</p>
        ) : (
          <p>Open the plan and press <strong>Run simulation</strong>.</p>
        );
      case 'read':
        return pathname === '/results' ? (
          <p>The large figure is when the last person is usually out. Under Findings, press <strong>Why? Show the evidence</strong>.</p>
        ) : (
          <p>Go back to the results and press <strong>Why? Show the evidence</strong> on a finding.</p>
        );
      case 'change':
        return <p>Press <strong>What-if</strong> and choose a change. The same people leave again, through the changed building.</p>;
      case 'done':
        return (
          <>
            <p>Now try your own room: scan it or draw it from Home.</p>
            <div className="actions"><button className="btn small primary" onClick={() => set({ status: 'done', step: 'done' })} data-testid="tour-finish">Finish</button></div>
          </>
        );
    }
  })();

  return (
    <aside className={`coach${pathname === '/mark' || pathname === '/draw' ? ' coach-top' : ''}`} aria-label="Guided tour" aria-live="polite" data-testid="tour" data-step={state.step}>
      <p className="coach-title">
        {n >= 0 ? <span className="coach-count">Step {n + 1} of {NUMBERED.length}</span> : null}
        {['Open a building', 'Run it', 'Read a finding', 'Try a change', 'Done'][TOUR_STEPS.indexOf(state.step)]}
      </p>
      {body}
      {state.step !== 'done' ? <button className="linklike small coach-skip" onClick={skip} data-testid="tour-end">End the tour</button> : null}
    </aside>
  );
}
