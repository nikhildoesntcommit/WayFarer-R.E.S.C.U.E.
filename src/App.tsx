import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FaultProbe } from './diagnostics/faults';
import { AppRoutes } from './routes';
import { exportPlanJSON, initPersistence } from './persistence/db';
import { useApp } from './store';

/** Shown when the device refuses to store the plan (storage full, private mode): the work is still in this tab, and can be taken out as a file. */
function SaveNotice() {
  const saveError = useApp((s) => s.saveError);
  const plan = useApp((s) => s.plan);
  if (!saveError) return null;
  const download = () => {
    if (!plan) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([exportPlanJSON(plan)], { type: 'application/json' }));
    a.download = `${plan.name.replace(/[^\w-]+/g, '_') || 'plan'}.wayfarer.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  return (
    <div className="save-notice" role="alert" data-testid="save-notice">
      <strong>Not saved to this device.</strong> {saveError} Your work is still here in this tab.{' '}
      {plan ? <button className="btn small" onClick={download} data-testid="save-notice-export">Save it as a file</button> : null}
    </div>
  );
}

export function App() {
  const { pathname } = useLocation();
  useEffect(() => {
    void initPersistence();
  }, []);
  return (
    <>
      <SaveNotice />
      <ErrorBoundary resetKey={pathname}>
        <FaultProbe />
        <AppRoutes />
      </ErrorBoundary>
    </>
  );
}
