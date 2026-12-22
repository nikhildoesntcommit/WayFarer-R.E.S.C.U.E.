/**
 * "Remove everything": this device is left as if the app had never been opened on it. That is the plans and results, the
 * settings and every answer given, the AI, and the copy of the app kept for offline use.
 *
 * An open page writes: it saves the plan, the settings, how far a download has got. So nothing is removed while the app
 * runs. The button leaves a mark and starts the app again, in every tab, and `finishWipe` removes everything before the
 * app comes up. If that is cut short, the mark is still there at the next opening.
 *
 * Other sites of the same owner share the address (github.io), so only what belongs to this app is touched. The one thing left
 * is a list the offline library shares between sites: when the 3D view's files were last used.
 */
const MARK = 'wayfarer.wipe';
const OURS = /^wayfarer[.:_-]/;
/** The model library keeps its files under names of its own. */
const AI_CACHES = /^webllm\//;
const home = (): string => import.meta.env.BASE_URL;

const marked = (): boolean => { try { return localStorage.getItem(MARK) !== null; } catch { return false; } };

export function wipeEverything(): void {
  localStorage.setItem(MARK, '1');
  window.location.replace(home());
}

/** Another tab was asked to remove everything: this one lets go of what it holds and starts again too. */
export function followWipe(): void {
  window.addEventListener('storage', (e) => { if (e.key === MARK && e.newValue !== null) window.location.replace(home()); });
}

const within = <T,>(ms: number, work: Promise<T>): Promise<T | undefined> => Promise.race([work.catch(() => undefined), new Promise<undefined>((done) => { setTimeout(() => done(undefined), ms); })]);

const dropDatabase = (name: string): Promise<void> => new Promise((done) => {
  const r = indexedDB.deleteDatabase(name);
  r.onsuccess = r.onerror = () => done();
});

/** Can the app be fetched again? If not, its saved copy stays, or there would be nothing left to open. */
const reachable = async (): Promise<boolean> => (await within(5000, fetch(`${home()}index.html?now=${Date.now()}`, { cache: 'no-store' }).then((r) => r.ok))) === true;

async function removeAll(): Promise<void> {
  const online = await reachable();
  const scope = new URL(home(), window.location.href).href;
  if (online && 'serviceWorker' in navigator) await within(5000, navigator.serviceWorker.getRegistrations().then((all) => Promise.all(all.filter((r) => r.scope === scope).map((r) => r.unregister()))));
  if (typeof caches !== 'undefined') {
    const names = (await within(5000, caches.keys())) ?? [];
    await Promise.all(names.filter((n) => OURS.test(n) || AI_CACHES.test(n) || (online && n.endsWith(scope))).map((n) => within(20_000, caches.delete(n))));
  }
  await within(8000, dropDatabase('wayfarer-db'));
  for (const s of [sessionStorage, localStorage]) for (const k of Object.keys(s)) if (OURS.test(k) && k !== MARK) s.removeItem(k);
}

/**
 * Before the app comes up. True if everything was asked to be removed: it is gone now, and the page is loading once more,
 * because this one may still have come from the copy that was just removed.
 */
export async function finishWipe(): Promise<boolean> {
  if (!marked()) return false;
  const root = document.getElementById('root');
  if (root) { root.className = 'wiping'; root.textContent = 'Removing everything from this device…'; }
  const work = async () => { if (!marked()) return; try { await removeAll(); } finally { localStorage.removeItem(MARK); } };
  if (navigator.locks) await navigator.locks.request(MARK, work); else await work();
  window.location.replace(home());
  return true;
}
