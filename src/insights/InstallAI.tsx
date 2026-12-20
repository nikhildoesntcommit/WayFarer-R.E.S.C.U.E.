import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Modal } from '../components/Modal';
import { WRITER } from './write';
import { checkWriter, installWriter, notNow, progressText, useWriter } from './writer';

/** Asked once, when the app is first opened on a device that can run the model. After "Later" the results page and Settings still offer it. */
export function InstallAI() {
  const { ask, status, share, leftS, starting, news } = useWriter();
  const { pathname } = useLocation();
  useEffect(() => { void checkWriter(); }, []);
  useEffect(() => {
    if (!news) return;
    const t = window.setTimeout(() => useWriter.setState({ news: false }), 8000);
    return () => window.clearTimeout(t);
  }, [news]);
  if (ask && status === 'absent') {
    return (
      <Modal title="Install the AI?" onClose={notNow}>
        <div data-testid="install-ai">
          <p>It writes advice for your building from each result. It runs on this device, so your plans are not sent anywhere.</p>
          <p className="muted">About {WRITER.downloadMB} MB, downloaded once. You can install or remove it at any time in Settings.</p>
        </div>
        <div className="actions">
          <button className="btn" onClick={notNow} data-testid="install-later">Later</button>
          <button className="btn primary" onClick={() => void installWriter()} data-testid="install-now">Install</button>
        </div>
      </Modal>
    );
  }
  // the results page shows the progress in its own place, and the plan and camera screens need all their room
  const room = ['/', '/plans', '/help', '/settings', '/science', '/compare'].includes(pathname);
  if (status === 'installing' && room && pathname !== '/settings') {
    return <p className="ai-progress" role="status" data-testid="install-progress">Installing the AI: {progressText({ share, leftS, starting })}</p>;
  }
  if (news && status === 'ready' && room) return <p className="ai-progress" role="status" data-testid="install-done">The AI is ready. It writes advice on each result. <Link to="/settings">Settings</Link></p>;
  return null;
}
