import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FaultProbe } from './diagnostics/faults';
import { AppRoutes } from './routes';
import { AppShell } from './shell/AppShell';
import { exportPlanJSON, initPersistence } from './persistence/db';
import { useApp } from './store';
import { downloadText } from './utils/download';
import { Modal } from './components/Modal';
import { Coach } from './tour/Coach';
import { acceptIntendedUse, INTENDED_USE, intendedUseAccepted } from './intendedUse';

/** Shown when the device refuses to store the plan (storage full, private mode): the work is still in this tab, and can be taken out as a file. */
function SaveNotice() {
  const saveError = useApp((s) => s.saveError);
  const plan = useApp((s) => s.plan);
  if (!saveError) return null;
  const download = () => {
    if (!plan) return;
    downloadText(`${plan.name.replace(/[^\w-]+/g, '_') || 'plan'}.wayfarer.json`, exportPlanJSON(plan));
  };
  return (
    <div className="save-notice" role="alert" data-testid="save-notice">
      <strong>Not saved to this device.</strong> {saveError} Your work is still here in this tab.{' '}
      {plan ? <button className="btn small" onClick={download} data-testid="save-notice-export">Save it as a file</button> : null}
    </div>
  );
}

/** Shown once, before the app is first used on this device (GOV-02). The same text is in Help and at the foot of every report. */
function IntendedUseNotice() {
  const [open, setOpen] = useState(() => !intendedUseAccepted());
  if (!open) return null;
  return (
    <Modal title={INTENDED_USE.title}>
      <div data-testid="intended-use">
        {INTENDED_USE.paragraphs.map((p) => <p key={p}>{p}</p>)}
      </div>
      <div className="actions">
        <button className="btn primary" data-testid="intended-use-ok" onClick={() => { acceptIntendedUse(); setOpen(false); }}>I understand</button>
      </div>
    </Modal>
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
      <IntendedUseNotice />
      <ErrorBoundary resetKey={pathname}>
        <FaultProbe />
        <AppShell>
          <AppRoutes />
        </AppShell>
      </ErrorBoundary>
      <Coach />
    </>
  );
}
