import { create } from 'zustand';

/**
 * Keeping the app up to date. The service worker (vite.config.ts) asks the server for the page each time the app is opened
 * and shows the saved copy only when the network does not answer, so a new version is there at the first opening. (Until
 * 21 December 2026 the saved copy always came first and the new one was fetched behind it, which took several refreshes.)
 *
 * What is left for this file: a page that was already open when a new version arrived says so, and refreshes when asked.
 */
export const useUpdate = create<{ ready: boolean }>(() => ({ ready: false }));

/** The main script a page was started from: its name changes with every version. */
export const mainScript = (html: string): string | undefined => html.match(/\/assets\/index-[\w-]+\.js/)?.[0];

const CHECK_EVERY_MS = 10 * 60_000;

/** Reload, unless this tab was reloaded by the app less than a minute ago: never round and round. */
function reloadOnce(): boolean {
  const KEY = 'wayfarer.reloaded';
  try {
    if (!navigator.onLine || Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < 60_000) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch { return false; }
  window.location.reload();
  return true;
}

/**
 * Safari shows a page it had open in the same tab in the last ten minutes from its own memory, without asking the service
 * worker. So the page asks the server itself as it starts (the "?now" keeps the saved copy from answering). An old page
 * nobody has touched yet is reloaded; any other says that a new version is ready.
 */
function checkThisPage(): void {
  let touched = false;
  const touch = () => { touched = true; };
  for (const e of ['pointerdown', 'keydown'] as const) window.addEventListener(e, touch, { once: true, capture: true });
  const start = performance.now();
  void fetch(`${import.meta.env.BASE_URL}index.html?now=${Date.now()}`, { cache: 'no-store' }).then(async (r) => (r.ok ? mainScript(await r.text()) : undefined)).then((now) => {
    const mine = mainScript(document.documentElement.innerHTML);
    if (!mine || !now || now === mine) return;
    if (touched || performance.now() - start > 3000 || !reloadOnce()) useUpdate.setState({ ready: true });
  }).catch(() => undefined); // no network
}

export function keepUpToDate(): void {
  // a part of the app that is fetched when it is first needed (the map, 3-D) is gone from the server after an update
  window.addEventListener('vite:preloadError', (e) => {
    if (reloadOnce()) e.preventDefault();
  });

  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  checkThisPage();
  const sw = navigator.serviceWorker;
  let old = sw.controller !== null; // on the very first visit the worker that takes over is not an update
  sw.addEventListener('controllerchange', () => {
    if (!old) { old = true; return; }
    const mine = mainScript(document.documentElement.innerHTML);
    void fetch(`${import.meta.env.BASE_URL}index.html`).then((r) => r.text()).then((t) => {
      const now = mainScript(t);
      if (mine && now && now !== mine) useUpdate.setState({ ready: true });
    }).catch(() => undefined);
  });
  void sw.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL, updateViaCache: 'none' }).then((reg) => {
    let last = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < CHECK_EVERY_MS) return;
      last = Date.now();
      void reg.update().catch(() => undefined); // no network: next time
    });
  }).catch(() => undefined); // private mode: the app works, but only with a network
}
