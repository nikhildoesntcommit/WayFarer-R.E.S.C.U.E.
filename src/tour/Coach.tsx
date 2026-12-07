import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { MONTE_CARLO } from '../constants';
import { openTemplate } from '../library/TemplateGallery';
import { useApp } from '../store';
import { advance, onTourEvent, readTour, startTour, TOUR_STEPS, TOUR_TEMPLATE, writeTour, type TourState, type TourStep } from './tour';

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

  if (state.status === 'offer') {
    // offered once, on the home screen, never over a link someone followed into the app
    if (pathname !== '/') return null;
    return (
      <aside className="coach" aria-label="Guided tour" data-testid="tour-offer">
        <p className="coach-title">New here? Try a two-minute guided project.</p>
        <p>Open an example building, run it, read one finding and try one change: the whole of WayFarer in four steps.</p>
        <div className="actions">
          <button className="btn small primary" onClick={() => { startTour(); setState(readTour()); }} data-testid="tour-start">Start the tour</button>
          <button className="btn small" onClick={skip} data-testid="tour-skip">Not now</button>
        </div>
        <p className="small muted">You can take it any time from Home or Help.</p>
      </aside>
    );
  }
  if (state.status !== 'active') return null;

  const n = NUMBERED.indexOf(state.step);
  const body = (() => {
    switch (state.step) {
      case 'open':
        return pathname === '/' ? (
          <>
            <p>Every project starts from a plan of the building: scanned, drawn, or one of the examples. Open the classroom block: four classrooms off a corridor, with an exit at each end.</p>
            <div className="actions"><button className="btn small primary" onClick={() => void openTemplate(TOUR_TEMPLATE, nav)} data-testid="tour-open">Open the classroom block</button></div>
          </>
        ) : (
          <>
            <p>The tour starts on the home screen, from an example building.</p>
            <div className="actions"><button className="btn small primary" onClick={() => nav('/')} data-testid="tour-home">Go to the home screen</button></div>
          </>
        );
      case 'run':
        return pathname === '/simulate' ? (
          <p>{MONTE_CARLO.defaultRuns} evacuations are running on this device, each with people placed, reacting and walking a little differently. When they finish, press <strong>View results</strong>.</p>
        ) : pathname === '/mark' || pathname === '/draw' ? (
          <p>The plan is marked already: who is where (the shaded areas, with a head count) and the ways out (Exit A and Exit B). This is where you would mark your own building. Press <strong>Run simulation</strong> (<strong>Run →</strong> on a phone).</p>
        ) : (
          <p>Open the plan and press <strong>Run simulation</strong>.</p>
        );
      case 'read':
        return pathname === '/results' ? (
          <p><strong>What happened</strong> sums the run up, and the large number is the time by which everyone was out in 95 of 100 trials. Each <strong>finding</strong> says what was found and what to do about it. Press <strong>Why? Show the evidence</strong> on one to see the figures behind it.</p>
        ) : (
          <p>Go back to the results and press <strong>Why? Show the evidence</strong> on a finding.</p>
        );
      case 'change':
        return (
          <p>Now test a change before you make it. Press <strong>What-if</strong> (or <strong>Try this</strong> on a finding) and choose one. Both runs use the same people and the same random draws, so the difference you see is the change, not luck.</p>
        );
      case 'done':
        return (
          <>
            <p>That is the whole loop: a plan, a run, a finding with its evidence, and a change tested against the original. Keep the change if it helps; the report puts it all on paper.</p>
            <p className="small muted">Your own building: scan it or draw it from the home screen. Help has the detail behind every step.</p>
            <div className="actions"><button className="btn small primary" onClick={() => set({ status: 'done', step: 'done' })} data-testid="tour-finish">Finish</button></div>
          </>
        );
    }
  })();

  return (
    <aside className="coach" aria-label="Guided tour" aria-live="polite" data-testid="tour" data-step={state.step}>
      <p className="coach-title">
        {n >= 0 ? <span className="coach-count">Step {n + 1} of {NUMBERED.length}</span> : null}
        {['Open an example building', 'Run it', 'Read one finding', 'Try one change', 'Done'][TOUR_STEPS.indexOf(state.step)]}
      </p>
      {body}
      {state.step !== 'done' ? <button className="linklike small coach-skip" onClick={skip} data-testid="tour-end">End the tour</button> : null}
    </aside>
  );
}
