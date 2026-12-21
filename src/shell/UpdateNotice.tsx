import { useLocation } from 'react-router-dom';
import { useUpdate } from '../update';

/** A new version arrived while this page was open. Never refreshed unasked: a simulation or a scan may be under way. */
export function UpdateNotice() {
  const ready = useUpdate((s) => s.ready);
  const { pathname } = useLocation();
  if (!ready || ['/draw', '/mark', '/scan', '/simulate', '/map-simulate'].some((p) => pathname.startsWith(p))) return null;
  return (
    <p className="app-update" role="status" data-testid="app-update">
      A new version is ready. <button className="btn small" onClick={() => window.location.reload()} data-testid="app-update-now">Refresh</button>
    </p>
  );
}
