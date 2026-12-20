import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { Modal } from '../components/Modal';
import { WRITER } from './write';
import { checkWriter, installWriter, notNow, useWriter } from './writer';

/** Asked once, when the app is first opened on a device that can run the model. After "Later" the results page still offers it. */
export function InstallAI() {
  const { ask, status, share } = useWriter();
  const { pathname } = useLocation();
  useEffect(() => { void checkWriter(); }, []);
  if (ask && status === 'absent') {
    return (
      <Modal title="Install the AI?" onClose={notNow}>
        <div data-testid="install-ai">
          <p>It writes advice for your building from each result. It runs on this device, so your plans are not sent anywhere.</p>
          <p className="muted">{WRITER.downloadMB} MB, downloaded once.</p>
        </div>
        <div className="actions">
          <button className="btn" onClick={notNow} data-testid="install-later">Later</button>
          <button className="btn primary" onClick={() => void installWriter()} data-testid="install-now">Install</button>
        </div>
      </Modal>
    );
  }
  // the results page shows the progress in its own place, and the plan and camera screens need all their room
  if (status === 'installing' && ['/', '/plans', '/help', '/settings', '/science', '/compare'].includes(pathname)) {
    return <p className="ai-progress" role="status" data-testid="install-progress">Installing the AI: {Math.round(share * 100)}%</p>;
  }
  return null;
}
