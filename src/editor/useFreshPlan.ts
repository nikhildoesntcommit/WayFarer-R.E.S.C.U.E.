import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { emptyPlan } from '../draw/tools';
import { useApp } from '../store';
import type { EditorMode } from './types';

/**
 * A drawn plan is created on first entry. "Draw a layout" asks for a new one in its address (?new=1), whatever was open:
 * the last plan is put back while the app starts, so a quick tap, or the link opened in another tab, used to draw into
 * that one (until 20 December 2026). The mark is taken out of the address at once, so a reload or Back returns to the plan
 * being drawn.
 */
export function useFreshPlan(mode: EditorMode, hydrated: boolean): { /** the new plan is not there yet */ asksNew: boolean; opens3d: boolean } {
  const [params, setParams] = useSearchParams();
  const asksNew = params.get('new') !== null;
  const opens3d = useRef(params.get('view') === '3d');
  useEffect(() => {
    if (!hydrated) return;
    const app = useApp.getState();
    if (asksNew) useApp.setState({ result: null, findings: [], analysis: null, scenario: null });
    if (asksNew || (mode === 'draw' && !app.plan)) { app.setSource('draw'); app.setPlan(emptyPlan('Untitled plan', 'draw')); }
    if (asksNew) setParams((q) => { q.delete('new'); return q; }, { replace: true });
  }, [hydrated, mode, asksNew, setParams]);
  return { asksNew, opens3d: opens3d.current };
}
