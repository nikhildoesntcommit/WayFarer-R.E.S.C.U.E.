import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-sans/700.css';
import '@fontsource/ibm-plex-mono/400.css';
import './styles/tokens.css';
import './styles/global.css';
import './styles/components.css';
import './styles/v5.css';
import './styles/results.css';
import './styles/map.css';
import { App } from './App';
import { initSettings } from './settings';
import { keepUpToDate } from './update';
import { installGlobalHandlers, logEvent } from './diagnostics/log';
import { faultOn } from './diagnostics/faults';
import { setEngineHooks } from './engine/hooks';
import { finishWipe, followWipe } from './persistence/wipe';

function start(): void {
  initSettings();
  installGlobalHandlers();
  setEngineHooks({
    log: (message, detail) => logEvent('worker', message, detail),
    workerFailAfter: (attempt) => (faultOn('worker-always') ? 2 : faultOn('worker-once') && attempt === 0 ? 3 : undefined),
  });

  keepUpToDate();

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/+$/, '') || undefined}>
        <App />
      </BrowserRouter>
    </StrictMode>,
  );
}

followWipe();
void finishWipe().catch(() => false).then((again) => { if (!again) start(); });
